'use strict';
// How homework text is read (question 2 of the December 2026 technical review;
// Q-numbers match the review report). The scanner reads DOM text nodes with a
// TreeWalker; there is no OCR. Synthetic pages only. "Known limitation" tests pin
// today's behaviour on purpose; update them when the limitation is lifted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { capture, homeworkPage } = require('./helpers/load-scanner');
const { loadBackground } = require('./helpers/load-background');
const { createFakeGcal } = require('./helpers/fake-gcal');

const NOW = new Date(2026, 11, 7, 9, 0, 0).getTime(); // Monday 7 Dec 2026, 09:00 local
const TODAY = '2026-12-07';
const TOMORROW = '2026-12-08';
const fresh = () => ({ local: {}, sync: {} });
const day = (heading, ...entries) => ({ heading, entries: entries.map(([subject, ...lines]) => ({ subject, lines })) });
const summary = (items) => items.map((x) => `${x.dueDate} ${x.subject} [${x.type}] ${x.notes}`);

test('Q2.1 one line per DOM text node; <b>, <br> and links are flattened into the notes', async () => {
  const r = await capture(homeworkPage([day('Pour demain', ['FRANÇAIS',
    'Lire <b>attentivement</b> le texte<br>puis répondre <a href="https://example.org/fiche">fiche</a>'])]), { store: fresh(), now: NOW });
  assert.deepEqual(r.chunk.slice(2, 7), ['Lire', 'attentivement', 'le texte', 'puis répondre', 'fiche (https://example.org/fiche)']);
  assert.equal(r.stored[0].notes, 'Lire attentivement le texte puis répondre fiche (https://example.org/fiche)');
});

test('Q2.2 accents: matching ignores them, notes keep them; the subject takes the catalogue spelling', async () => {
  const r = await capture(homeworkPage([day('Pour mercredi 9 déc.', ['MATHÉMATIQUES', 'Démontrer l’égalité ; réécrire la leçon'])]), { store: fresh(), now: NOW });
  assert.equal(r.stored[0].dueDate, '2026-12-09');
  assert.equal(r.stored[0].notes, 'Démontrer l’égalité ; réécrire la leçon');
  assert.equal(r.stored[0].subject, 'MATHEMATIQUES'); // the first catalogue entry for this subject has no accent
});

for (const [label, heading] of [['ASCII apostrophe', "Pour aujourd'hui"], ['typographic apostrophe', 'Pour aujourd’hui']]) {
  test(`Q2.3 "${heading}" (${label}) is read as today's date`, async () => {
    const r = await capture(homeworkPage([
      day(heading, ['PHYSIQUE-CHIMIE', 'Rendre le compte-rendu']),
      day('Pour demain', ['ANGLAIS', 'Read chapter 3'])]), { store: fresh(), now: NOW });
    assert.deepEqual(summary(r.stored).filter((s) => s.startsWith(TODAY)), [`${TODAY} PHYSIQUE-CHIMIE [homework] Rendre le compte-rendu`],
      `stored: ${JSON.stringify(summary(r.stored))}`);
  });
}

test('Q2.4 description lines starting with "Faites…" / "Compte rendu…" are kept', async () => {
  const r = await capture(homeworkPage([day('Pour demain', ['PHYSIQUE-CHIMIE', 'Faites les exercices 12 et 13 p. 87', 'Compte rendu du TP à rendre'])]), { store: fresh(), now: NOW });
  assert.equal(r.stored[0].notes, 'Faites les exercices 12 et 13 p. 87 Compte rendu du TP à rendre', `stored: ${JSON.stringify(summary(r.stored))}`);
});

test('Q2.5 a "VIE DE CLASSE" entry is kept as its own item', async () => {
  const r = await capture(homeworkPage([day('Pour demain', ['ANGLAIS', 'Read chapter 3'], ['VIE DE CLASSE', 'Apporter la fiche signée'])]), { store: fresh(), now: NOW });
  assert.deepEqual(summary(r.stored), [`${TOMORROW} ANGLAIS [homework] Read chapter 3`, `${TOMORROW} VIE DE CLASSE [homework] Apporter la fiche signée`]);
});

test('Q2.6 description lines that start like a subject ("Questions…", "Ses…") stay in the notes', async () => {
  const r = await capture(homeworkPage([day('Pour demain',
    ['MATHÉMATIQUES', 'Lire le cours p. 86', 'Questions 1 à 4 p. 87'],
    ['PHILOSOPHIE', 'Texte de Rousseau.', 'Ses arguments sont-ils convaincants ?'])]), { store: fresh(), now: NOW });
  assert.deepEqual(summary(r.stored), [
    `${TOMORROW} MATHEMATIQUES [homework] Lire le cours p. 86 Questions 1 à 4 p. 87`,
    `${TOMORROW} PHILOSOPHIE [homework] Texte de Rousseau. Ses arguments sont-ils convaincants ?`]);
});

test('Q2.7 an ALL-CAPS reminder inside a description stays in the notes', async () => {
  const r = await capture(homeworkPage([day('Pour demain',
    ['SVT', 'Apprendre le schéma', '<b>NE PAS OUBLIER LA BLOUSE</b>', 'Lire p. 12'],
    ['ANGLAIS', 'Read chapter 3', 'DON\'T FORGET YOUR CALCULATOR'])]), { store: fresh(), now: NOW });
  assert.deepEqual(summary(r.stored), [
    `${TOMORROW} ANGLAIS [homework] Read chapter 3 DON'T FORGET YOUR CALCULATOR`,
    `${TOMORROW} SVT [homework] Apprendre le schéma NE PAS OUBLIER LA BLOUSE Lire p. 12`]);
});

test('Q2.7b an unknown ALL-CAPS line with nothing under it joins the entry above', async () => {
  const r = await capture(homeworkPage([day('Pour demain',
    ['MATHÉMATIQUES', 'Exercices 3 et 4 p. 51', 'CALCULATRICE OBLIGATOIRE'],
    ['ANGLAIS', 'Read chapter 3'])]), { store: fresh(), now: NOW });
  assert.deepEqual(summary(r.stored), [
    `${TOMORROW} ANGLAIS [homework] Read chapter 3`,
    `${TOMORROW} MATHEMATIQUES [homework] Exercices 3 et 4 p. 51 CALCULATRICE OBLIGATOIRE`]);
});

test('Q2.7c an unknown ALL-CAPS subject with a description is still a subject', async () => {
  const r = await capture(homeworkPage([day('Pour demain',
    ['ANGLAIS', 'Read chapter 3'],
    ['CLUB ROBOTIQUE', 'Finir le montage du bras'])]), { store: fresh(), now: NOW });
  assert.deepEqual(summary(r.stored), [
    `${TOMORROW} ANGLAIS [homework] Read chapter 3`,
    `${TOMORROW} CLUB ROBOTIQUE [homework] Finir le montage du bras`]);
});

test('Q2.8 "Pour jeudi : …" inside a description does not re-date the following entries', async () => {
  const r = await capture(homeworkPage([day('Pour demain', ['FRANÇAIS', 'Pour jeudi : apprendre la fable'], ['ANGLAIS', 'Read chapter 3'])]), { store: fresh(), now: NOW });
  assert.deepEqual(summary(r.stored), [`${TOMORROW} ANGLAIS [homework] Read chapter 3`, `${TOMORROW} FRANCAIS [homework] Pour jeudi : apprendre la fable`]);
});

test('Q2.9 test detection uses whole words ("words" and "protestante" are not tests)', async () => {
  const r = await capture(homeworkPage([day('Pour demain',
    ['ANGLAIS', 'Learn the words on page 12'],
    ['HISTOIRE-GÉOGRAPHIE', 'Lire le chapitre sur la Réforme protestante'],
    ['PHYSIQUE-CHIMIE', 'Contrôle sur le chapitre 2'])]), { store: fresh(), now: NOW });
  assert.deepEqual(r.stored.map((x) => `${x.subject}:${x.type}`), ['ANGLAIS:homework', 'HISTOIRE-GEOGRAPHIE:homework', 'PHYSIQUE-CHIMIE:test']);
});

test('Q2.10 "1er" in a date heading is the first of the month (next year when that is past)', async () => {
  const r = await capture(homeworkPage([
    day('Pour vendredi 1er janvier', ['ANGLAIS', 'Essay']),
    day('Pour lundi 4 janvier', ['FRANÇAIS', 'Lire le chapitre 5'])]), { store: fresh(), now: NOW });
  assert.deepEqual(r.stored.map((x) => `${x.dueDate} ${x.subject}`), ['2027-01-01 ANGLAIS', '2027-01-04 FRANCAIS']);
});

test('Q2.11 ICS dates with parameters (;VALUE=DATE, ;TZID=) are imported; only the worker reads the feed', async () => {
  const url = 'https://feeds.example.test/devoirs.ics';
  const ics = ['BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20261209', 'SUMMARY:ESPAGNOL', 'DESCRIPTION:Apprendre le vocabulaire', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;TZID=Europe/Paris:20261210T080000', 'SUMMARY:SVT', 'DESCRIPTION:Schéma de la cellule', 'END:VEVENT',
    'END:VCALENDAR'].join('\r\n');
  const store = { local: {}, sync: { icsEnabled: true, icsUrl: url } };
  const page = await capture(homeworkPage([day('Pour demain', ['ANGLAIS', 'Read chapter 3'])]), { store, now: NOW, icsText: ics });
  assert.deepEqual(page.stored.map((x) => `${x.dueDate} ${x.subject}`), [`${TOMORROW} ANGLAIS`]);
  assert.deepEqual(page.messages.filter((m) => m && m.type === 'PRONOTE_FETCH_ICS'), []);
  const net = { fetch: async (u) => (u === url ? { ok: true, status: 200, text: async () => ics } : createFakeGcal().fetch(u)) };
  const bg = loadBackground({ now: NOW, gcal: net, local: store.local, sync: store.sync });
  await bg.refreshIcsIfEnabled();
  assert.deepEqual(bg.store.local.pronoteItems.map((x) => `${x.dueDate} ${x.subject}`),
    [`${TOMORROW} ANGLAIS`, '2026-12-09 ESPAGNOL', '2026-12-10 SVT']);
});

test('Q2.12 a description line ending with ":" stays in the notes instead of becoming a subject', async () => {
  const r = await capture(homeworkPage([day('Pour demain',
    ['ESPAGNOL LV2', 'Repaso sur la Bomba', 'Lire la transcription de la CO :', 'Cómo es la relación de Puerto Rico con Estados Unidos'],
    ['ARABE LV3', 'Le test se compose de :', '-Compréhension écrite, expression écrite'])]), { store: fresh(), now: NOW });
  assert.deepEqual(summary(r.stored), [
    `${TOMORROW} ARABE LV3 [test] Le test se compose de : -Compréhension écrite, expression écrite`,
    `${TOMORROW} ESPAGNOL LV2 [homework] Repaso sur la Bomba Lire la transcription de la CO : Cómo es la relación de Puerto Rico con Estados Unidos`]);
});

test('Q2.13 "Name:" headers still start an entry when the name is a subject', async () => {
  const r = await capture(homeworkPage([day('Pour demain',
    ['Français :', 'Rendre le coupon signé'],
    ['TRAVAUX PRATIQUES :', 'Apporter la blouse'])]), { store: fresh(), now: NOW });
  assert.deepEqual(summary(r.stored), [
    `${TOMORROW} FRANCAIS [homework] Rendre le coupon signé`,
    `${TOMORROW} TRAVAUX PRATIQUES [homework] Apporter la blouse`]);
});
