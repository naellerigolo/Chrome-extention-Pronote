'use strict';
// How the managed Google calendar is found or created and how synced events are
// recognised (question 4 of the December 2026 technical review; Q-numbers match the
// review report). Real background.js against an in-memory fake Google Calendar with
// fault injection; no network. "Known limitation" tests pin today's behaviour on
// purpose; update them when the limitation is lifted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers/load-background');
const { createFakeGcal } = require('./helpers/fake-gcal');

const NOW = new Date(2026, 11, 7, 9, 0, 0).getTime(); // Monday 7 Dec 2026, 09:00 local
const ITEMS = [ // -> 5 study sessions: MATHS on 9 Dec, PHYSIQUE review 8..11 Dec
  { subject: 'MATHS', dueDate: '2026-12-10', type: 'homework', notes: 'Ex 1 p. 42' },
  { subject: 'PHYSIQUE', dueDate: '2026-12-12', type: 'test', notes: 'Contrôle chapitre 2' }
];
function setup({ gcalOpts, local } = {}) {
  const gcal = createFakeGcal(gcalOpts);
  const bg = loadBackground({ now: NOW, gcal, local: { pronoteItems: ITEMS, ...(local || {}) } });
  return { gcal, bg };
}
const methods = (log) => log.reduce((a, e) => ((a[e.method] = (a[e.method] || 0) + 1), a), {});
const dupKeys = (gcal, cal) => Object.entries(gcal.countByKey(cal)).filter(([, n]) => n > 1);
const perCalendar = (gcal) => [...gcal.calendars.values()].map((c) => `${c.id}: ${c.events.size} events`).join(', ');
const waitFor = async (cond) => { for (let i = 0; i < 2000 && !cond(); i++) await new Promise((r) => setTimeout(r, 1)); };
const isList = (e) => e.method === 'GET' && e.path.endsWith('/events');
const isCalendarGet = (e) => e.method === 'GET' && /\/calendars\/[^/]+$/.test(e.path);

test('Q4.1 syncing the same data twice updates the existing events (no new ones)', async () => {
  const { gcal, bg } = setup();
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  gcal.resetLog();
  await bg.syncNow();
  assert.equal(gcal.calendars.size, 1);
  assert.equal(gcal.events(cal).length, 5);
  assert.deepEqual(methods(gcal.log), { GET: 2, PATCH: 5 }); // every event is re-sent, even when unchanged
});

test('Q4.2 first sync: a manual and an automatic sync at the same time create one calendar', async () => {
  const { gcal, bg } = setup();
  await Promise.all([bg.syncNow(), bg.runAutoGcalSync('items')]);
  assert.equal(gcal.calendars.size, 1, perCalendar(gcal));
});

test('Q4.3 an automatic sync starting while a manual sync runs does not duplicate a new session', async () => {
  const { gcal, bg } = setup();
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  bg.store.local.pronoteItems = [...ITEMS, { subject: 'ANGLAIS', dueDate: '2026-12-21', type: 'homework', notes: 'Essay' }];
  gcal.resetLog();
  const manual = bg.syncNow(); // e.g. the options page after an edit (GCAL_SYNC_NOW)
  await waitFor(() => gcal.log.some(isList)); // the manual sync has listed the existing events
  const auto = bg.runAutoGcalSync('items'); // what storage.onChanged schedules 1.5 s after the same write
  await Promise.all([manual, auto]);
  assert.equal(gcal.events(cal).length, 6, `duplicated keys: ${JSON.stringify(dupKeys(gcal, cal))}`);
});

test('Q4.4 a retry after a partial failure creates only the missing event', async () => {
  const { gcal, bg } = setup();
  let posts = 0;
  gcal.fault((e) => e.method === 'POST' && e.path.endsWith('/events') && ++posts === 2, 500);
  const first = await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  assert.equal(first.errors.length, 1);
  assert.equal(gcal.events(cal).length, 4);
  await bg.syncNow();
  assert.equal(gcal.events(cal).length, 5);
  assert.deepEqual(dupKeys(gcal, cal), []);
});

test('Q4.5 a failed event listing changes nothing and is reported', async () => {
  const { gcal, bg } = setup();
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  gcal.fault(isList, 503);
  const r = await bg.syncNow();
  assert.equal(gcal.events(cal).length, 5, `sync answered ${JSON.stringify(r)}`);
  assert.equal(r.upserted, 0);
  assert.match(String(r.errors[0] && r.errors[0].error), /LIST 503/);
  await bg.syncNow();
  assert.equal(gcal.events(cal).length, 5);
});

test('Q4.6 a failure on page 2 of the listing does not duplicate the events on that page', async () => {
  const { gcal, bg } = setup({ gcalOpts: { pageSize: 2 } });
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  gcal.fault((e) => isList(e) && e.query.pageToken === '2', 503);
  await bg.syncNow();
  assert.equal(gcal.events(cal).length, 5, `duplicated keys: ${JSON.stringify(dupKeys(gcal, cal))}`);
});

test('Q4.7 a transient error while checking the calendar does not create a second calendar', async () => {
  const { gcal, bg } = setup();
  await bg.syncNow();
  gcal.fault(isCalendarGet, 503);
  await bg.syncNow();
  assert.equal(gcal.calendars.size, 1, perCalendar(gcal));
});

test('Q4.8 a 404 on one event (automatic sync) does not replace the whole calendar', async () => {
  const { gcal, bg } = setup();
  await bg.syncNow();
  gcal.fault((e) => e.method === 'PATCH', 404);
  await bg.runAutoGcalSync('items');
  assert.equal(gcal.calendars.size, 1, perCalendar(gcal));
});

test('Q4.9 a 404 on one event (manual sync) does not make the next sync create a calendar', async () => {
  const { gcal, bg } = setup();
  await bg.syncNow();
  gcal.fault((e) => e.method === 'PATCH', 404);
  const r = await bg.syncNow();
  const cachedAfter = bg.store.local.gcalCalendarId;
  await bg.syncNow();
  assert.equal(gcal.calendars.size, 1, `after the 404: upserted=${r.upserted}, cached id=${cachedAfter}; next sync -> ${perCalendar(gcal)}`);
});

test('Q4.9b a calendar deleted in Google is re-created on the next sync', async () => {
  const { gcal, bg } = setup();
  await bg.syncNow();
  const oldCal = bg.store.local.gcalCalendarId;
  gcal.calendars.delete(oldCal); // the student deleted it in Google Calendar
  const r = await bg.syncNow();
  const newCal = bg.store.local.gcalCalendarId;
  assert.notEqual(newCal, oldCal);
  assert.equal(gcal.calendars.size, 1);
  assert.equal(gcal.events(newCal).length, 5, `sync answered ${JSON.stringify(r)}`);
});

test('Q4.10 "Delete all homework" then sync removes the synced sessions', async () => {
  const { gcal, bg } = setup();
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  bg.store.local.pronoteItems = [];
  bg.store.local.planOverrides = {};
  const r = await bg.syncNow();
  assert.equal(gcal.events(cal).length, 0, `sync answered ${JSON.stringify(r)}`);
  assert.equal(gcal.calendars.size, 1);
});

test('Q4.11 removing a far-future item deletes its event even outside the remaining plan dates', async () => {
  const far = { subject: 'ANGLAIS', dueDate: '2026-12-28', type: 'homework', notes: 'Essay' };
  const { gcal, bg } = setup({ local: { pronoteItems: [ITEMS[0], far] } });
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  bg.store.local.pronoteItems = [ITEMS[0]];
  await bg.syncNow();
  assert.deepEqual(gcal.events(cal).map((e) => `${e.start.dateTime.slice(0, 10)} ${e.summary}`), ['2026-12-09 Homework MATHS (1/1)']);
});

test('Q4.12 known limitation: empty local storage (reinstall, second computer) creates a second calendar', async () => {
  const gcal = createFakeGcal();
  await loadBackground({ now: NOW, gcal, local: { pronoteItems: ITEMS } }).syncNow();
  await loadBackground({ now: NOW, gcal, local: { pronoteItems: ITEMS } }).syncNow();
  assert.equal(gcal.calendars.size, 2); // the description marker is written but never searched for
});

test('a 401 while listing events still triggers the re-consent retry, without duplicates', async () => {
  const { gcal, bg } = setup({ local: { pronoteItems: [ITEMS[0]] } });
  await bg.syncNow();
  const cal = bg.store.local.gcalCalendarId;
  gcal.fault(isList, 401);
  const r = await bg.syncNow();
  assert.equal(r.ok, true);
  assert.equal(r.upserted, 1, JSON.stringify(r));
  assert.equal(gcal.events(cal).length, 1);
});
