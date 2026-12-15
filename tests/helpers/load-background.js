'use strict';
// Loads the real background.js into a vm sandbox (as tests/background.test.js does),
// plus: a controllable clock, a fake Google Calendar (fake-gcal.js) behind fetch, a
// token-granting identity stub, and the runtime.onMessage listener, so tests can send
// the same GCAL_SYNC_NOW / GET_LOCAL_SCHEDULE messages as the popup and options pages.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const EXPORTS = [
  'applyPlanOverrides', 'buildRecurringOccurrences', 'buildScheduledPlanFromStorage', 'consolidateItems',
  'ensureManagedCalendar', 'hasCalendarNotFound', 'makeStudyPlan', 'parseICSHomework',
  'preloadExistingEvents', 'refreshIcsIfEnabled', 'runAutoGcalSync', 'schedulePlan', 'simpleHash', 'upsertGcalPlan'
];

function loadBackground({ now, gcal, local = {}, sync = {} } = {}) {
  const source = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8') +
    `\nglobalThis.__testExports = { ${EXPORTS.join(', ')} };\n`;
  const store = { local: clone(local), sync: clone(sync) };
  const noop = () => {};
  let messageListener = null;
  const area = (name) => ({
    get(defaults, cb) {
      const out = {};
      if (Array.isArray(defaults)) for (const k of defaults) { if (k in store[name]) out[k] = clone(store[name][k]); }
      else for (const [k, d] of Object.entries(defaults || {})) out[k] = k in store[name] ? clone(store[name][k]) : clone(d);
      if (cb) { setImmediate(() => cb(out)); return undefined; }
      return Promise.resolve(out);
    },
    set(patch, cb) { for (const [k, v] of Object.entries(patch || {})) store[name][k] = clone(v); if (cb) setImmediate(cb); },
    remove(keys, cb) { for (const k of [].concat(keys)) delete store[name][k]; if (cb) setImmediate(cb); }
  });
  const ctx = {
    URL, URLSearchParams,
    console: { info() {}, log() {}, warn() {}, error() {}, debug() {} },
    fetch: (...a) => gcal.fetch(...a),
    setTimeout: () => 0, // debounce/startup timers never fire by themselves; tests call the functions directly
    clearTimeout: noop,
    importScripts: (...files) => {
      for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
    },
    chrome: {
      runtime: {
        id: 'test-extension', lastError: null,
        getURL: (v) => `chrome-extension://test/${v || ''}`,
        onMessage: { addListener: (fn) => { messageListener = fn; } },
        onInstalled: { addListener: noop }, onStartup: { addListener: noop }
      },
      storage: { local: area('local'), sync: area('sync'), onChanged: { addListener: noop } },
      alarms: { get(_n, cb) { cb(null); }, create: noop, clear: noop, onAlarm: { addListener: noop } },
      tabs: { create: noop, get: noop, query: noop, sendMessage: noop, onUpdated: { addListener: noop, removeListener: noop }, onRemoved: { addListener: noop } },
      identity: { getAuthToken(_o, cb) { cb('fake-token'); }, removeCachedAuthToken(_o, cb) { cb(); } },
      notifications: { create(_i, _o, cb) { if (cb) cb(); }, clear: noop, onClicked: { addListener: noop } }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(`(() => {
    const RealDate = Date; let NOW = ${Number(now)};
    class FakeDate extends RealDate {
      constructor(...a) { if (a.length === 0) super(NOW); else super(...a); }
      static now() { return NOW; }
    }
    globalThis.Date = FakeDate;
    globalThis.__setNow = (ms) => { NOW = ms; };
  })();`, ctx);
  vm.runInContext(source, ctx, { filename: 'background.js' });
  const sender = { id: 'test-extension', url: 'chrome-extension://test/options.html' };
  return {
    ...ctx.__testExports,
    store,
    setNow: (ms) => ctx.__setNow(ms),
    // Same message the popup's "Update calendar" button and options-page edits send.
    syncNow: () => new Promise((resolve) => {
      const keepAlive = messageListener({ type: 'GCAL_SYNC_NOW' }, sender, resolve);
      if (keepAlive !== true) resolve(undefined);
    }),
    getLocalSchedule: () => new Promise((resolve) => { messageListener({ type: 'GET_LOCAL_SCHEDULE' }, sender, resolve); })
  };
}

module.exports = { loadBackground };
