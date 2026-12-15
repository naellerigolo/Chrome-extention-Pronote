'use strict';
// Runs the real scanner.js inside a Node vm sandbox with a synthetic DOM
// (minidom.js), a fixed clock and fake chrome.storage. Each capture() call is one
// page load; storage persists across calls, so two calls on one store simulate a
// refresh. No browser, no PRONOTE account, no network.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { NodeFilter, documentFromHTML } = require('./minidom');

const ROOT = path.resolve(__dirname, '..', '..');
const SCANNER_SRC = fs.readFileSync(path.join(ROOT, 'scanner.js'), 'utf8');
// Files Chrome injects into the same isolated world before scanner.js (same content_scripts entry).
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const SCANNER_ENTRY = (MANIFEST.content_scripts || []).find((cs) => (cs.js || []).includes('scanner.js'));
const PRELUDE_FILES = SCANNER_ENTRY ? SCANNER_ENTRY.js.slice(0, SCANNER_ENTRY.js.indexOf('scanner.js')) : [];

// In-memory instrumentation only (the file on disk is untouched): records the lines
// the parser saw and what it parsed, before merging.
const ANCHOR = '        let items = parseHomeworkFromChunk(chunk);';
if (SCANNER_SRC.split(ANCHOR).length !== 2) {
  throw new Error('tests/helpers/load-scanner.js: the parseHomeworkFromChunk call in scanner.js changed; update ANCHOR');
}
const INSTRUMENTED = SCANNER_SRC.replace(ANCHOR,
  '        window.__dbgLines = visibleLinesFromDoc(document); window.__dbgChunk = chunk.slice();\n' +
  ANCHOR + '\n' +
  '        window.__dbgParsed = JSON.parse(JSON.stringify(items));');

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function installFakeDate(ctx, nowMs) {
  vm.runInContext(`(() => {
    const RealDate = Date; let NOW = ${Number(nowMs)};
    class FakeDate extends RealDate {
      constructor(...a) { if (a.length === 0) super(NOW); else super(...a); }
      static now() { return NOW; }
    }
    globalThis.Date = FakeDate;
    globalThis.__setNow = (ms) => { NOW = ms; };
  })();`, ctx);
}

function storageArea(store, area) {
  return {
    get(defaults, cb) {
      const out = {};
      for (const [k, d] of Object.entries(defaults || {})) out[k] = k in store[area] ? clone(store[area][k]) : clone(d);
      setImmediate(() => cb(out));
    },
    set(patch, cb) {
      for (const [k, v] of Object.entries(patch || {})) store[area][k] = clone(v);
      if (cb) setImmediate(cb);
    }
  };
}

// icsText: what the worker would answer if the page asked it for the ICS feed
// (PRONOTE_FETCH_ICS). The page no longer asks; tests assert that it stays so.
async function capture(html, { store, now, icsText = null, replaceMode = false } = {}) {
  if (!store) throw new Error('store required');
  store.local = store.local || {};
  store.sync = store.sync || {};
  const doc = documentFromHTML(html);
  const messages = [];
  const ctx = {
    console: { info() {}, log() {}, warn() {}, error() {}, debug() {} },
    document: doc,
    location: { href: 'https://demo.index-education.net/pronote/eleve.html' },
    history: { pushState() {}, replaceState() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    Event: class { constructor(type) { this.type = type; } },
    NodeFilter,
    getComputedStyle: (el) => ({ visibility: 'visible', display: el.selfHidden ? 'none' : 'block', opacity: '1' }),
    setTimeout: () => 0, // scanner timers never fire on their own; capture() calls finalize directly
    clearTimeout: () => {},
    addEventListener() {},
    dispatchEvent() {},
    chrome: {
      runtime: {
        onMessage: { addListener() {} },
        sendMessage(msg, cb) {
          messages.push(clone(msg));
          if (msg && msg.type === 'PRONOTE_FETCH_ICS') { setImmediate(() => cb && cb(icsText ? { ok: true, text: icsText } : { ok: false })); return; }
          if (cb) setImmediate(() => cb({ ok: true }));
        }
      },
      storage: { local: storageArea(store, 'local'), sync: storageArea(store, 'sync') }
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  installFakeDate(ctx, now);
  if (replaceMode) ctx.__PRONOTE_REPLACE_MODE = true;
  for (const f of PRELUDE_FILES) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  vm.runInContext(INSTRUMENTED, ctx, { filename: 'scanner.js' });
  if (typeof ctx.__PRONOTE_finalize !== 'function') throw new Error('scanner did not expose finalize (login heuristics tripped?)');
  await ctx.__PRONOTE_finalize();
  await new Promise((r) => setImmediate(r));
  const toasts = doc.created.filter((e) => /position:fixed/.test(e.style.cssText || '')).map((e) => e.innerText);
  return {
    stored: clone(store.local.pronoteItems || []),
    toasts,
    messages,
    lines: clone(ctx.__dbgLines || []),
    chunk: clone(ctx.__dbgChunk || []),
    parsed: clone(ctx.__dbgParsed || [])
  };
}

// Builds a synthetic "Travail à faire" page. Each day: { heading, entries: [{ subject, lines: [...] }] }.
// Lines are raw HTML so tests can use <b>, <br>, <a>, apostrophes, etc.
function homeworkPage(days) {
  const blocks = days.map((d) => `
    <div class="jour"><h3>${d.heading}</h3>
      ${d.entries.map((e) => `<div class="devoir"><div class="matiere">${e.subject}</div>
        ${e.lines.map((l) => `<div class="descriptif">${l}</div>`).join('\n')}
        <div class="etat">Non fait</div></div>`).join('\n')}
    </div>`).join('\n');
  return `<header><a href="#c">Accéder au contenu</a> Espace Élèves</header>
    <main><h2>Travail à faire pour les prochains jours</h2>${blocks}
    <h2>Dernières notes</h2><div>Mathématiques 15/20</div></main>`;
}

module.exports = { capture, homeworkPage };
