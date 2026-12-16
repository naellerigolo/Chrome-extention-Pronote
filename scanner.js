"use strict";
(function () {
  const STABILITY_MS = 900;
  const MAX_WAIT_MS = 25000;
  const EXTRA_SETTLE_MS = 300;
  const MAX_STORED_ITEMS = 1200;

  const navEventName = "pronote-locationchange";
  (function patchHistory() {
    const fire = () => window.dispatchEvent(new Event(navEventName));
    const p = history.pushState, r = history.replaceState;
    history.pushState = function () { const x = p.apply(this, arguments); fire(); return x; };
    history.replaceState = function () { const x = r.apply(this, arguments); fire(); return x; };
    window.addEventListener("popstate", fire);
  })();

  let allowAutoCapture = true; // Auto-capture on load by default

  // Auto-run on initial load
  runAutoCapture();
  window.addEventListener(navEventName, () => { if (allowAutoCapture) runAutoCapture(); });

  // Simple in-page toast
  function toast(msg) {
    try {
      const d = document;
      const host = (d.body || d.documentElement || d);
      const el = d.createElement('div');
      el.textContent = String(msg || '');
      el.style.cssText = 'position:fixed;right:12px;bottom:12px;max-width:60vw;background:rgba(0,0,0,0.85);color:#fff;padding:10px 14px;border-radius:10px;font:13px system-ui, -apple-system, Segoe UI, Roboto;z-index:2147483647;box-shadow:0 8px 24px rgba(0,0,0,.35);pointer-events:none;';
      host.appendChild(el);
      setTimeout(() => { try { el.remove(); } catch { } }, 3000);
    } catch { }
  }

  // Allow background to force a capture after a short delay
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg) return;
      if (msg.type === 'PRONOTE_SET_REPLACE_MODE') {
        try { window.__PRONOTE_REPLACE_MODE = true; toast('Replace mode armed'); } catch { }
        sendResponse({ ok: true });
        return true;
      }
      if (msg.type === 'PRONOTE_FORCE_CAPTURE') {
        // Arm capture for a short window and run after a brief delay
        try { window.__PRONOTE_FORCE_SCAN = true; } catch { }
        allowAutoCapture = true;
        setTimeout(() => { allowAutoCapture = false; }, 60000);
        toast('Capturing…');
        try { console.info('[PRONOTE planner] Force capture received; arming...'); } catch { }
        setTimeout(() => {
          try { console.info('[PRONOTE planner] Running auto-capture...'); } catch { }
          try { runAutoCapture(); } catch { }
          // Fallback: if finalize was already prepared inside a previous run
          try { if (typeof window.__PRONOTE_finalize === 'function') window.__PRONOTE_finalize(); } catch { }
        }, 1500);
        sendResponse({ ok: true });
        return true;
      }
    });
  } catch { }

  function runAutoCapture() {
    try { console.info('[PRONOTE planner] runAutoCapture entry; allowed=', allowAutoCapture); } catch { }
    const forceScan = !!window.__PRONOTE_FORCE_SCAN;
    try { window.__PRONOTE_FORCE_SCAN = false; } catch { }
    // If we're on the login screen, wait for homework content to appear before scanning.
    try {
      const bodyText = (document.body && document.body.innerText ? document.body.innerText : '')
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
      const hasPasswordField = !!document.querySelector('input[type="password"], input[name*="pass" i]');
      const hasLoginText = /connexion|login|se connecter|mot de passe|identifiant/.test(bodyText);
      const hasHomework = /travail a faire|cahier de textes|homework|devoirs|pour aujourd|pour demain|non fait|j'ai termine|jai termine/.test(bodyText);
      const looksLikeLogin = hasPasswordField && hasLoginText;
      if (!forceScan && looksLikeLogin && !hasHomework) {
        if (!window.__PRONOTE_WAITING_FOR_HOMEWORK) {
          window.__PRONOTE_WAITING_FOR_HOMEWORK = true;
          const obs = new MutationObserver(() => {
            const text = (document.body && document.body.innerText ? document.body.innerText : '')
              .normalize('NFD')
              .replace(/\p{Diacritic}/gu, '')
              .toLowerCase();
            const ready = /travail a faire|cahier de textes|homework|devoirs|pour aujourd|pour demain|non fait|j'ai termine|jai termine/.test(text);
            if (ready) {
              try { obs.disconnect(); } catch { }
              window.__PRONOTE_WAITING_FOR_HOMEWORK = false;
              setTimeout(() => { try { runAutoCapture(); } catch { } }, 500);
            }
          });
          try { obs.observe(document.body || document.documentElement, { childList: true, subtree: true }); } catch { }
          setTimeout(() => { try { obs.disconnect(); } catch { } window.__PRONOTE_WAITING_FOR_HOMEWORK = false; }, 300000);
        }
        return;
      }
    } catch { }
    // If we got here via explicit trigger, run even if the guard is false
    if (!allowAutoCapture) { try { console.info('[PRONOTE planner] forcing capture even though allowAutoCapture=false'); } catch { } }

    let resolved = false;
    let stableTimer = null;
    let maxTimer = null;

    const iframeSeen = new Set();
    const pendingIframes = new Set();

    window.addEventListener("beforeunload", () => { if (!resolved) finalize(); }, { once: true });

    const mo = new MutationObserver(() => { scanIframes(); scheduleStableCheck(); });
    mo.observe(document, { childList: true, subtree: true });

    scanIframes();
    scheduleStableCheck();
    maxTimer = setTimeout(finalize, MAX_WAIT_MS);

    function scheduleStableCheck() {
      if (stableTimer) clearTimeout(stableTimer);
      stableTimer = setTimeout(() => {
        if (pendingIframes.size > 0) scheduleStableCheck();
        else setTimeout(finalize, EXTRA_SETTLE_MS);
      }, STABILITY_MS);
    }

    function isSameOrigin(frame) {
      try { void frame.contentWindow.location.href; return true; } catch { return false; }
    }

    function scanIframes() {
      const frames = Array.from(document.querySelectorAll("iframe"));
      for (const f of frames) {
        if (iframeSeen.has(f)) continue;
        iframeSeen.add(f);
        if (isSameOrigin(f)) {
          if (!f.contentDocument || f.contentDocument.readyState !== "complete") {
            pendingIframes.add(f);
            f.addEventListener("load", () => { pendingIframes.delete(f); scheduleStableCheck(); }, { once: true });
          }
        }
      }
    }

    function collectAllRoots(doc) {
      const roots = [doc.documentElement], stack = [doc.documentElement];
      while (stack.length) {
        const cur = stack.pop();
        const els = cur.querySelectorAll("*");
        for (const el of els) if (el.shadowRoot) { roots.push(el.shadowRoot); stack.push(el.shadowRoot); }
      }
      return roots;
    }

    function isVisibleElement(el) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || parseFloat(cs.opacity || "1") === 0) return false;
      return true;
    }

    function visibleLinesFromNode(root) {
      const out = [];
      const doc = root.ownerDocument || document;
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => {
          if (!n.parentElement) return NodeFilter.FILTER_REJECT;
          if (!isVisibleElement(n.parentElement)) return NodeFilter.FILTER_REJECT;
          const s = n.nodeValue.replace(/\s+/g, " ").trim();
          if (!s) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let node;
      while ((node = walker.nextNode())) {
        let text = node.nodeValue.replace(/\s+/g, " ").trim();
        if (!text) continue;
        try {
          const anchor = node.parentElement?.closest("a");
          if (anchor && anchor.href) text += ` (${anchor.href})`;
        } catch { }
        out.push(text);
      }
      return out;
    }

    function visibleLinesFromDoc(doc) {
      const out = [];
      for (const r of collectAllRoots(doc)) out.push(...visibleLinesFromNode(r));
      return out;
    }

    function sameOriginIframeDocs() {
      const docs = [];
      for (const f of document.querySelectorAll("iframe")) {
        if (!isSameOrigin(f)) continue;
        try { if (f.contentDocument) docs.push(f.contentDocument); } catch { }
      }
      return docs;
    }

    function norm(s) {
      // Apostrophes go too: PRONOTE writes "aujourd'hui" (ASCII or ’) and the matchers
      // below compare against "aujourdhui".
      return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/['\u2019\u02bc]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
    }

    const START_LONG = "travail a faire pour les prochains jours";
    const START_SHORT = "travail a faire";
    const END_PHRASES = [
      "dernieres ressources pedagogiques",
      "carnet de correspondance",
      "dernieres notes",
      "agenda",
      "cdi / library",
      "informations & sondages",
      "mentions legales",
      "page de l'etablissement"
    ].map(norm);
    const NOISE_PREFIXES = [
      "acceder au menu", "acceder au contenu", "declaration d'accessibilite", "plan du site", "lycee francais de new york",
      "espace eleves", "accueil", "mes donnees", "compte", "cahier de textes", "contenu et ressources", "travail a faire",
      "notes", "mes notes", "releve", "competences", "evaluations", "bilan par domaine", "evaluations par competence",
      "niveaux de maitrise par matiere", "vie scolaire", "vie", "scolaire", "emploi du temps", "carnet", "communication",
      "informations & sondages", "agenda", "aucune notification", "page d'accueil", "precedente connexion", "tout voir",
      "j'ai termine", "non fait", "fait"
    ].map(norm);

    function looksLikeHomeworkBlock(lines, idx) {
      const w = lines.slice(idx + 1, idx + 6).map(norm);
      return w.some(l => l === "tout voir" || l.startsWith("pour") || l === "pour");
    }

    function isLikelyDueHeading(n) {
      let t = String(n || "").replace(/[.!:]+$/, "").trim();
      if (t.startsWith("pour ")) t = t.slice(5).trim();
      if (!t) return false;
      if (t === "aujourdhui" || t === "demain" || t === "apres demain" || t === "apres-demain") return true;
      // "Pour jeudi : apprendre la fable" inside a description is a sentence, not a heading.
      if (/:\s*\S/.test(t) || t.length > 40) return false;
      return /^(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/.test(t);
    }

    function findHomeworkSlice(allLines) {
      const raw = allLines.map(s => s.replace(/\s+/g, " ").trim()).filter(Boolean);
      const lower = raw.map(norm);
      let start = lower.indexOf(START_LONG);
      if (start === -1) {
        const cands = [];
        for (let i = 0; i < lower.length; i++) if (lower[i] === START_SHORT && looksLikeHomeworkBlock(raw, i)) cands.push(i);
        start = cands.length ? cands[0] : -1;
      }
      // Some PRONOTE layouts start directly with "Pour aujourd'hui" without the "Travail à faire" header.
      if (start === -1) {
        start = lower.findIndex((n) => isLikelyDueHeading(n));
      }
      if (start === -1) return [];
      let end = raw.length;
      for (let i = start + 1; i < lower.length; i++) if (END_PHRASES.some(t => lower[i].startsWith(t))) { end = i; break; }
      const slice = raw.slice(start, end);
      const cleaned = [];
      let lastN = null;
      for (const line of slice) {
        const n = norm(line);
        if (!n) continue;
        // One-word labels ("fait", "vie", "notes", "compte") must be the whole line, or
        // "Faites…", "Compte rendu…" and the subject "VIE DE CLASSE" are thrown away.
        if (NOISE_PREFIXES.some(p => n === p || (p.includes(" ") && n.startsWith(p + " ")))) continue;
        // Deduplicate only consecutive identical lines to avoid dropping repeated subjects across days
        if (n === lastN) continue;
        cleaned.push(line);
        lastN = n;
      }
      return cleaned;
    }

    // Parses items from the page's heading / subject / description grouping.
    function parseHomeworkFromChunk(lines) {
      const items = [];
      // Local helpers and dictionaries
      const months = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12 };
      const monthsAbbrev = { janv: 1, fevr: 2, fev: 2, mar: 3, avr: 4, mai: 5, juin: 6, juil: 7, aout: 8, sept: 9, oct: 10, nov: 11, dec: 12, octo: 10 };
      const days = { lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6, dimanche: 0 };
      const isDueHeading = (line) => isLikelyDueHeading(norm((line || "").replace(/[\s]+/g, ' ').trim()));
      function resolveHeadingDate(raw) {
        let t = norm((raw || "").replace(/[.!:]+$/, ""));
        if (t.startsWith("pour ")) t = t.slice(5).trim();
        if (!t) return "";
        // explicit dates first
        // "1er" is how French writes the first of the month ("vendredi 1er janvier").
        const dm = t.match(/\b(\d{1,2})(?:er)?\s+([a-z]+)\b/);
        const dmy = t.match(/\b(\d{1,2})[\\/-](\d{1,2})(?:[\\/-](\d{2,4}))?\b/);
        function toISO(y, m, d) { const yy = y < 100 ? 2000 + y : y; return `${yy}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }
        // When no year is written, pick the year that keeps the due date in the future
        // (PRONOTE homework is always upcoming); otherwise a "5 janvier" captured in
        // December would resolve to the current — already past — year.
        const now = new Date();
        const nowISO = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const resolveYear = (m, d) => { const cur = now.getFullYear(); return toISO(cur, m, d) < nowISO ? cur + 1 : cur; };
        if (dmy) { const d = parseInt(dmy[1], 10), m = parseInt(dmy[2], 10); if (dmy[3]) { const y = parseInt(dmy[3], 10); return toISO(y < 100 ? 2000 + y : y, m, d); } return toISO(resolveYear(m, d), m, d); }
        if (dm) { const d = parseInt(dm[1], 10); let key = dm[2].replace(/[^a-z]/g, ""); const m = months[key] || monthsAbbrev[key]; if (m) return toISO(resolveYear(m, d), m, d); }
        if (t === "aujourdhui") { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
        if (t === "demain") { const d = new Date(); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
        if (t === "apres demain" || t === "apres-demain") { const d = new Date(); d.setDate(d.getDate() + 2); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
        // weekday alone => next occurrence
        function nextWeekday(target) { const d = new Date(); let diff = target - d.getDay(); if (diff <= 0) diff += 7; d.setDate(d.getDate() + diff); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
        const wd = t.match(/\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/); if (wd && !/\b\d{1,2}(?:er)?\b/.test(t)) return nextWeekday(days[wd[1]]);
        // forms like 'jeudi 30 oct.' or '30 oct.' handled above
        return "";
      }
      // Why a line reads as a subject header: 'known' (catalogue name, known pattern or
      // "Name:") or 'caps' (an unknown all-caps line, the weakest signal); '' if not.
      const isSubjectLike = (line) => !!subjectKind(line);
      const subjectKind = (line) => {
        const t = (line || "").trim(); if (!t) return '';
        if (/https?:\/\//i.test(t)) return '';
        if (isKnownSubjectName(t)) return 'known';
        // Exclude generic action/assignment lines that can be all-caps (e.g., AND ANNOTATE, READ, HOMEWORK)
        const stop = /^(and\s+annotate|annotate|read|homework|quiz|test|evaluation|évaluation|controle|contrôle|ds|examen|epreuve|épreuve|pages?\b)/i;
        if (stop.test(t)) return '';
        // Known subjects and patterns
        // The stem must end the word ("Spectres…" is not SPE) and the line must not read as a sentence.
        if (!looksLikeSentence(t) && /^(SPE|SPÉ|FRANCAIS|FRANÇAIS|ANGLAIS|EPS|HISTOIRE|GEOGRAPHIE|GÉOGRAPHIE|ESPAGNOL|ARABE|NSI|PHYSIQUE|CHIMIE|LV\d)(?=$|[\s\-:(])/i.test(t)) return 'known';
        // "Name:" headers. Only a catalogue name or a capitalised name counts: a description
        // line introducing what follows ("Lire la transcription de la CO :", "Le test se
        // compose de :") split one homework into two and became a fake subject.
        if (/^[\p{L}\s\-]+:$/u.test(t)) {
          const name = t.replace(/\s*:$/, '');
          if (isKnownSubjectName(name)) return 'known';
          const letters = (name.match(/\p{L}/gu) || []).length;
          const upper = (name.match(/\p{Lu}/gu) || []).length;
          if (letters && upper / letters >= 0.7) return 'known';
        }
        return looksLikeAllCapsSubject(t) ? 'caps' : '';
      };
      // Unknown subject names are short capitalised names (several words, no leading number
      // or bullet). Reminders written in capitals ("NE PAS OUBLIER LA BLOUSE", "RAPPEL…")
      // carry a negation, an instruction or a reminder word, "!" or "?", or a bare number
      // ("EXERCICES 3 ET 4"); subject names do not.
      const CAPS_REMINDER_RE = /\b(ne|pas|oublier|oubliez|noubliez|apporter|apportez|amener|amenez|rendre|rendez|penser|pensez|prevoir|prevoyez|imprimer|imprimez|rappel|attention|important|urgent|bring|remember|forget|dont)\b/;
      function looksLikeAllCapsSubject(t) {
        if (/^([\d•]|-)/.test(t)) return false;
        if (/[!?]/.test(t) || /\b\d+\b/.test(t) || CAPS_REMINDER_RE.test(norm(t))) return false;
        const words = t.split(/\s+/).filter(Boolean);
        const letters = (t.match(/[\p{L}]/gu) || []).length;
        const upp = (t.match(/[A-ZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸ]/g) || []).length;
        const ratio = letters ? (upp / letters) : 0;
        return words.length >= 2 && ratio >= 0.7 && t.length <= 70;
      }

      let i = 0; let curDue = "";
      let pendingActions = [];
      let pendingCheckinNotes = [];
      const isCheckIn = (s) => { const t = norm((s || '').trim()); if (!t) return { is: false }; return { is: /^check\s*in\b/.test(t), advisory: /^check\s*in\b.*\badvisory\b/.test(t) }; };
      while (i < lines.length) {
        let raw = (lines[i] || "").trim();
        const n = norm(raw);
        if (!raw) { i++; continue; }
        if (n === "pour") { i++; continue; }
        if (isDueHeading(raw)) {
          // Flush any accumulated check-in notes for previous date
          if (pendingCheckinNotes.length && curDue) {
            const text = pendingCheckinNotes.join(' ').trim();
            if (text) items.push({ subject: 'Advisory Check-in', dueDate: curDue, type: 'homework', notes: text });
          }
          pendingCheckinNotes = [];
          pendingActions = [];
          curDue = resolveHeadingDate(raw) || curDue; i++; continue;
        }

        // Check-in lines handling
        const ci = isCheckIn(raw);
        if (ci.is && !ci.advisory) {
          if (curDue) pendingCheckinNotes.push(raw);
          i++; continue;
        }
        // Action-only lines (e.g., AND ANNOTATE, READ) – attach to next subject
        if (isActionOnlySubjectName(raw)) { if (curDue) pendingActions.push(raw); i++; continue; }
        const kind = subjectKind(raw);
        if (kind && curDue) {
          let subject = raw.replace(/:\s*$/, '');
          const ciSub = isCheckIn(subject);
          let usePendingCheckin = false;
          if (ciSub.is && ciSub.advisory) {
            subject = 'Advisory Check-in';
            usePendingCheckin = true;
          }
          const buf = []; i++;
          while (i < lines.length) {
            const r = (lines[i] || "").trim(); const nn = norm(r);
            if (!r) { i++; continue; }
            if (nn === "pour" || isDueHeading(r) || isSubjectLike(r)) break;
            buf.push(r); i++;
          }
          // Prepend any earlier check-in notes if this is an advisory subject
          if (usePendingCheckin && pendingCheckinNotes.length) {
            buf.unshift(pendingCheckinNotes.join(' '));
            pendingCheckinNotes = [];
          }
          // An unknown all-caps line with nothing under it is a reminder closing the entry
          // above ("CALCULATRICE OBLIGATOIRE"), not a subject of its own.
          const prev = items[items.length - 1];
          if (kind === 'caps' && !buf.length && !pendingActions.length && prev && prev.dueDate === curDue) {
            prev.notes = `${prev.notes || ''} ${raw}`.trim();
            if (isTestText(raw)) prev.type = 'test';
            continue;
          }
          // Prepend pending action-only lines captured before the subject
          if (pendingActions.length) { buf.unshift(pendingActions.join(' • ')); pendingActions = []; }
          const text = buf.join(" ").trim();
          const isTest = isTestText(text) || isTestText(subject);
          items.push({ subject: normalizeSubjectName(subject), dueDate: curDue, type: isTest ? "test" : "homework", notes: text });
          continue;
        }
        i++;
      }
      // Flush any remaining pending check-in at end of slice
      if (pendingCheckinNotes.length && curDue) {
        const text = pendingCheckinNotes.join(' ').trim();
        if (text) items.push({ subject: 'Advisory Check-in', dueDate: curDue, type: 'homework', notes: text });
      }
      return items;
    }

      // Description lines that read as a sentence are never subject headers.
      function looksLikeSentence(t) {
        return /[?!.;]|:\s*\S/.test(t) || t.length > 60;
      }

      function isKnownSubjectName(t) {
        const raw = String(t || '').trim();
        if (!raw) return false;
        const n = norm(raw);
        if (SUBJECT_MAP.has(n)) return true;
        // A catalogue name plus a group/level suffix ("ANGLAIS Honors", "MATHS (G2)"). Bare
        // prefixes matched "Questions…" (QUEST), "Ses arguments…" (SES), "Droites…" (DROIT).
        if (looksLikeSentence(raw)) return false;
        return SUBJECT_PREFIXES.some((s) => n.startsWith(s + ' ') || n.startsWith(s + '-') || n.startsWith(s + '('));
      }
      function isActionOnlySubjectName(t) {
        const x = String(t || '').trim().replace(/^[^A-Za-zÀ-ÿ]+/, '');
        return /^(and\s+annotate|annotate|read|homework|quiz|test|evaluation|évaluation|controle|contrôle|ds|examen|epreuve|épreuve|pages?\b)/i.test(x);
      }

      const SUBJECT_CATALOG = [
        "ADVISORY",
        "ALLEMAND",
        "ALLEMAND LV2",
        "ALLEMAND LV3",
        "Alumni Panel",
        "ANGLAIS",
        "ANGLAIS ACCELERATED",
        "Anglais BFA",
        "ANGLAIS BFI ACL",
        "ANGLAIS BFI AP LANG",
        "ANGLAIS BFI AP LIT",
        "Anglais ELL",
        "ANGLAIS Honors",
        "ANGLAIS Level 1",
        "ANGLAIS Level 2",
        "ANGLAIS LVA",
        "ANGLAIS OIB",
        "ANGLAIS STANDARD",
        "Honors",
        "Level 1",
        "Level 2",
        "Level 2/3",
        "AP BIOLOGY",
        "AP CALCULUS BC",
        "AP ECONOMICS",
        "AP ENGLISH",
        "AP EUROPEAN HISTORY",
        "AP HUMAN GEOGRAPHY",
        "AP US HISTORY",
        "ARABE",
        "ARABE LV2",
        "ARABE LV3",
        "Artiste en résidence",
        "ARTS PLASTIQUES",
        "ASSEMBLY",
        "CAFETERIA",
        "CDE",
        "CONNAISSANCE DU MONDE",
        "CDM TEAM MEETING",
        "CHECK IN ADVISORY",
        "CINEMA -AUDIO",
        "CINEMA-AUDIOVISUEL",
        "COLLABORATION",
        "COLLEGE COUNSELING CLASS",
        "College PREP MATH",
        "COMPUTER SCIENCE",
        "Concours d'éloquence",
        "CONFERENCE",
        "DEPARTMENT COORDINATORS",
        "DEJEUNER AU LYCÉE",
        "DGEM",
        "DIALOGUE",
        "DIGITAL LEARNING",
        "DPT MEETING",
        "DROIT",
        "ECONOMIE APPROFONDIE",
        "ENSEIGNEMENT MORAL ET CIVIQUE",
        "ENGINEERING & DESIGN",
        "ENS SCIENTIFIQUE",
        "ENSEIGNEMENT SCIENTIFIQUE",
        "ENSEIGNEMENT SCIENTIFIQUE (MATHS)",
        "Enseignement Scientifique",
        "EPS",
        "ESPAGNOL LV3",
        "ESPAGNOL",
        "ESPAGNOL Gr. Honors",
        "ESPAGNOL Honors",
        "ESPAGNOL Intermediate",
        "ESPAGNOL LV2",
        "ETUDE",
        "EVENEMENT EXCEPTIONNEL",
        "EXPRESSION ECRITE",
        "FACULTY CHOIR",
        "FRANCAIS",
        "FRANCAIS Soutien",
        "FRANCAIS-FLS",
        "FRANÇAIS - RENFORCEMENT",
        "FRANÇAIS Honors",
        "Français Renforcement",
        "Groupe Honors",
        "Groupe Intermédiaire",
        "Intermédiaire",
        "GEOGRAPHIE (ANGLAIS)",
        "GEO BFI",
        "GEO OIB",
        "GEOGRAPHIE BFI",
        "GREC",
        "GREC MODERNE",
        "HEBREW LV2",
        "HEBREW LV3",
        "HISTOIRE GEOGRAPHIE",
        "HISTOIRE GEOGRAPHIE (ANGLAIS)",
        "HISTOIRE GEOGRAPHIE (BFI)",
        "HISTOIRE-GEOGRAPHIE",
        "HISTOIRE-GÉOGRAPHIE",
        "HISTOIRE (ANGLAIS)",
        "HISTOIRE BFI",
        "HISTOIRE OIB",
        "HISTOIRE US",
        "HISTOIRE",
        "HISTOIRE DES ARTS",
        "SPE HUMANITES, LITTERATURE ET PHILOSOPHIE",
        "IDD",
        "INFO - PPP",
        "INFORMATIQUE",
        "Introduction to Economics",
        "IQUEST",
        "SPE ISN",
        "ITALIEN",
        "ITALIEN LV2",
        "Italien LV3",
        "JAPONAIS LV2",
        "JAPONAIS LV3",
        "LATIN",
        "LELE ALLEMAND",
        "LELE ANGLAIS",
        "LELE ESPAGNOL",
        "LELE ITALIEN",
        "LELE MANDARIN",
        "LETTRES",
        "Lunch 1eres",
        "LV2",
        "LV3",
        "LVA  ANGLAIS",
        "LVA ANGLAIS",
        "MANDARIN",
        "MANDARIN LV2",
        "MANDARIN Honors",
        "MANDARIN Intermediate",
        "MANDARIN LV3",
        "MATH COLLEGE PREP",
        "MATHEMATIQUES - ENRICHMENT",
        "MATHEMATIQUES - RENFORCEMENT",
        "Groupe 1",
        "Groupe 2",
        "Groupe 3",
        "Groupe 4",
        "Groupe Advanced",
        "Groupe Honors",
        "Groupe Intermediate",
        "MATHEMATIQUES",
        "MATHÉMATIQUES",
        "MATHÉMATIQUES HON.",
        "MATHS",
        "MATHS COMP",
        "MATHS COMP ACC.",
        "MATHS EXP",
        "MATHS EXP HON",
        "MATHS EXPERTES HON.",
        "MATHS Foundation",
        "MATHS Honors",
        "MATHS Intermediate",
        "MATHS Soutien",
        "Matière non désignée",
        "MODULE FITNESS",
        "MUSIQUE",
        "OFFICE HOUR",
        "OPTIONS",
        "PARCOURS",
        "ÉTUDE SURVEILLÉE",
        "PHILOSOPHIE",
        "Portugais LV2",
        "PORTUGAIS LV3",
        "PREP SAT",
        "PUBLIC SPEAKING / WELLNESS LAB",
        "PUBLIC SPEAKING",
        "QUEST",
        "QUEST MEETING",
        "REMEDIATION MATHS",
        "HEURE DE RENCONTRE",
        "RENFORCEMENT FRANCAIS-MATHS",
        "Réservation de salle",
        "RUSSE LV2",
        "RUSSE LV3",
        "Sc. PHYSIQUE",
        "SCIENCES SOCIALES-POLITIQUES",
        "SCIENCES EXPERIMENTALES (SCIENCES)",
        "Séance sur l'IA",
        "SERVICE COMMUNAUTAIRE",
        "SES",
        "SES - AP ECONOMICS",
        "Shakespeare competition",
        "SORTIE / FIELD TRIP",
        "Soutenance de Stage",
        "SPE ALLEMAND",
        "SPE ANGLAIS",
        "SPE AP BIOLOGY",
        "SPE AP ECONOMICS",
        "SPE AP ENGLISH",
        "Spé AP Macro Economics",
        "SPE AP MACROECON",
        "Spé AP Micro Economics",
        "SPE AP MICROECON",
        "SPE ESPAGNOL",
        "SPE HG - SPE HG, GEOPOLITIQUE",
        "SPE HG, GEOPOLITIQUE",
        "SPE HLP - SPE HUMANITES, LITTERATURE ET PHILOSOPHIE",
        "SPE HUMANITES, LITTERATURE ET PHILOSOPHIE",
        "SPE ITAL",
        "SPE L DROIT",
        "SPE LLCER",
        "SPE MA - SPE MATHS HON",
        "SPE MATHS",
        "SPE MATHS ACC",
        "SPE MATHS ACC.",
        "SPE MATHS HON",
        "SPE NS - SPE NSI",
        "SPE NSI",
        "SPE PH - SPE PHYSIQUE-CHIMIE",
        "SPE PHYSIQUE",
        "SPE SE - SPE SES",
        "SPE SES",
        "SPE SV - SPE SVT",
        "SPE SVT",
        "SPE TES-L",
        "Spécialités",
        "Spécialités de 1ère",
        "Spécialités de Tle",
        "STAFF LANGUAGE CLASS",
        "STAGE",
        "Stage de fin de Seconde",
        "START UP DAY",
        "SUPPORT",
        "SVT",
        "TEAM MEETING",
        "TECHNOLOGIE",
        "TEST",
        "THEATRE",
        "Townhall 1e/Tle",
        "TPE 1er SEMESTRE",
        "Vie scolaire",
        "WELLNESS LAB"
      ];
      const SUBJECT_MAP = new Map();
      const SUBJECT_PREFIXES = [];
      SUBJECT_CATALOG.forEach((s) => {
        const key = norm(s);
        if (!SUBJECT_MAP.has(key)) SUBJECT_MAP.set(key, s);
      });
      SUBJECT_CATALOG
        .map((s) => ({ raw: s, key: norm(s) }))
        .sort((a, b) => b.key.length - a.key.length)
        .forEach((entry) => SUBJECT_PREFIXES.push(entry.key));

      // Matched against the norm()ed name: "- groupe 1", " gr. 2", " grp a", " g3".
      const SUBJECT_GROUP_SUFFIX_RE = /(?:\s+|\s*[-–—/]\s*)(?:(?:groupe|grpe|grp|gr)\.?\s*[a-z0-9]{1,2}|g\d{1,2})$/;
      function normalizeSubjectName(raw) {
        const cleaned = String(raw || '').trim().replace(/[:\s]+$/, '');
        const n = norm(cleaned);
        if (SUBJECT_MAP.has(n)) return SUBJECT_MAP.get(n);
        const nNoParen = n.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
        if (SUBJECT_MAP.has(nNoParen)) return SUBJECT_MAP.get(nNoParen);
        // Only a class-group suffix ("- Groupe 1", "Gr 2", "G3") may be dropped. Any other
        // extra word names a different subject: shortening "MATHEMATIQUES EXPERTES" to
        // "MATHEMATIQUES" merged two same-day homeworks into one and lost the other.
        const nNoGroup = nNoParen.replace(SUBJECT_GROUP_SUFFIX_RE, '').trim();
        if (nNoGroup !== nNoParen && SUBJECT_MAP.has(nNoGroup)) return SUBJECT_MAP.get(nNoGroup);
        return cleaned;
      }

      async function finalize() {
        if (resolved) return;
        resolved = true;
        clearTimeout(stableTimer);
        clearTimeout(maxTimer);
        try { window.__PRONOTE_finalize = undefined; } catch { }
        try { console.info('[PRONOTE planner] Finalizing...'); } catch { }
        try { window.__PRONOTE_finalize = undefined; } catch { }

        // Parse items from the visible homework chunk.
        let chunk = findHomeworkSlice(visibleLinesFromDoc(document));
        if (chunk.length < 3) {
          for (const d of sameOriginIframeDocs()) {
            const sliced = findHomeworkSlice(visibleLinesFromDoc(d));
            if (sliced.length >= 3) { chunk = sliced; break; }
          }
        }
        let items = parseHomeworkFromChunk(chunk);

        // Sort homework items by due date (soonest first)
        if (items && items.length) {
          items.sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""));
        }

        // If nothing found (e.g., still on login), retry shortly if armed
        if (!items || items.length === 0) {
          try { console.info('[PRONOTE planner] No items found; will retry if armed'); } catch { }
          if (allowAutoCapture) {
            setTimeout(() => { try { runAutoCapture(); } catch { } }, 1500);
          }
          return;
        }

        // Consolidate multiple entries for the same subject on the same day
        function consolidateItems(list) {
          if (!Array.isArray(list) || !list.length) return [];
          const byKey = new Map();
          const normSubj = (s) => (s || "").replace(/:\s*$/, '').trim();
          const nkey = (s) => norm(normSubj(s));
          const contains = (big, small) => {
            const B = norm(big || "");
            const S = norm(small || "");
            return B && S && B.includes(S);
          };
          for (const it of list) {
            if (!it || !it.dueDate) continue;
            const key = `${nkey(it.subject)}|${it.dueDate}`;
            const existing = byKey.get(key);
            if (!existing) {
              byKey.set(key, { subject: normSubj(it.subject), dueDate: it.dueDate, type: it.type || "homework", notes: (it.notes || "").trim() });
            } else {
              // Merge type: if both homework and test exist, mark as 'both'
              const cur = existing.type || 'homework';
              const incoming = it.type || 'homework';
              if (cur !== incoming) {
                existing.type = 'both';
              } // else keep as is
              // Merge notes: avoid duplicates
              const a = existing.notes || ""; const b = (it.notes || "").trim();
              if (!a) existing.notes = b;
              else if (!b) { /* keep a */ }
              else if (contains(a, b)) { /* keep a */ }
              else if (contains(b, a)) { existing.notes = b; }
              else { existing.notes = `${a} ${b}`.trim(); }
            }
          }
          return Array.from(byKey.values());
        }

        // Fold action-only subjects into a known subject per date
        function unifyActionOnlySubjects(list) {
          if (!Array.isArray(list) || !list.length) return list;
          const byDate = new Map();
          for (const it of list) { if (!byDate.has(it.dueDate)) byDate.set(it.dueDate, []); byDate.get(it.dueDate).push(it); }
          const out = [];
          for (const [date, arr] of byDate) {
            const targets = arr.filter(x => isKnownSubjectName(x.subject));
            const actions = arr.filter(x => !isKnownSubjectName(x.subject) && isActionOnlySubjectName(x.subject));
            if (targets.length && actions.length) {
              let preferred = targets.find(t => /^ANGLAIS(\s|$)/i.test(String(t.subject || ''))) || targets[0];
              for (const a of actions) {
                const note = ((a.subject || '') + (a.notes ? (' • ' + a.notes) : '')).trim();
                preferred.notes = preferred.notes ? (preferred.notes + ' • ' + note) : note;
              }
              // keep targets and non-action others; drop actions
              const others = arr.filter(x => !actions.includes(x));
              out.push(...others);
            } else {
              out.push(...arr);
            }
          }
          return out;
        }

        // ICS feeds are imported by the service worker only (background.js refreshIcsIfEnabled).

        // Fold stray action-only subjects into a known subject per date
        items = unifyActionOnlySubjects(items || []);

        // Consolidate after folding
        items = consolidateItems(items || []);

        // Hard replace mode: overwrite storage with current page-only items
        if (window.__PRONOTE_REPLACE_MODE) {
          const bounded = (items || []).slice(-MAX_STORED_ITEMS);
          try { await new Promise(res => chrome.storage.local.set({ pronoteItems: bounded }, res)); } catch { }
          // If page has no items, treat as clear and stop here with a toast + status
          if (!items || items.length === 0) {
            try { chrome.runtime.sendMessage({ type: 'PRONOTE_CAPTURE_STATUS', changed: true }); } catch { }
            toast('Homework cleared');
            allowAutoCapture = false;
            window.__PRONOTE_REPLACE_MODE = false;
            return;
          }
        }

        // One stored item per subject + due date (shared/core.js mergeCapturedItems). A re-captured
        // item takes the new notes and type and keeps the student's own fields.
        const mergeAndProceed = (stored) => {
          const base = window.__PRONOTE_REPLACE_MODE ? [] : (stored || []);
          const { merged, added, updated } = mergeCapturedItems(base, items || []);
          const changed = !!window.__PRONOTE_REPLACE_MODE || updated > 0 || merged.length !== (stored || []).length;
          if (added > 0 || changed) {
            try { chrome.storage.local.set({ pronoteItems: merged.slice(-MAX_STORED_ITEMS) }); } catch { }
          }
          return { merged, added, changed };
        };

        let mergedItems = null; let addedCount = 0; let changedFlag = false;
        try {
          const res = await new Promise((resolve) => {
            try { chrome.storage.local.get({ pronoteItems: [] }, resolve); } catch { resolve({ pronoteItems: [] }); }
          });
          // Drop any previously stored action-only pseudo-subjects (e.g., AND ANNOTATE, READ)
          const storedClean = (res && res.pronoteItems || []).filter(it => !isActionOnlySubjectName(it && it.subject));
          const out = mergeAndProceed(storedClean);
          mergedItems = out && out.merged || [];
          addedCount = out && out.added || 0;
          changedFlag = out && out.changed || false;
        } catch { mergedItems = items; addedCount = (items || []).length; }

        if (!mergedItems || mergedItems.length === 0 || (addedCount === 0 && !changedFlag && !window.__PRONOTE_REPLACE_MODE)) {
          try { chrome.runtime.sendMessage({ type: 'PRONOTE_CAPTURE_STATUS', changed: false }); } catch { }
          toast('No new homework');
          return; // nothing new
        }
        if (window.__PRONOTE_REPLACE_MODE) toast('Homework replaced');
        else if (addedCount > 0) toast(`Added ${addedCount} new homework`);
        const homeworkJson = JSON.stringify({ source: location.href, collectedAt: new Date().toISOString(), items: mergedItems }, null, 2);
        try {
          chrome.runtime.sendMessage({
            type: "PRONOTE_SNAPSHOT_READY",
            homeworkJson
          }, () => { });
        } catch { }
        allowAutoCapture = false;
        window.__PRONOTE_REPLACE_MODE = false;
      }
      try { window.__PRONOTE_finalize = finalize; } catch { }
    }
})();
