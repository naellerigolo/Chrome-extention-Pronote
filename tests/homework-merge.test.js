'use strict';
// Duplicate homework (question 1 of the December 2026 technical review; Q-numbers
// match the review report). Runs the real scanner.js, and background.js for the ICS
// feed, on synthetic pages with fake storage: no browser, no PRONOTE account, no
// network. "Known limitation" tests pin today's behaviour on purpose; update them
// when the limitation is lifted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { capture, homeworkPage } = require('./helpers/load-scanner');
const { loadBackground } = require('./helpers/load-background');
const { createFakeGcal } = require('./helpers/fake-gcal');

const NOW = new Date(2026, 11, 7, 9, 0, 0).getTime(); // Monday 7 Dec 2026, 09:00 local
const fresh = () => ({ local: {}, sync: {} });
const rowsFor = (items, subject, due) => items.filter((i) => i.subject === subject && i.dueDate === due);
const day = (heading, ...entries) => ({ heading, entries: entries.map(([subject, ...lines]) => ({ subject, lines })) });
const plain = (v) => JSON.parse(JSON.stringify(v)); // vm-realm values -> this realm

test('Q1.1 refreshing an unchanged page stores the assignment once', async () => {
  const store = fresh();
  const page = homeworkPage([day('Pour demain', ['MATHÉMATIQUES', 'Exercices 1 à 5 p. 42'])]);
  const first = await capture(page, { store, now: NOW });
  const second = await capture(page, { store, now: NOW });
  assert.deepEqual(first.toasts, ['Added 1 new homework']);
  assert.equal(second.stored.length, 1);
  assert.deepEqual(second.toasts, ['No new homework']);
});

test('Q1.2 assignment text gains "contrôle" (an edit, or a fuller view): still one item', async () => {
  const store = fresh();
  await capture(homeworkPage([day('Pour mercredi 9 déc.', ['MATHÉMATIQUES', 'Réviser le chapitre 4'])]), { store, now: NOW });
  const r = await capture(homeworkPage([day('Pour mercredi 9 déc.', ['MATHÉMATIQUES', 'Réviser le chapitre 4 pour le contrôle'])]), { store, now: NOW });
  const rows = rowsFor(r.stored, 'MATHEMATIQUES', '2026-12-09');
  assert.equal(rows.length, 1, `expected 1 item, got ${rows.length}: ${JSON.stringify(rows.map((x) => [x.type, x.notes]))}`);
  assert.equal(rows[0].type, 'test');
});

test('Q1.3 an edited description replaces the stored notes', async () => {
  const store = fresh();
  await capture(homeworkPage([day('Pour mercredi 9 déc.', ['MATHÉMATIQUES', 'Exercices 1 à 5 p. 42'])]), { store, now: NOW });
  const r = await capture(homeworkPage([day('Pour mercredi 9 déc.', ['MATHÉMATIQUES', 'Exercices 1 à 5 p. 43'])]), { store, now: NOW });
  const rows = rowsFor(r.stored, 'MATHEMATIQUES', '2026-12-09');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].notes, 'Exercices 1 à 5 p. 43', `toast was ${JSON.stringify(r.toasts)}`);
});

test('Q1.3b a re-captured item keeps what the student set (difficulty, minutes)', async () => {
  const store = fresh();
  await capture(homeworkPage([day('Pour mercredi 9 déc.', ['MATHÉMATIQUES', 'Exercices 1 à 5 p. 42'])]), { store, now: NOW });
  Object.assign(store.local.pronoteItems[0], { difficulty: 'hard', manualMinutes: 50 }); // set in the options page
  const r = await capture(homeworkPage([day('Pour mercredi 9 déc.', ['MATHÉMATIQUES', 'Exercices 1 à 5 p. 43'])]), { store, now: NOW });
  assert.equal(r.stored.length, 1);
  const [item] = r.stored;
  assert.equal(item.notes, 'Exercices 1 à 5 p. 43');
  assert.equal(item.difficulty, 'hard');
  assert.equal(item.manualMinutes, 50);
});

test('Q1.4 a second assignment for the same subject and day is not lost', async () => {
  const store = fresh();
  await capture(homeworkPage([day('Pour mercredi 9 déc.', ['MATHÉMATIQUES', 'Exercices 1 à 5 p. 42'])]), { store, now: NOW });
  const r = await capture(homeworkPage([day('Pour mercredi 9 déc.',
    ['MATHÉMATIQUES', 'Exercices 1 à 5 p. 42'],
    ['MATHÉMATIQUES', 'Lire le chapitre 4'])]), { store, now: NOW });
  const text = rowsFor(r.stored, 'MATHEMATIQUES', '2026-12-09').map((x) => x.notes).join(' | ');
  assert.match(text, /Lire le chapitre 4/, `stored: ${JSON.stringify(text)}; toast ${JSON.stringify(r.toasts)}`);
});

test('Q1.5 known limitation: two assignments with the same subject and day become one item', async () => {
  // The page shows no assignment id, so subject + due date is the identity.
  const r = await capture(homeworkPage([day('Pour mercredi 9 déc.',
    ['MATHÉMATIQUES', 'Exercices 1 à 5 p. 42'],
    ['MATHÉMATIQUES', 'Contrôle sur le chapitre 3'])]), { store: fresh(), now: NOW });
  assert.equal(r.parsed.length, 2, 'parser does see two entries');
  const rows = rowsFor(r.stored, 'MATHEMATIQUES', '2026-12-09');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'both');
  assert.equal(rows[0].notes, 'Exercices 1 à 5 p. 42 Contrôle sur le chapitre 3');
});

test('Q1.6 a postponed assignment moves to its new date and keeps what the student set', async () => {
  const store = fresh();
  await capture(homeworkPage([
    day('Pour mardi 8 déc.', ['ANGLAIS', 'Read chapter 3']),
    day('Pour mercredi 9 déc.', ['FRANÇAIS', 'Rédaction : sujet 2'])]), { store, now: NOW });
  store.local.pronoteItems.find((x) => x.subject === 'FRANCAIS').difficulty = 'hard';
  // The teacher moves it to Friday; the page still lists Tuesday, so it covers Wednesday.
  const r = await capture(homeworkPage([
    day('Pour mardi 8 déc.', ['ANGLAIS', 'Read chapter 3']),
    day('Pour vendredi 11 déc.', ['FRANÇAIS', 'Rédaction : sujet 2'])]), { store, now: NOW });
  assert.deepEqual(r.stored.map((x) => `${x.subject} ${x.dueDate} ${x.difficulty || '-'}`), ['ANGLAIS 2026-12-08 -', 'FRANCAIS 2026-12-11 hard']);
});

test('Q1.6b known limitation: a postponed assignment stays under its old date too when the page no longer reaches that date', async () => {
  // Nothing on the page is due on or before the old date, so the page says nothing about it.
  const store = fresh();
  await capture(homeworkPage([day('Pour mercredi 9 déc.', ['FRANÇAIS', 'Rédaction : sujet 2'])]), { store, now: NOW });
  const r = await capture(homeworkPage([day('Pour vendredi 11 déc.', ['FRANÇAIS', 'Rédaction : sujet 2'])]), { store, now: NOW });
  assert.deepEqual(r.stored.map((x) => `${x.subject} ${x.dueDate}`), ['FRANCAIS 2026-12-09', 'FRANCAIS 2026-12-11']);
});

test('Q1.6c viewing another week never moves this week\'s homework, even with the same text', async () => {
  const store = fresh();
  await capture(homeworkPage([day('Pour mercredi 9 déc.', ['ANGLAIS', 'Apprendre le vocabulaire'])]), { store, now: NOW });
  const r = await capture(homeworkPage([
    day('Pour lundi 14 déc.', ['FRANÇAIS', 'Lire le chapitre 5']),
    day('Pour mercredi 16 déc.', ['ANGLAIS', 'Apprendre le vocabulaire'])]), { store, now: NOW });
  assert.deepEqual(r.stored.map((x) => `${x.subject} ${x.dueDate}`), ['ANGLAIS 2026-12-09', 'FRANCAIS 2026-12-14', 'ANGLAIS 2026-12-16']);
});

test('Q1.9 a type the student chose (homework <-> test) survives the next capture', async () => {
  const store = fresh();
  await capture(homeworkPage([day('Pour mercredi 9 déc.', ['HISTOIRE-GÉOGRAPHIE', 'Apprendre la leçon 4'])]), { store, now: NOW });
  // What the type badge in the options page writes (options/11-overview.js):
  Object.assign(store.local.pronoteItems[0], { type: 'test', typeSetByStudent: true });
  const r = await capture(homeworkPage([day('Pour mercredi 9 déc.', ['HISTOIRE-GÉOGRAPHIE', 'Apprendre la leçon 4 et la carte'])]), { store, now: NOW });
  assert.equal(r.stored.length, 1);
  assert.equal(r.stored[0].type, 'test');
  assert.equal(r.stored[0].notes, 'Apprendre la leçon 4 et la carte');
});

test('Q1.7 importing the same ICS feed twice adds nothing the second time', async () => {
  const url = 'https://feeds.example.test/devoirs.ics';
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:abc-1', 'DTSTART;VALUE=DATE:20261209', 'SUMMARY:ESPAGNOL LV2 - Groupe 1', 'DESCRIPTION:Apprendre le vocabulaire', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const net = { fetch: async (u) => (u === url ? { ok: true, status: 200, text: async () => ics } : createFakeGcal().fetch(u)) };
  const bg = loadBackground({ now: NOW, gcal: net, sync: { icsEnabled: true, icsUrl: url } });
  const a = await bg.refreshIcsIfEnabled();
  const b = await bg.refreshIcsIfEnabled();
  assert.equal(a.added, 1);
  assert.equal(b.added, 0);
  assert.equal(bg.store.local.pronoteItems.length, 1);
});

test('Q1.8 a page capture and the ICS import do not store the same event twice', async () => {
  // ICS is only enabled through a restored backup. The page script used to merge the
  // feed itself, under a different subject spelling than the worker's import.
  const url = 'https://feeds.example.test/devoirs.ics';
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:abc-1', 'DTSTART:20261209T080000', 'SUMMARY:ESPAGNOL LV2 - Groupe 1', 'DESCRIPTION:Apprendre le vocabulaire', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const store = { local: {}, sync: { icsEnabled: true, icsUrl: url } };
  const page = await capture(homeworkPage([day('Pour demain', ['ANGLAIS', 'Read chapter 3'])]), { store, now: NOW, icsText: ics });
  const net = { fetch: async (u) => (u === url ? { ok: true, status: 200, text: async () => ics } : createFakeGcal().fetch(u)) };
  const bg = loadBackground({ now: NOW, gcal: net, local: store.local, sync: store.sync });
  await bg.refreshIcsIfEnabled();
  // The outcome is checked first, so that 1.4.0 fails on the duplicate itself.
  const spanish = bg.store.local.pronoteItems.filter((x) => x.dueDate === '2026-12-09');
  assert.equal(spanish.length, 1, `same ICS event stored as: ${JSON.stringify(spanish.map((x) => x.subject))}`);
  assert.deepEqual(page.messages.filter((m) => m && m.type === 'PRONOTE_FETCH_ICS'), [], 'the page script does not read the feed');
});

test('upgrade: duplicates saved by 1.4.0 (same subject and date, different type) are folded at startup', async () => {
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal(), local: { pronoteItems: [
    { subject: 'MATHEMATIQUES', dueDate: '2026-12-09', type: 'homework', notes: 'Réviser le chapitre 4', difficulty: 'hard' },
    { subject: 'MATHEMATIQUES', dueDate: '2026-12-09', type: 'test', notes: 'Réviser le chapitre 4 pour le contrôle' }] } });
  await new Promise((r) => setTimeout(r, 20)); // the startup migration runs when the worker loads
  assert.deepEqual(plain(bg.store.local.pronoteItems), [{ subject: 'MATHEMATIQUES', dueDate: '2026-12-09', type: 'both',
    notes: 'Réviser le chapitre 4 pour le contrôle', difficulty: 'hard' }]);
});

test('"Reset & rescan" (replace mode) stores exactly the page items', async () => {
  const store = { local: { pronoteItems: [{ subject: 'OLD', dueDate: '2026-12-08', type: 'homework', notes: 'stale' }] }, sync: {} };
  const r = await capture(homeworkPage([day('Pour demain', ['ANGLAIS', 'Read chapter 3'])]), { store, now: NOW, replaceMode: true });
  assert.deepEqual(r.stored.map((x) => x.subject), ['ANGLAIS']);
  assert.deepEqual(r.toasts, ['Homework replaced']);
});
