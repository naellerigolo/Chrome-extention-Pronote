'use strict';
// Subject names read from PRONOTE: a name the catalogue does not know must keep its own
// identity. Only a class-group suffix may be dropped. Synthetic names only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');

function loadNormalizer() {
  const src = fs.readFileSync(path.join(root, 'scanner.js'), 'utf8');
  const n0 = src.indexOf('function norm(s)');
  const normSrc = src.slice(n0, src.indexOf('\n    }', n0) + 6);
  const a = src.indexOf('const SUBJECT_CATALOG');
  const b = src.indexOf('async function finalize');
  assert.ok(n0 > 0 && a > 0 && b > a, 'scanner.js layout changed');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${normSrc}\n${src.slice(a, b)}\nglobalThis.__n = normalizeSubjectName;`, ctx);
  return ctx.__n;
}

function loadCore() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fs.readFileSync(path.join(root, 'shared/core.js'), 'utf8')}\nglobalThis.__m = mergeCapturedItems;`, ctx);
  return ctx.__m;
}

test('a subject name with extra words is not shortened to a catalogue name it starts with', () => {
  const normalize = loadNormalizer();
  for (const name of ['MATHEMATIQUES EXPERTES', 'SPE PHYSIQUE-CHIMIE', 'Honors English', 'TESTS']) {
    assert.equal(normalize(name), name);
  }
});

test('a class-group suffix is dropped when the rest is a catalogue name', () => {
  const normalize = loadNormalizer();
  assert.equal(normalize('ESPAGNOL LV2 - Groupe 1'), 'ESPAGNOL LV2');
  assert.equal(normalize('ESPAGNOL LV2 Gr. 2'), 'ESPAGNOL LV2');
  assert.equal(normalize('SPE SVT - grp A'), 'SPE SVT');
  assert.equal(normalize('MATHS G2'), 'MATHS');
  assert.equal(normalize('MATHS (G2)'), 'MATHS');
});

test('catalogue names still match whatever their case, accents or trailing colon', () => {
  const normalize = loadNormalizer();
  assert.equal(normalize('Mathématiques'), 'MATHEMATIQUES');
  assert.equal(normalize('FRANÇAIS :'), 'FRANCAIS');
  assert.equal(normalize('ANGLAIS Honors'), 'ANGLAIS Honors');
  assert.equal(normalize('ESPAGNOL Gr. Honors'), 'ESPAGNOL Gr. Honors');
});

test('two subjects that share a first word keep both same-day homeworks', () => {
  const normalize = loadNormalizer();
  const merge = loadCore();
  const captured = [
    { subject: normalize('MATHEMATIQUES'), dueDate: '2026-12-17', type: 'homework', notes: 'Ex 12 p 84' },
    { subject: normalize('MATHEMATIQUES EXPERTES'), dueDate: '2026-12-17', type: 'homework', notes: 'DM nombres complexes' },
  ];
  const { merged } = merge([], captured);
  assert.deepEqual(Array.from(merged, (it) => it.notes).sort(), ['DM nombres complexes', 'Ex 12 p 84']);
});
