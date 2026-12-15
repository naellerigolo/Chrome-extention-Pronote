'use strict';
// Fixes first made in a local copy of 1.4.0 in September 2026 and never pushed, ported
// here, with the popup changes that let the reminder-date fix reach the user. Every
// test fails on the code before these fixes (61f0c19) and passes after them.
// Synthetic data only: fake chrome APIs, no network, clock fixed at Tue 15 Dec 2026 09:00.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadBackground } = require('./helpers/load-background');
const { loadPopup } = require('./helpers/load-popup');

const ROOT = path.join(__dirname, '..');
const NOW = new Date(2026, 11, 15, 9, 0, 0).getTime(); // Tuesday 15 Dec 2026, 09:00 local
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayISO = (offset) => { const d = new Date(NOW); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return ymd(d); };
const weekdayOf = (iso) => String(new Date(`${iso}T00:00:00`).getDay());
const plain = (v) => JSON.parse(JSON.stringify(v)); // vm-realm values -> this realm
const octets = (s) => Buffer.byteLength(s, 'utf8');
const hm = (rfc) => String(rfc).slice(11, 16);

// Minimal RFC 5545 reader: the lines as sent, and the events once lines are unfolded.
function readICS(text) {
  const wire = String(text).split('\r\n');
  const lines = [];
  for (const line of wire) {
    if (line === '') continue;
    if (/^[ \t]/.test(line) && lines.length) lines[lines.length - 1] += line.slice(1);
    else lines.push(line);
  }
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') { events.push(cur); cur = null; continue; }
    const m = /^([A-Za-z0-9-]+)(?:;[^:]*)?:(.*)$/.exec(line);
    if (m && cur) cur[m[1].toUpperCase()] = m[2];
  }
  return { wire, events };
}

// ---- Calendar file (.ics) export ----

test('ICS export: every line ends with CRLF, as RFC 5545 requires', () => {
  const bg = loadBackground({ now: NOW });
  const date = dayISO(3);
  const windows = { [weekdayOf(date)]: [{ start: '18:00', end: '21:00' }] };
  const rows = [{ id: 'r', date, title: 'Study', minutes: 30, notes: '' }];
  const exports = { scheduled: bg.toScheduledICS(bg.schedulePlan(rows, windows)), plain: bg.toICS(rows, windows) };
  for (const [name, text] of Object.entries(exports)) {
    assert.ok(text.includes('\r\n'), `${name} export: no CRLF at all`);
    assert.equal(text.replace(/\r\n/g, '').includes('\n'), false, `${name} export: a line ends with a bare LF`);
    assert.ok(text.endsWith('END:VCALENDAR\r\n'), `${name} export: the last line must end with CRLF`);
  }
});

test('ICS export: long lines are folded at 75 octets without damaging the text', () => {
  const bg = loadBackground({ now: NOW });
  const date = dayISO(3);
  const windows = { [weekdayOf(date)]: [{ start: '16:00', end: '21:00' }] };
  const titles = ['X'.repeat(200), `Révision Mathématiques — été ${'é'.repeat(60)}`, `Exposé 📚 ${'🧪'.repeat(30)}`];
  const rows = titles.map((title, i) => ({ id: `r${i}`, date, title, minutes: 30, notes: '' }));
  const { wire, events } = readICS(bg.toScheduledICS(bg.schedulePlan(rows, windows)));
  const longest = Math.max(...wire.map(octets));
  assert.ok(longest <= 75, `the longest line is ${longest} octets`);
  assert.ok(wire.some((line) => line.startsWith(' ')), 'expected folded continuation lines');
  // A fold between the two halves of a character would leave a lone surrogate.
  assert.equal(wire.some((line) => /[\uD800-\uDBFF]$|^ ?[\uDC00-\uDFFF]/.test(line)), false, 'a fold split a character');
  assert.deepEqual(events.map((e) => e.SUMMARY).sort(), [...titles].sort());
});

// ---- Scheduling ----

test('a session whose duration is not a number gets 30 minutes, not zero', () => {
  const bg = loadBackground({ now: NOW });
  const [s] = plain(bg.schedulePlan([{ id: 'a', date: dayISO(7), title: 'A', minutes: 'abc' }], {}));
  assert.equal((Date.parse(s.endDateTime) - Date.parse(s.startDateTime)) / 60000, 30, `${hm(s.startDateTime)}-${hm(s.endDateTime)}`);
  const [ev] = readICS(bg.toScheduledICS([s])).events;
  assert.ok(ev && ev.DTEND > ev.DTSTART, `DTSTART ${ev && ev.DTSTART}, DTEND ${ev && ev.DTEND}`);
});

test('skipping weeks of a recurring event drops the first occurrences instead of adding later ones', () => {
  const bg = loadBackground({ now: NOW });
  const gym = { title: 'Gym', time: '18:30', days: [2], duration: 45 }; // Tuesdays; today is one
  const dates = (list) => plain(list).map((o) => o.date).sort();
  assert.deepEqual(dates(bg.buildRecurringOccurrences([gym], 28, 'en')), ['2026-12-15', '2026-12-22', '2026-12-29', '2027-01-05']);
  assert.deepEqual(dates(bg.buildRecurringOccurrences([{ ...gym, skipWeeks: 1 }], 28, 'en')), ['2026-12-22', '2026-12-29', '2027-01-05']);
});

// ---- Reminders ----

test('reminders: a day that does not exist gives no date, and 29/02 waits for a leap year', () => {
  const bg = loadBackground({ now: NOW });
  const due = (dateText, dueYear) => bg.resolveReminderISO(dueYear === undefined ? { dateText } : { dateText, dueYear });
  assert.equal(due('31/02', 2031), null);
  assert.equal(due('31/04', 2031), null);
  assert.equal(due('29/02', 2031), null, '2031 is not a leap year');
  assert.equal(due('29/02', 2032), '2032-02-29');
  assert.equal(due('28/02', 2027), '2027-02-28');
  // With no year: the next time the day comes round, counting from today.
  assert.equal(due('29/02'), '2028-02-29');
  assert.equal(due('15/12'), '2026-12-15');
  assert.equal(due('14/12'), '2027-12-14');
  assert.equal(due('30/02'), null);
});

test('popup: an impossible reminder date is refused, and 29/02 is saved for the next leap year', async () => {
  const popup = await loadPopup({ now: NOW });
  const save = async (title, dateText) => {
    popup.el('reminder-title').value = title;
    popup.el('reminder-datetime').value = dateText;
    popup.el('reminder-save').click();
    await popup.settle();
  };
  await save('Impossible', '31/02');
  assert.equal(popup.el('popup-status').textContent, 'Enter a date that exists, as DD/MM (e.g. 28/02).');
  assert.deepEqual(plain(popup.store.local.reminders || []), [], '31/02 must not be stored');

  await save('Leap day', '29/02');
  const [saved] = plain(popup.store.local.reminders || []);
  assert.equal(saved && saved.dueYear, 2028);
  // The worker reads the same record to send the reminder the day before.
  assert.equal(loadBackground({ now: NOW }).resolveReminderISO(saved), '2028-02-29');
});

// ---- Content-script network pings ----

test('network pings from a PRONOTE tab leave no tab listener behind', async () => {
  const bg = loadBackground({ now: NOW, timers: true });
  bg.clearTimers();
  const url = 'https://demo.index-education.net/pronote/eleve.html';
  const fromPronote = { id: 'test-extension', url, tab: { id: 7, url } };
  const before = bg.tabListenerCount();
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(plain(await bg.send({ type: 'PRONOTE_NET_ACTIVITY' }, fromPronote)), { ok: true });
  }
  assert.equal(bg.tabListenerCount() - before, 5, 'one listener per ping while it waits');
  // PRONOTE is a single-page app: the tab never reports 'complete', so the 3 s fallback runs.
  bg.runTimers();
  assert.equal(bg.tabListenerCount() - before, 0, 'listeners left after the fallback');
  assert.equal(bg.tabMessages.filter((m) => m.tabId === 7 && m.type === 'PRONOTE_FORCE_CAPTURE').length, 5);
});

// ---- Popup in French ----

test('popup in French: labels, placeholders, reminder list and opening note', async () => {
  const popup = await loadPopup({ now: NOW, sync: { language: 'fr' } });
  const label = (key) => (popup.byKey(key) || { textContent: `(no element with data-i18n="${key}")` }).textContent;
  assert.equal(label('remindersTitle'), 'Rappels');
  assert.equal(label('saveReminder'), 'Enregistrer le rappel');
  assert.equal(label('sync'), 'Synchroniser les séances');
  assert.equal(popup.el('reset-and-rescan').textContent, '↻ Supprimer les devoirs & rescanner');
  assert.equal(popup.el('reminder-title').placeholder, 'Titre du rappel');
  assert.equal(popup.el('reminder-datetime').placeholder, 'JJ/MM');
  assert.equal(popup.el('reminder-list').textContent, 'Aucun rappel pour le moment.');
  assert.equal(popup.el('popup-status').textContent, 'La synchro Google utilise l’agenda PRONOTE Planner.');

  popup.el('reminder-use-weekday').checked = true;
  popup.el('reminder-use-weekday').dispatch('change');
  popup.el('reminder-title').value = 'Club échecs';
  popup.el('reminder-weekday').value = 'monday';
  popup.el('reminder-save').click();
  await popup.settle();
  assert.equal(popup.el('popup-status').textContent, 'Rappel enregistré.');
  assert.match(popup.el('reminder-list').textContent, /Club échecsLundi prochain/);
});

test('popup: every text it shows has an English and a French version', () => {
  const html = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'popup.js'), 'utf8');
  const a = js.indexOf('const TRANSLATIONS = ');
  const b = js.indexOf('let currentLang', a);
  assert.ok(a >= 0 && b > a, 'popup.js has no TRANSLATIONS table');
  const ctx = {};
  vm.createContext(ctx);
  const table = plain(vm.runInContext(`(() => { ${js.slice(a, b)}; return TRANSLATIONS; })()`, ctx));
  assert.deepEqual(Object.keys(table.fr).sort(), Object.keys(table.en).sort(), 'the two tables have different keys');

  const used = new Set([
    ...[...html.matchAll(/data-i18n(?:-placeholder)?="([^"]+)"/g)].map((m) => m[1]),
    ...[...js.matchAll(/\btrf?\('([^']+)'/g)].map((m) => m[1])
  ]);
  assert.deepEqual([...used].filter((key) => !(key in table.en)), [], 'keys used but not in the tables');

  // Visible text in popup.html must sit in an element that carries data-i18n.
  const body = html.slice(html.indexOf('<body'), html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  const untranslated = [];
  for (const m of body.matchAll(/(<[^>]+>)([^<]*[A-Za-z][^<]*)(?=<)/g)) {
    if (!/^<[a-z]/i.test(m[1]) || !/\sdata-i18n="/.test(m[1])) untranslated.push(m[2].trim());
  }
  assert.deepEqual(untranslated, [], 'text that stays in English');
  const placeholders = [...body.matchAll(/<[^>]*\splaceholder="[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(placeholders.filter((tag) => !/data-i18n-placeholder="/.test(tag)), [], 'placeholders that stay in English');
});

// ---- Options page calendar ----

test('calendar hour labels follow the 12h/24h setting', () => {
  const bg = loadBackground({ now: NOW });
  assert.equal(typeof bg.clockHourLabel, 'function', 'shared/core.js has no clockHourLabel()');
  const labels = (format) => [0, 8, 12, 13, 24].map((h) => bg.clockHourLabel(h, format));
  assert.deepEqual(labels('12h'), ['12 AM', '8 AM', '12 PM', '1 PM', '12 AM']);
  assert.deepEqual(labels('24h'), ['00:00', '08:00', '12:00', '13:00', '24:00']);
  // The week view draws its hour labels with it, from the stored preference.
  const render = fs.readFileSync(path.join(ROOT, 'options', '15-calendar-render.js'), 'utf8');
  assert.match(render, /t\.textContent = clockHourLabel\(h, cachedTimeFormat\);/);
});
