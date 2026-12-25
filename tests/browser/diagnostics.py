"""Bounded failure evidence for disposable Firefox trials. Never dump a BiDi reply."""
from collections import deque
from contextlib import contextmanager
import json
import sys
import time


# Only the disposable extension's settings page holds this short event history.
# Capture values at delivery time. A replaced tab can disappear before a timeout.
WATCH = """(() => {
    const events = window.trialEvents = [];
    const start = performance.now();
    const record = (...fields) => {
        if (events.length === 48) events.shift();
        events.push([Math.round(performance.now()-start),...fields]);
    };
    const page = url => {
        if (url === 'about:blank') return 'blank';
        if (url?.startsWith('moz-extension:')) return 'ui';
        if (url?.startsWith('about:neterror')) return 'error';
        try {
            const path = new URL(url).pathname.slice(1);
            if (['native','restored','redirect','land','home'].includes(path)) return path;
        } catch {}
        return 'other';
    };
    const stores = STORE_LABELS;
    const store = id => id === 'firefox-default' ? 'default' : stores[id] || 'other';
    const tab = t => [t.id,store(t.cookieStoreId),t.active,t.status,page(t.url),t.openerTabId];
    window.trialSnapshot = async () => ({tabs:(await browser.tabs.query({})).slice(-24).map(tab),events});
    browser.tabs.onCreated.addListener(t => record('created',...tab(t)));
    browser.tabs.onUpdated.addListener((id,change,t) => {
        if (change.url || change.status) record('updated',...tab(t));
    });
    browser.tabs.onActivated.addListener(t => record('active',t.tabId,t.previousTabId));
    browser.tabs.onRemoved.addListener(id => record('removed',id));
    // Keep exact synthetic URLs inside this disposable page for correlation
    // only. Never include these records in the snapshot sent to CI.
    const channels = [];
    window.trialTransfer = (id,url) => [
        events.some(([,kind,tabId]) => kind === 'removed' && tabId === id),
        channels.filter(c => c.url === url).map(c => c.fields)
    ];
    for (const name of ['onBeforeRequest','onBeforeRedirect','onErrorOccurred','onCompleted']) {
        browser.webRequest[name].addListener(d => {
            const owner = store(d.cookieStoreId);
            const abort = ['NS_ERROR_ABORT','NS_BINDING_ABORTED'].includes(d.error) ? d.error : null;
            record(name,d.tabId,owner,page(d.url),abort || d.statusCode);
            if (name === 'onBeforeRequest' || abort) {
                if (channels.length === 48) channels.shift();
                channels.push({url:d.url,fields:[d.tabId,owner,abort || 'start']});
            }
        },{urls:['*://*.test/*'],types:['main_frame']});
    }
    return true;
})()"""

ENDPOINTS = {'A', 'B', 'C', 'direct', 'control', 'origin', 'DNS'}
KINDS = {'accept', 'request', 'lookup', 'connect', 'disconnect', 'handshake', 'bad-socks5-auth'}
PATHS = {'native', 'restored', 'redirect', 'land', 'home', 'offline', 'invalid', 'warm',
         'stall', 'calibrate', 'dns-check', 'c-check', 'inherit-only', 'with-assignment'}


def traffic(lab):
    # Omit even synthetic hostnames, raw paths, credentials, cookies and headers.
    return [[round(e['t'] * 1000), e['endpoint'], e['kind'],
             e['path'] if e.get('path') in PATHS else '-']
            for e in lab.hits() if e['endpoint'] in ENDPOINTS and e['kind'] in KINDS][-32:]


@contextmanager
def startup_report(attempt, restart):
    """One summary per process, including launches that never get a session."""
    start = time.monotonic()
    report = dict(mode="restart" if restart else "fresh", attempt=attempt,
                  samples=0, result="failed")
    try:
        yield report
    finally:
        report["elapsed_ms"] = round(1000 * (time.monotonic() - start))
        print("Firefox startup", json.dumps(report, separators=(",", ":")),
              file=sys.stderr, flush=True)


class Trace:
    def __init__(self, lab, attempt=1, restart=False):
        self.lab = lab
        self.start = lab.started if lab else time.monotonic()
        self.attempt = attempt
        self.phase = 'restart' if restart else 'startup'
        self.command = None
        self.marks = deque(maxlen=24)
        self.browser = None

    def mark(self, *fields):
        self.marks.append([round(1000 * (time.monotonic() - self.start)), *fields])

    def watch(self, browser):
        labels = {value: key for key, value in browser.stores.items() if key in ('A', 'B')}
        browser.evaluate(browser.ui, WATCH.replace('STORE_LABELS', json.dumps(labels)))
        self.browser = browser

    def replacement_abort(self, source, url):
        """A missing BiDi reason alone is never evidence of a replacement."""
        if not self.browser or source is None:
            return None
        b = self.browser
        expression = f'window.trialTransfer({source},{json.dumps(url)})'
        # Firefox may deliver the cancellation after it has closed the source.
        # Only collect events for the one issued command. Never repeat the GET.
        end = time.monotonic() + 0.5
        while True:
            closed, rows = b.evaluate(b.ui, expression)
            if not closed:
                return None
            aborted = [code for tab, store, code in rows if tab == source and store == 'default'
                       and code in ('NS_ERROR_ABORT', 'NS_BINDING_ABORTED')]
            if len(aborted) == 1 and any(tab != source and owner in ('A', 'B') and code == 'start'
                                         for tab, owner, code in rows):
                return aborted[0]
            if time.monotonic() >= end:
                return None
            time.sleep(0.05)

    def __enter__(self):
        return self

    def __exit__(self, kind, error, tb):
        if error is None:
            return
        report = dict(phase=self.phase, attempt=self.attempt, error=kind.__name__,
                      command=self.command, marks=list(self.marks))
        if self.lab:
            report['traffic'] = traffic(self.lab)
        # A timed-out socket may still have an outstanding reply. Do not send
        # another command to it. An observer failure must preserve the test failure.
        if self.browser and not isinstance(error, TimeoutError):
            try:
                b = self.browser
                report['browser'] = b.evaluate(b.ui, 'window.trialSnapshot()')
            except Exception:
                report['browser'] = 'unavailable'
        print('Firefox failure', json.dumps(report, separators=(',', ':')), file=sys.stderr, flush=True)
