'use strict';
// Just enough DOM for scanner.js: elements, text nodes, a TreeWalker over text
// nodes, visibility via `hidden` / `style="display:none"`, closest('a'), and a
// small HTML parser for hand-written synthetic pages. No browser engine involved.

const NodeFilter = { SHOW_ALL: 0xffffffff, SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
const VOID = new Set(['br', 'img', 'input', 'hr', 'meta', 'link']);

class MNode {
  constructor() { this.parentNode = null; this.childNodes = []; this.ownerDocument = null; }
  get parentElement() { const p = this.parentNode; return p && p.nodeType === 1 ? p : null; }
  remove() {
    if (!this.parentNode) return;
    const i = this.parentNode.childNodes.indexOf(this);
    if (i >= 0) this.parentNode.childNodes.splice(i, 1);
    this.parentNode = null;
  }
}

class MText extends MNode {
  constructor(text) { super(); this.nodeType = 3; this.nodeValue = text; }
  get textContent() { return this.nodeValue; }
}

class MElement extends MNode {
  constructor(tag, attrs = {}) {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.attrs = attrs;
    this.shadowRoot = null;
    this.style = {};
  }
  appendChild(n) { n.parentNode = this; n.ownerDocument = this.ownerDocument; this.childNodes.push(n); return n; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get href() { return this.tagName === 'A' ? (this.attrs.href || '') : undefined; }
  get selfHidden() { return 'hidden' in this.attrs || /display\s*:\s*none/i.test(this.attrs.style || ''); }
  getBoundingClientRect() {
    for (let e = this; e && e.nodeType === 1; e = e.parentNode) if (e.selfHidden) return { width: 0, height: 0 };
    return { width: 100, height: 20 };
  }
  closest(sel) {
    const tag = String(sel).toUpperCase();
    for (let e = this; e && e.nodeType === 1; e = e.parentNode) if (e.tagName === tag) return e;
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const parts = String(sel).split(',').map((s) => s.trim());
    const matches = (el) => parts.some((p) => {
      if (p === '*') return true;
      const m = /^([a-z0-9]+)(.*)$/i.exec(p);
      if (!m || el.tagName !== m[1].toUpperCase()) return false;
      if (!m[2]) return true;
      if (/type="password"/.test(m[2])) return el.attrs.type === 'password';
      if (/name\*="pass"/.test(m[2])) return /pass/i.test(el.attrs.name || '');
      return false;
    });
    const walk = (n) => { for (const c of n.childNodes) if (c.nodeType === 1) { if (matches(c)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  get innerText() {
    const parts = [];
    const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) parts.push(c.nodeValue); else walk(c); } };
    walk(this);
    return parts.join('\n');
  }
  get textContent() { return this.innerText; }
  set textContent(v) { this.childNodes = []; this.appendChild(new MText(String(v))); }
}

class MDocument {
  constructor() {
    this.nodeType = 9;
    this.readyState = 'complete';
    this.documentElement = new MElement('html');
    this.documentElement.ownerDocument = this;
    this.documentElement.parentNode = this;
    this.body = this.documentElement.appendChild(new MElement('body'));
    this.body.ownerDocument = this;
    this.created = [];
  }
  createElement(tag) { const e = new MElement(tag); e.ownerDocument = this; this.created.push(e); return e; }
  querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); }
  querySelector(sel) { return this.documentElement.querySelector(sel); }
  createTreeWalker(root, _whatToShow, filter) {
    const nodes = [];
    const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) nodes.push(c); else if (c.nodeType === 1) walk(c); } };
    walk(root);
    let i = 0;
    return {
      nextNode() {
        while (i < nodes.length) {
          const n = nodes[i++];
          const verdict = filter && filter.acceptNode ? filter.acceptNode(n) : NodeFilter.FILTER_ACCEPT;
          if (verdict === NodeFilter.FILTER_ACCEPT) return n;
        }
        return null;
      }
    };
  }
}

function decodeEntities(s) {
  return s.replace(/&nbsp;/g, ' ').replace(/&rsquo;/g, '’').replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// Parses trusted, hand-written HTML into `doc.body`.
function parseInto(doc, html) {
  const stack = [doc.body];
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('<!--')) continue;
    if (m[5] !== undefined) { stack[stack.length - 1].appendChild(new MText(decodeEntities(m[5]))); continue; }
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tagName === tag.toUpperCase()) { stack.length = i; break; }
      continue;
    }
    const attrs = {};
    const ar = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let a;
    while ((a = ar.exec(m[3] || ''))) attrs[a[1].toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    const el = doc.createElement(tag);
    el.attrs = attrs;
    stack[stack.length - 1].appendChild(el);
    if (!VOID.has(tag) && m[4] !== '/') stack.push(el);
  }
  return doc;
}

function documentFromHTML(html) { return parseInto(new MDocument(), html); }

module.exports = { NodeFilter, MDocument, MElement, MText, documentFromHTML };
