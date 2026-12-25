"""Bounded failure evidence for disposable Firefox trials. Never dump a BiDi reply."""
from collections import deque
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
    for (const name of ['onBeforeRequest','onBeforeRedirect','onErrorOccurred','onCompleted']) {
        browser.webRequest[name].addListener(d => {
            record(name,d.tabId,store(d.cookieStoreId),page(d.url),d.statusCode);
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
