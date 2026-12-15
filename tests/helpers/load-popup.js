'use strict';
// Runs the real popup in a vm sandbox: the scripts popup.html loads, in its order,
// against a small fake DOM made from popup.html's own elements (those with an id or
// a data-i18n attribute), fake chrome.storage and a fixed clock. Enough for the
// popup's logic (translations, the reminder form and list, status messages); there
// is no layout and no network.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

class FakeElement {
  constructor(tag, attrs = {}) {
    this.tagName = String(tag).toUpperCase();
    this.attrs = { ...attrs };
    this.children = [];
    this.listeners = {};
    this.ownText = '';
    this.value = '';
    this.checked = false;
    this.placeholder = attrs.placeholder || '';
    this.style = {};
    this.href = attrs.href || '';
    this.src = '';
    this.title = '';
    const classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    this.classList = {
      add: (c) => { classes.add(c); },
      remove: (c) => { classes.delete(c); },
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !classes.has(c) : !!force;
        if (on) classes.add(c); else classes.delete(c);
        return on;
      }
    };
  }
  get textContent() { return this.ownText + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.ownText = String(v); this.children = []; }
  set innerHTML(v) { this.ownText = String(v); this.children = []; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  appendChild(child) { this.children.push(child); return child; }
  append(...kids) { for (const kid of kids) this.appendChild(kid); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type) { for (const fn of this.listeners[type] || []) fn({ type, target: this, preventDefault() {} }); }
  click() { this.dispatch('click'); }
}

function parseAttributes(text) {
  const attrs = {};
  for (const m of String(text).matchAll(/([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)) attrs[m[1]] = m[2] === undefined ? '' : m[2];
  return attrs;
}

async function loadPopup({ now, local = {}, sync = {}, respond = () => ({ ok: true }), confirmAnswer = true } = {}) {
  const html = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
  const body = html.slice(html.indexOf('<body'));
  const all = [];
  const byId = new Map();
  for (const m of body.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const attrs = parseAttributes(m[2]);
    if (!('id' in attrs) && !('data-i18n' in attrs) && !('data-i18n-placeholder' in attrs)) continue;
    const el = new FakeElement(m[1], attrs);
    all.push(el);
    if (attrs.id) byId.set(attrs.id, el);
  }
  const document = {
    getElementById: (id) => byId.get(id) || null,
    querySelectorAll: (selector) => {
      const m = /^\[([\w-]+)\]$/.exec(selector);
      if (!m) throw new Error(`fake DOM: unsupported selector ${selector}`);
      return all.filter((el) => el.getAttribute(m[1]) !== null);
    },
    createElement: (tag) => new FakeElement(tag)
  };

  const store = { local: clone(local), sync: clone(sync) };
  const changeListeners = [];
  const sent = [];
  const noop = () => {};
  const area = (name) => ({
    get(defaults, cb) {
      const out = {};
      for (const [k, d] of Object.entries(defaults || {})) out[k] = k in store[name] ? clone(store[name][k]) : clone(d);
      setImmediate(() => cb(out));
    },
    set(patch, cb) {
      const changes = {};
      for (const [k, v] of Object.entries(patch || {})) {
        changes[k] = { oldValue: clone(store[name][k]), newValue: clone(v) };
        store[name][k] = clone(v);
      }
      setImmediate(() => {
        if (cb) cb();
        for (const fn of changeListeners) fn(changes, name);
      });
    }
  });
  const ctx = {
    URL,
    console: { info() {}, log() {}, warn() {}, error() {}, debug() {} },
    setTimeout, clearTimeout,
    document,
    confirm: () => confirmAnswer,
    chrome: {
      runtime: {
        id: 'test-extension', lastError: null,
        getURL: (v) => `chrome-extension://test/${v || ''}`,
        sendMessage: (msg, cb) => { sent.push(clone(msg)); if (cb) setImmediate(() => cb(respond(msg))); }
      },
      storage: { local: area('local'), sync: area('sync'), onChanged: { addListener: (fn) => { changeListeners.push(fn); } } },
      tabs: {
        query: (_q, cb) => cb([]), create: (_o, cb) => { if (cb) cb({ id: 99 }); }, get: noop, sendMessage: noop,
        onUpdated: { addListener: noop, removeListener: noop }
      }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(`(() => {
    const RealDate = Date; const NOW = ${Number(now)};
    class FakeDate extends RealDate {
      constructor(...a) { if (a.length === 0) super(NOW); else super(...a); }
      static now() { return NOW; }
    }
    globalThis.Date = FakeDate;
  })();`, ctx);
  for (const m of body.matchAll(/<script src="([^"?]+)/g)) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, m[1]), 'utf8'), ctx, { filename: m[1] });
  }

  // Storage callbacks chain through setImmediate (read, write, change event, re-read).
  const settle = async (rounds = 20) => { for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  return {
    store,
    sent,
    settle,
    el: (id) => byId.get(id) || null,
    byKey: (key) => all.find((el) => el.getAttribute('data-i18n') === key) || null
  };
}

module.exports = { loadPopup };
