import {DEFAULT, decide, hostOf, normalizeHost, validateRules, winner} from './routing.js';
import {assignmentDraft} from './domain-rules.js';

function requireNamed(settings, target) {
  if (!target || target === DEFAULT || target === 'firefox-private' ||
      !settings.containers.some(c => c.id === target && !c.missing)) {
    throw new Error('Choose an available named container.');
  }
}

export function withAssignment(settings, {host, mode, target}) {
  const name = normalizeHost(host);
  if (target !== DEFAULT) requireNamed(settings, target);
  const updated = [...settings.assignments];
  const index = updated.findIndex(r => r.host === name && r.mode === mode);
  const rule = {id: updated[index]?.id ?? crypto.randomUUID(), host: name, mode, enabled: true, target};
  if (index < 0) updated.push(rule);
  else updated[index] = rule;
  return {...settings, assignments: validateRules(updated)};
}

function requestKey(url) {
  hostOf(url);
  const u = new URL(url);
  u.hash = '';
  return u.href;
}

function checkInput(input, target) {
  if (input.incognito || target === 'firefox-private' || input.sourceId === 'firefox-private') {
    throw new Error('Private windows are excluded.');
  }
  hostOf(input.url);
}

// Only an explicit command may open the URL of an already displayed page.
// An observed request with no method must never get the same exception.
export function canReopen(record) {
  if (record.failure) return false;
  return record.method === 'GET' ||
    (record.fromTab === true && !record.pending && record.method === 'UNKNOWN');
}

// Each real redirect gets a fresh token even when Firefox reuses a request ID.
// The event controller filters same-URL service worker continuations first.
export class Navigation {
  #records = new Map();
  #overrides = new Map();
  #serial = 0;

  begin(tabId, requestId, input, target, method = 'GET') {
    this.clear(tabId);
    checkInput(input, target);
    if (!Number.isInteger(tabId) || tabId < 0 || requestId == null) {
      throw new Error('Missing navigation identity.');
    }
    const record = {
      tabId, requestId, input: {...input}, target, method,
      token: ++this.#serial, pending: true
    };
    this.#records.set(tabId, record);
    return record;
  }

  get(tabId, token) {
    const record = this.#records.get(tabId);
    return record && (token === undefined || token === record.token) ? record : null;
  }

  redirect(tabId, requestId, url, method) {
    const old = this.get(tabId);
    if (!old?.pending || old.requestId !== requestId) return null;
    const input = {url, sourceId: old.target};
    return this.begin(tabId, requestId, input, old.target, method ?? old.method);
  }

  finish(tabId, requestId, success, token, failure) {
    const record = this.get(tabId, token);
    if (!record?.pending || record.requestId !== requestId) return false;
    if (!success && failure && record.method==='GET') {
      // Invalidate any preview from the live request. Only Retry may use
      // the failed address, which stays in this tab's in-memory record.
      record.token = ++this.#serial;
      record.pending = false;
      record.failure = failure;
    } else if (success) record.pending = false;
    else this.clear(tabId);
    return true;
  }

  clear(tabId) {
    this.#records.delete(tabId);
    this.disarm(tabId);
  }

  disarm(tabId) {
    this.#overrides.delete(tabId);
  }

  // Arm before updating a fresh blank tab or retrying. Never reuse an override for a
  // second attempt, another navigation or a different method.
  arm(tabId, input, target) {
    this.#overrides.delete(tabId);
    checkInput(input, target);
    this.#overrides.set(tabId, {input: {...input}, target});
  }

  consume(tabId, url, method = 'GET') {
    const value = this.#overrides.get(tabId);
    this.#overrides.delete(tabId);
    if (!value || method !== 'GET') return null;
    try {
      return requestKey(value.input.url) === requestKey(url) ? value : null;
    } catch {
      return null;
    }
  }

  // Pure preview. The caller must recheck the token before async effects.
  // Never reuse a previous manual selection as the source for a new one.
  plan(settings, tabId, token, {kind, target, host, mode, useDefault}, associations = []) {
    const record = this.get(tabId, token);
    if (!record || token == null) throw new Error('The destination changed. Review it again.');
    if (!canReopen(record)) {
      throw new Error('Cannot replay this request. Open the intended container and resubmit the form there.');
    }
    requireNamed(settings, target);
    const input = {...record.input};
    delete input.manual;
    if (kind === 'once') {
      if (!decide(settings, input, associations).allowed.includes(target)) {
        throw new Error('This container is no longer permitted for Reopen once.');
      }
      input.manual = target;
    } else if (kind === 'assign') {
      const current = hostOf(input.url);
      const {host:name} = assignmentDraft(settings,host ?? current,mode);
      if (!winner([{host: name, mode, enabled: true}], current)) {
        throw new Error('Choose a rule covering the current destination.');
      }
      if (useDefault && (settings.assignmentDefault!==target ||
          settings.assignments.some(r=>r.host===name && r.mode===mode))) {
        throw Error('Choose a container explicitly before replacing an existing rule.');
      }
      settings = withAssignment(settings, {host: name, mode, target});
    } else {
      throw new Error('Invalid reopen action.');
    }
    const decision = decide(settings, input, associations);
    const retry = kind === 'once' || record.pending || decision.routes[0].target !== record.target;
    return {settings, decision, input, retry};
  }
}
