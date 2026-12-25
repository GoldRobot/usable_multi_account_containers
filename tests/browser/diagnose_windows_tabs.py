"""Temporary Windows diagnosis. Keep the candidate and every trial assertion unchanged."""
import json
import os
from pathlib import Path
import re
import sys
import subprocess
import tempfile
import time
from types import SimpleNamespace
from unittest.mock import patch

import product
import scenarios
from lab import Lab
from firefox import Browser

# No hosts, URL arguments, raw error messages, headers, credentials or profile paths.
LABELS = r"""
const label = u => {
  if (!u) return '-';
  if (u === 'about:blank') return 'blank';
  if (u.startsWith('moz-extension:')) return 'ui';
  if (u.startsWith('about:neterror')) return 'neterror';
  try {
    const p = new URL(u).pathname.slice(1);
    if (['native','restored','redirect','land'].includes(p)) return p;
  } catch {}
  return 'other';
};
const tab = t => [t.id,t.cookieStoreId,t.active,t.status,label(t.url),t.openerTabId];
"""
WATCH = "(()=>{" + LABELS + r"""
const list = window.__tabTrial = [];
const start = performance.now();
const event = (...fields) => {
  if (list.length < 150) list.push([Math.round(performance.now()-start),...fields]);
};
browser.tabs.onCreated.addListener(t=>event('create',...tab(t)));
browser.tabs.onUpdated.addListener((id,change,t)=>{
  if (change.url || change.status) event('update',...tab(t));
});
browser.tabs.onActivated.addListener(x=>event('active',x.tabId,x.previousTabId));
browser.tabs.onRemoved.addListener(id=>event('remove',id));
for (const name of ['onBeforeRequest','onBeforeRedirect','onResponseStarted','onErrorOccurred','onCompleted']) {
  browser.webRequest[name].addListener(d=>{
    const code = /^NS_[A-Z_0-9]+$/.test(d.error) ? d.error : d.statusCode;
    event(name,d.tabId,d.requestId,d.cookieStoreId,label(d.url),code,label(d.redirectUrl));
  },{urls:['http://*.test/*'],types:['main_frame']});
}
return true;
})()
"""
SNAPSHOT = "(async()=>{" + LABELS + r"""
return {tabs:(await browser.tabs.query({})).map(tab),events:window.__tabTrial || []};
})()
"""


def ms(lab):
    return round(1000 * (time.monotonic() - lab.started))


class NavLog:
    """Observe the original BiDi reply without issuing extra browser commands."""
    def __init__(self, browser, record):
        self.socket = browser.socket
        self.lab = browser.lab
        self.calls = record['navigation'] = []
        self.pending = None

    def send(self, raw):
        if '"browsingContext.navigate"' in raw:
            self.pending = json.loads(raw)['id']
            self.calls.append([ms(self.lab)])
        return self.socket.send(raw)

    def recv(self, **kw):
        raw = self.socket.recv(**kw)
        if self.pending is not None:
            data = json.loads(raw)
            if data.get('id') == self.pending:
                error = data.get('error', 'ok')
                safe = error if error in ('ok', 'invalid argument', 'unknown error', 'no such frame',
                                          'unsupported operation', 'timeout') else 'other'
                codes = re.findall(r'\bNS_[A-Z0-9_]{2,60}\b', data.get('message', ''))[:3]
                self.calls[-1].extend([ms(self.lab), safe, codes])
                self.pending = None
        return raw


def reason(exc):
    if isinstance(exc, AssertionError) and re.fullmatch(r'[A-Za-z0-9 ,.-]{1,95}', str(exc)):
        return str(exc)
    return type(exc).__name__


def snapshot(b, record, key):
    try:
        snap = b.evaluate(b.ui, SNAPSHOT)
        snap['at'] = ms(b.lab)
        record[key] = snap
        if key == 'later':
            snap.pop('events', None)
            for tid, *rest in snap['tabs']:
                if rest[3] == 'ui':
                    continue
                try:
                    cur = b.message(op='current', tabId=tid)
                    tags = ('Proxy identity', 'Routing stopped', 'Original tab preserved',
                            'The requested route changed', 'The chosen route', 'Could not reopen')
                    notice = cur.get('notice') or ''
                    category = next((t for t in tags if notice.startswith(t)), bool(notice))
                    snap.setdefault('state', []).append([tid, cur.get('revision'),cur.get('pending'),
                                                         cur.get('unconfirmed'),category])
                except Exception:
                    snap.setdefault('unavailable', []).append(tid)
    except Exception as exc:
        record[key] = type(exc).__name__


def trial(case, i, mode):
    args = SimpleNamespace(firefox=Path(os.environ['FIREFOX']),
        addon=Path('dist/candidate/umac-0.2.7.xpi').resolve(), case=case, headed=False,
        normal=False, protocol='http', default_c=False, no_speculation=False, doh=False,
        observe=3.0, certutil='certutil')
    record = dict(i=i, worker=sys.argv[1], case=case, mode=mode, waits=[], startup=[])
    initial = Browser.initial_context

    def observe_launch(b):
        # Preserve the original launch decision even if the ID appears later.
        first = initial(b)
        check = [ms(b.lab), bool(first)]
        record['startup'].append(check)
        if not first:
            limit = time.monotonic() + 2.5
            while time.monotonic() < limit:
                time.sleep(0.1)
                if initial(b):
                    check.append(ms(b.lab) - check[0])
                    break
        return first

    original = scenarios.tab_for

    def timed(b, url, owner, **kw):
        mark = [owner, ms(b.lab)]
        record['waits'].append(mark)
        try:
            return original(b, url, owner, **kw)
        except Exception as exc:
            record['waitError'] = reason(exc)
            mark.append(ms(b.lab))
            snapshot(b, record, 'deadline')
            time.sleep(5)  # Only after failure. No second attempt and no change of result.
            snapshot(b, record, 'later')
            raise
        finally:
            if len(mark) == 2:
                mark.append(ms(b.lab))

    def observe(b, lab, blank, opts):
        b.socket = NavLog(b, record)
        if mode == 'events':
            if not b.evaluate(b.ui, WATCH):
                raise RuntimeError('Observer setup failed')
        scenarios.scenario(b, lab, blank, opts)
        if mode == 'events':
            snapshot(b, record, 'end')

    lab = Lab()
    try:
        with (lab, patch.object(Browser, 'initial_context', observe_launch),
              patch.object(product, 'scenario', observe), patch.object(scenarios, 'tab_for', timed)):
            product.run(args, lab)
    except Exception as exc:
        record['failed'] = reason(exc)
    record['firefox'] = [e['version'] for e in lab.hits(kind='firefox')]
    record['http'] = [[round(1000*e['t']), e['endpoint'], e['path']]
                      for e in lab.hits(kind='request')
                      if e['path'] in ('native','restored','redirect','land')]
    record['duration'] = ms(lab)
    print('TRIAL', json.dumps(record, separators=(',', ':')), flush=True)
    return 'failed' in record or 'waitError' in record


if __name__ == '__main__':
    if len(sys.argv) == 1:
        # Keep each browser, its loopback servers and its Python instrumentation separate.
        # Collect complete lines per worker, including every failure.
        workers = []
        for worker in ('1', '2', '3'):
            stream = tempfile.TemporaryFile()
            child = subprocess.Popen([sys.executable, '-u', __file__, worker], stdout=stream)
            workers.append((child, stream))
        failed = False
        for child, stream in workers:
            code = child.wait()
            stream.seek(0)
            for line in stream:
                print(line.decode('utf-8', 'replace').rstrip())
            stream.close()
            failed |= code != 0
        sys.exit(int(failed))

    failures = 0
    for i in range(1, 9):
        for case in ('native', 'redirect'):
            failures += trial(case, i, 'events')
    print('RESULT worker', sys.argv[1], '16 independent trials,', failures, 'failures')
    sys.exit(int(failures != 0))
