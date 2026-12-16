// Values and pure helpers shared by the service worker, the options page, the
// settings page and the popup. Each loads this first: background.js importScripts() it,
// options.html, settings.html and popup.html load it ahead of their own scripts.

const DAY_NAMES = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  fr: ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']
};

// Minutes per item type and difficulty. The worker schedules against these and
// both pages display them, so they have to be one list.
const defaultStudyDurations = {
  homework: { easy: 25, medium: 45, hard: 75 },
  test: { easy: 30, medium: 60, hard: 90 }
};

const defaultStudyWindows = {
  '1': [{ start: '18:00', end: '21:00' }],
  '2': [{ start: '18:00', end: '21:00' }],
  '3': [{ start: '18:00', end: '21:00' }],
  '4': [{ start: '18:00', end: '21:00' }],
  '5': [{ start: '18:00', end: '21:00' }],
  '6': [{ start: '10:00', end: '20:00' }],
  '0': [{ start: '10:00', end: '20:00' }]
};

const RECURRING_KEY = 'recurringEvents';
const PLAN_OVERRIDES_KEY = 'planOverrides';
const STUDY_SESSIONS_KEY = 'studySessions';
const ONBOARDING_KEY = 'onboarding_seen';
const MAX_PRONOTE_ITEMS = 1200;

function resolveItemKind(item) {
  const type = String(item?.type || '').toLowerCase();
  return type === 'test' || type === 'both' ? 'test' : 'homework';
}

// Keeps the MAX_PRONOTE_ITEMS items with the latest due dates, so pruning drops
// the oldest work first. The options page used to keep whichever items happened to
// sit at the end of the array, which pruned a different set than the worker did
// from the same stored list.
function prunePronoteItems(list) {
  const src = Array.isArray(list) ? list : [];
  if (src.length <= MAX_PRONOTE_ITEMS) return src;
  return src
    .slice()
    .sort((a, b) => String(a?.dueDate || '').localeCompare(String(b?.dueDate || '')))
    .slice(-MAX_PRONOTE_ITEMS);
}

// Identity of a captured homework item: subject + due date. The type is derived
// from the description (a "contrôle" makes it a test), so it changes when a teacher
// edits the text and must not be part of the identity.
function homeworkSubjectKey(item) {
  return String(item?.subject || '')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .toLowerCase().replace(/\s+/g, ' ').trim().replace(/\s*:$/, '');
}
function homeworkKey(item) {
  return `${homeworkSubjectKey(item)}|${item?.dueDate || ''}`;
}

// Merges a fresh capture into the stored list. A stored item takes the captured
// notes and type (PRONOTE is the source of truth for those) and keeps what the
// student set (difficulty, manualMinutes, sessionCount, and the type once they chose
// it themselves: typeSetByStudent) plus its stored subject spelling, which
// study-session ids are built from. Lists saved before this rule can hold several
// items with one key; they are folded into the first.
// `updated` counts moved items too, so callers that save on `updated` save moves.
function mergeCapturedItems(stored, captured) {
  const merged = [];
  const at = new Map();
  let folded = 0;
  for (const s of Array.isArray(stored) ? stored : []) {
    if (!s) continue;
    const k = homeworkKey(s);
    if (at.has(k)) {
      const first = merged[at.get(k)];
      const a = String(first.notes || '');
      const b = String(s.notes || '');
      if (b && !a.includes(b)) first.notes = b.includes(a) ? b : `${a} ${b}`.trim();
      if ((s.type || 'homework') !== (first.type || 'homework')) first.type = 'both';
      folded++;
      continue;
    }
    at.set(k, merged.length);
    merged.push({ ...s });
  }
  const incoming = (Array.isArray(captured) ? captured : []).filter((c) => c && c.dueDate);
  const capturedKeys = new Set(incoming.map(homeworkKey));
  const capturedDates = incoming.map((c) => String(c.dueDate)).sort();
  const firstDate = capturedDates[0];
  const lastDate = capturedDates[capturedDates.length - 1];
  const textOf = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const typeFor = (cur, c) => (cur.typeSetByStudent ? (cur.type || 'homework') : (c.type || 'homework'));
  // A homework the teacher postponed comes back under its new date with the same text,
  // and its old date, inside the span this capture covers, no longer lists it. That is
  // a move, not a second homework. A capture of another week says nothing about this
  // one, so dates outside the span are never touched.
  const postponedFrom = (c) => {
    const text = textOf(c.notes);
    if (!text) return -1;
    return merged.findIndex((s) => s && s.dueDate !== c.dueDate &&
      String(s.dueDate || '') >= firstDate && String(s.dueDate || '') <= lastDate &&
      homeworkSubjectKey(s) === homeworkSubjectKey(c) &&
      !capturedKeys.has(homeworkKey(s)) && textOf(s.notes) === text);
  };
  let added = 0;
  let updated = 0;
  let moved = 0;
  for (const c of incoming) {
    const k = homeworkKey(c);
    if (!at.has(k)) {
      const from = postponedFrom(c);
      if (from >= 0) {
        const cur = merged[from];
        at.delete(homeworkKey(cur));
        merged[from] = { ...cur, dueDate: c.dueDate, notes: String(c.notes || ''), type: typeFor(cur, c) };
        at.set(k, from);
        moved++;
        continue;
      }
      at.set(k, merged.length);
      merged.push({ ...c });
      added++;
      continue;
    }
    const cur = merged[at.get(k)];
    const notes = String(c.notes || '');
    const type = typeFor(cur, c);
    if (String(cur.notes || '') !== notes || (cur.type || 'homework') !== type) {
      merged[at.get(k)] = { ...cur, notes, type };
      updated++;
    }
  }
  merged.sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')) ||
    String(a.subject || '').localeCompare(String(b.subject || '')));
  return { merged, added, updated: updated + moved, moved, folded };
}

// Whole words only: "words" (contains "ds") and "protestante" (contains "test")
// used to turn homework into a test, and the type feeds the study plan.
const TEST_WORDS_RE = /\b(controles?|evaluations?|interrogations?|ds|dst|tests?|quiz|examens?|epreuves?)\b/;
function isTestText(text) {
  return TEST_WORDS_RE.test(String(text || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase());
}

// A DD/MM reminder date as YYYY-MM-DD, or null when that day never exists (31/02,
// 31/04). With a year, the day must exist in that year, so 29/02 only in leap years.
// Without one, it is the next time the day comes round from todayISO: 29/02 moves to
// the next leap year instead of becoming a date like 2027-02-29 that matches no day.
function dayMonthToISO(dd, mm, year, todayISO) {
  const day = parseInt(dd, 10);
  const month = parseInt(mm, 10);
  if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12)) return null;
  const exists = (y) => { const d = new Date(y, month - 1, day); return d.getMonth() === month - 1 && d.getDate() === day; };
  const iso = (y) => `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const fixed = parseInt(year, 10);
  if (Number.isFinite(fixed) && fixed >= 2000) return exists(fixed) ? iso(fixed) : null;
  const today = todayISO || (() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; })();
  // Eight years is enough to reach a leap year; a day that never exists stops here.
  for (let y = parseInt(today.slice(0, 4), 10), guard = 0; guard <= 8; y++, guard++) {
    if (exists(y) && iso(y) >= today) return iso(y);
  }
  return null;
}

// Hour label for a time axis, following the 12h/24h preference: "14:00" or "2 PM".
// 24 is the end of the day: "24:00" or "12 AM".
function clockHourLabel(hour, timeFormat) {
  const h = parseInt(hour, 10) || 0;
  if (timeFormat === '24h') return `${String(h).padStart(2, '0')}:00`;
  const h24 = ((h % 24) + 24) % 24;
  return `${((h24 + 11) % 12) + 1} ${h24 >= 12 ? 'PM' : 'AM'}`;
}
