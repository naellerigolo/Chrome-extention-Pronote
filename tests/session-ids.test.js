'use strict';
// How a study session ("séance") is identified (question 3 of the December 2026
// technical review; Q-numbers match the review report). Runs the real background.js
// and the options page's own cleanPlanOverrides() against a fake Google Calendar.
// "Known limitation" tests pin today's behaviour on purpose; update them when the
// limitation is lifted.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadBackground } = require('./helpers/load-background');
const { createFakeGcal } = require('./helpers/fake-gcal');

const NOW = new Date(2026, 11, 7, 9, 0, 0).getTime(); // Monday 7 Dec 2026, 09:00 local
const hm = (rfc) => String(rfc).slice(11, 16);
const plain = (v) => JSON.parse(JSON.stringify(v)); // vm-realm values -> this realm
const sessions = (events, word) => plain(events).filter((e) => (e.title || '').includes(word))
  .map((e) => `${e.date} ${hm(e.startDateTime)} ${e.title}`).sort();
const keysIn = (gcal, cal) => gcal.events(cal).map((e) => e.extendedProperties.private.pronoteKey).sort();

// parsePlanId() and cleanPlanOverrides(), taken verbatim from the options page.
function optionsHelpers() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'options', '15-calendar-render.js'), 'utf8');
  const a = src.indexOf('function parsePlanId');
  const b = src.indexOf('function openHomeworkFromCalendar');
  if (a < 0 || b < 0) throw new Error('options/15-calendar-render.js layout changed; update optionsHelpers()');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${src.slice(a, b)}\nglobalThis.__x = { parsePlanId, cleanPlanOverrides };`, ctx);
  return ctx.__x;
}

const MATHS = { subject: 'MATHS', dueDate: '2026-12-12', type: 'homework', notes: 'Exercices p. 50' };
const FRANCAIS = { subject: 'FRANCAIS', dueDate: '2026-12-09', type: 'homework', notes: 'Rédaction' };
const PHYSIQUE_TEST = { subject: 'PHYSIQUE', dueDate: '2026-12-12', type: 'test', notes: 'Contrôle chapitre 2' };

test('Q3.0 session ids are made by the extension (due date, subject, kind, session date) and key the Google events', async () => {
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal() });
  assert.deepEqual(plain(bg.makeStudyPlan([FRANCAIS, MATHS], undefined, 'fr')).map((p) => `${p.id} -> ${p.date} "${p.title}"`), [
    '2026-12-09|FRANCAIS|hw|2026-12-08 -> 2026-12-08 "Devoir FRANCAIS (1/1)"',
    '2026-12-12|MATHS|hw|2026-12-11 -> 2026-12-11 "Devoir MATHS (1/1)"']);
  const gcal = createFakeGcal();
  const synced = loadBackground({ now: NOW, gcal, local: { pronoteItems: [FRANCAIS, MATHS] } });
  await synced.syncNow();
  assert.deepEqual(keysIn(gcal, synced.store.local.gcalCalendarId), ['2026-12-09|FRANCAIS|hw|2026-12-08', '2026-12-12|MATHS|hw|2026-12-11']);
});

test('Q3.1 a moved session keeps its manual time after an earlier homework item is captured', async () => {
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal(), local: { pronoteItems: [MATHS] } });
  const target = plain((await bg.getLocalSchedule()).events).find((e) => e.title.includes('MATHS'));
  // What savePlanOverride() (options/13-calendar.js) writes after a drag-and-drop:
  bg.store.local.planOverrides = { [target.id]: { date: '2026-12-11', time: '20:30', minutes: 45, title: target.title } };
  assert.deepEqual(sessions((await bg.getLocalSchedule()).events, 'MATHS'), ['2026-12-11 20:30 Homework MATHS (1/1)'], 'precondition');
  bg.store.local.pronoteItems = [FRANCAIS, MATHS]; // the scanner stores items sorted by due date
  const after = await bg.getLocalSchedule();
  assert.deepEqual(sessions(after.events, 'MATHS'), ['2026-12-11 20:30 Homework MATHS (1/1)'],
    `moved session id was ${target.id}; override left in storage: ${JSON.stringify(bg.store.local.planOverrides)}`);
});

test('Q3.2 deleting another item in the options page keeps the moved session', async () => {
  const { cleanPlanOverrides } = optionsHelpers();
  const items = [FRANCAIS, MATHS];
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal(), local: { pronoteItems: items } });
  const target = plain((await bg.getLocalSchedule()).events).find((e) => e.title.includes('MATHS'));
  const overrides = { [target.id]: { date: '2026-12-11', time: '20:30', minutes: 45, title: target.title } };
  bg.store.local.planOverrides = overrides;
  assert.deepEqual(sessions((await bg.getLocalSchedule()).events, 'MATHS'), ['2026-12-11 20:30 Homework MATHS (1/1)'], 'precondition');
  // What options/11-overview.js deleteItem(0) writes: splice + cleanPlanOverrides.
  const remaining = items.slice(1);
  const kept = cleanPlanOverrides(overrides, remaining);
  assert.deepEqual(plain(Object.keys(kept)), [target.id], 'the options page keeps the override');
  bg.store.local.pronoteItems = remaining;
  bg.store.local.planOverrides = kept;
  const after = await bg.getLocalSchedule();
  assert.deepEqual(sessions(after.events, 'MATHS'), ['2026-12-11 20:30 Homework MATHS (1/1)'],
    `moved session id was ${target.id}; override left in storage: ${JSON.stringify(bg.store.local.planOverrides)}`);
});

test('Q3.3 a moved review session stays the same session as days pass', async () => {
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal(), local: { pronoteItems: [PHYSIQUE_TEST] } });
  const target = plain((await bg.getLocalSchedule()).events).find((e) => e.date === '2026-12-10'); // "(3/4)"
  bg.store.local.planOverrides = { [target.id]: { date: '2026-12-10', time: '20:00', minutes: 60, title: target.title } };
  assert.deepEqual(sessions((await bg.getLocalSchedule()).events, 'PHYSIQUE'), [
    '2026-12-08 18:00 Review PHYSIQUE (1/4)', '2026-12-09 18:00 Review PHYSIQUE (2/4)',
    '2026-12-10 20:00 Review PHYSIQUE (3/4)', '2026-12-11 18:00 Review PHYSIQUE (4/4)'], 'precondition on Monday');
  bg.setNow(new Date(2026, 11, 9, 9, 0, 0).getTime()); // two days later
  const days = sessions((await bg.getLocalSchedule()).events, 'PHYSIQUE');
  assert.deepEqual(days.map((s) => s.slice(0, 16)), ['2026-12-09 18:00', '2026-12-10 20:00', '2026-12-11 18:00'],
    `Wednesday plan: ${JSON.stringify(days)}`);
});

test('Q3.4 changing study hours moves the same Google event (PATCH, same event id)', async () => {
  const gcal = createFakeGcal();
  const bg = loadBackground({ now: NOW, gcal, local: { pronoteItems: [MATHS] } });
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  const [before] = gcal.events(cal);
  bg.store.sync.studyWindows = Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((d) => [d, [{ start: '16:00', end: '19:00' }]]));
  await bg.syncNow();
  const after = gcal.events(cal);
  assert.equal(after.length, 1);
  assert.equal(after[0].id, before.id);
  assert.deepEqual([hm(before.start.dateTime), hm(after[0].start.dateTime)], ['18:00', '16:00']);
});

test('Q3.5 changing difficulty (session length) updates the same Google event', async () => {
  const gcal = createFakeGcal();
  const bg = loadBackground({ now: NOW, gcal, local: { pronoteItems: [MATHS] } });
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  const [before] = gcal.events(cal);
  bg.store.local.pronoteItems = [{ ...MATHS, difficulty: 'hard' }];
  gcal.resetLog();
  await bg.syncNow();
  const after = gcal.events(cal);
  assert.equal(after.length, 1);
  assert.equal(after[0].id, before.id);
  assert.notEqual(after[0].end.dateTime, before.end.dateTime, 'the session got longer');
  assert.deepEqual(gcal.log.filter((e) => e.method !== 'GET').map((e) => e.method), ['PATCH']);
});

test('Q3.6 two identical recurring definitions make one event, from the first sync on', async () => {
  const gcal = createFakeGcal({ latencyMs: 0 });
  const rec = { title: 'Étude', time: '17:00', days: [1], duration: 60 };
  const bg = loadBackground({ now: NOW, gcal, local: { recurringEvents: [rec, { ...rec }] } });
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  const firstMonday = gcal.events(cal).filter((e) => e.start.dateTime.startsWith('2026-12-07'));
  await bg.syncNow();
  const secondMonday = gcal.events(cal).filter((e) => e.start.dateTime.startsWith('2026-12-07'));
  assert.deepEqual([firstMonday.length, secondMonday.length], [1, 1]);
});

// What the check-in's "Not yet" button writes for a missed session (options/10-schedule-panels.js).
const notYet = (ev, date) => ({ [ev.id]: { date, time: hm(ev.startDateTime), minutes: ev.minutes, title: ev.title } });
const overlaps = (events) => {
  const rows = plain(events).map((e) => [Date.parse(e.startDateTime), Date.parse(e.endDateTime), e.title]).sort((x, y) => x[0] - y[0]);
  return rows.slice(1).filter((r, i) => r[0] < rows[i][1]).map((r) => r[2]);
};

test('Q3.8 a session moved with "Not yet" is still there the next day, and goes once its new day has passed', async () => {
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal(), local: { pronoteItems: [PHYSIQUE_TEST] } });
  bg.setNow(new Date(2026, 11, 8, 21, 0, 0).getTime()); // Tuesday evening: the 18:00 review was missed
  const missed = plain((await bg.getLocalSchedule()).events).find((e) => e.date === '2026-12-08');
  bg.store.local.planOverrides = notYet(missed, '2026-12-09');
  bg.setNow(new Date(2026, 11, 9, 9, 0, 0).getTime()); // Wednesday morning
  const wed = (await bg.getLocalSchedule()).events;
  assert.equal(plain(wed).length, 4, `Wednesday plan: ${JSON.stringify(sessions(wed, 'PHYSIQUE'))}`);
  assert.equal(plain(wed).find((e) => e.id === missed.id)?.date, '2026-12-09', 'the moved session keeps its id and its new day');
  assert.deepEqual(overlaps(wed), [], 'the regular session that day makes room for it');
  assert.deepEqual(Object.keys(bg.store.local.planOverrides), [missed.id]);
  bg.setNow(new Date(2026, 11, 10, 9, 0, 0).getTime()); // Thursday: its new day has passed too
  assert.deepEqual(sessions((await bg.getLocalSchedule()).events, 'PHYSIQUE').map((x) => x.slice(0, 10)), ['2026-12-10', '2026-12-11']);
  assert.deepEqual(bg.store.local.planOverrides, {});
});

test('Q3.8b homework with a single session: "Not yet" on the eve of the due date keeps it', async () => {
  const MATHS_10 = { subject: 'MATHS', dueDate: '2026-12-10', type: 'homework', notes: 'Ex 1 p. 42' };
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal(), local: { pronoteItems: [MATHS_10] } });
  bg.setNow(new Date(2026, 11, 9, 21, 0, 0).getTime());
  const [missed] = plain((await bg.getLocalSchedule()).events);
  bg.store.local.planOverrides = notYet(missed, '2026-12-10'); // the day after, capped at the due date
  bg.setNow(new Date(2026, 11, 10, 9, 0, 0).getTime());
  assert.deepEqual(sessions((await bg.getLocalSchedule()).events, 'MATHS'), [`2026-12-10 ${hm(missed.startDateTime)} ${missed.title}`]);
});

test('Q3.9 sessions that do not fit the study window follow each other instead of overlapping', () => {
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal() });
  const rows = ['A', 'B', 'C'].map((s) => ({ id: s, date: '2026-12-09', minutes: 45, title: s, priorityScore: 1 }));
  const windows = Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((d) => [d, [{ start: '18:00', end: '19:00' }]]));
  const placed = plain(bg.schedulePlan(rows, windows)).map((r) => `${hm(r.startDateTime)}-${hm(r.endDateTime)}`);
  assert.deepEqual(placed, ['18:00-18:45', '19:05-19:50', '19:55-20:40']);
});

test('Q3.7 known limitation: the ICS import ignores UID, LOCATION and time of day; two same-day lessons collapse', () => {
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal() });
  const ics = ['BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:lesson-0800', 'DTSTART;TZID=Europe/Paris:20261208T080000', 'LOCATION:Salle B12', 'SUMMARY:MATHEMATIQUES', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:lesson-1400', 'DTSTART;TZID=Europe/Paris:20261208T140000', 'LOCATION:Salle C03', 'SUMMARY:MATHEMATIQUES', 'END:VEVENT',
    'END:VCALENDAR'].join('\r\n');
  const parsed = bg.parseICSHomework(ics);
  assert.deepEqual(plain(Object.keys(parsed[0])).sort(), ['dueDate', 'notes', 'subject', 'type']);
  assert.equal(bg.consolidateItems(parsed).length, 1);
});

test('upgrade: a move and a "done" state saved under the 1.4.0 id format still apply, and are re-keyed', async () => {
  const legacy = '2026-12-12|MATHS|hw|0|1'; // 1.4.0: due date|subject|kind|session index|item position
  const bg = loadBackground({ now: NOW, gcal: createFakeGcal(), local: {
    pronoteItems: [FRANCAIS, MATHS],
    planOverrides: { [legacy]: { date: '2026-12-11', time: '20:30', minutes: 45, title: 'Homework MATHS (1/1)' } },
    studySessions: { [legacy]: { status: 'completed' } } } });
  assert.deepEqual(sessions((await bg.getLocalSchedule()).events, 'MATHS'), ['2026-12-11 20:30 Homework MATHS (1/1)']);
  assert.deepEqual(Object.keys(bg.store.local.planOverrides), ['2026-12-12|MATHS|hw|2026-12-11']);
  assert.deepEqual(Object.keys(bg.store.local.studySessions), ['2026-12-12|MATHS|hw|2026-12-11']);
});

test('upgrade: Google events created by 1.4.0 are replaced once, without duplicates', async () => {
  const gcal = createFakeGcal();
  const bg = loadBackground({ now: NOW, gcal, local: { pronoteItems: [MATHS, PHYSIQUE_TEST] } });
  // 1.4.0 keyed each event by a hash of date|title|minutes; rows without an id still get that key.
  const cal = await bg.ensureManagedCalendar('fake-token');
  const { scheduled } = await bg.buildScheduledPlanFromStorage();
  const legacyRows = plain(scheduled).map(({ id, legacyId, ...row }) => row);
  await bg.upsertGcalPlan('fake-token', cal, legacyRows, await bg.preloadExistingEvents('fake-token', cal, legacyRows));
  const oldKeys = keysIn(gcal, cal);
  assert.ok(oldKeys.length === 5 && oldKeys.every((k) => !k.includes('|')), `precondition, 1.4.0 keys: ${oldKeys.join(', ')}`);

  const r = await bg.syncNow();
  const keys = keysIn(gcal, cal);
  assert.equal(gcal.calendars.size, 1);
  assert.equal(keys.length, oldKeys.length);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.every((k) => k.includes('|')), `new keys are session ids: ${keys.join(', ')}`);
  assert.equal(r.deleted, oldKeys.length);
  gcal.resetLog(); // and the next sync is a pure update
  await bg.syncNow();
  assert.deepEqual([...new Set(gcal.log.map((e) => e.method))].sort(), ['GET', 'PATCH']);
});
