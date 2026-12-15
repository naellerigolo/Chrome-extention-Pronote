(() => {
  const PLAN_OVERRIDES_KEY = 'planOverrides';
  const defaultLinks = {
    pronote: 'https://4040004j.index-education.net/pronote/eleve.html',
    scheduling: chrome.runtime.getURL('options.html'),
    google: 'https://calendar.google.com'
  };
  const statusEl = document.getElementById('popup-status');
  const scheduleLinkEl = document.getElementById('popup-schedule-link');
  const pronoteLinkEl = document.getElementById('popup-pronote-link');
  const googleLinkEl = document.getElementById('popup-gcal-link');
  const scheduleIconEl = document.getElementById('schedule-icon');
  const pronoteIconEl = document.getElementById('pronote-icon');
  const googleIconEl = document.getElementById('google-icon');
  const reminderUseWeekday = document.getElementById('reminder-use-weekday');
  const reminderDateInput = document.getElementById('reminder-datetime');
  const reminderWeekdaySelect = document.getElementById('reminder-weekday');
  const reminderTitle = document.getElementById('reminder-title');
  const reminderNote = document.getElementById('reminder-note');
  const reminderTagInput = document.getElementById('reminder-tag');
  const reminderSave = document.getElementById('reminder-save');
  const reminderList = document.getElementById('reminder-list');
  const resetRescanBtn = document.getElementById('reset-and-rescan');
  let popupLinks = { ...defaultLinks };
  const setStatus = (t, isError) => {
    if (!statusEl) return;
    statusEl.textContent = t || '';
    statusEl.style.color = isError ? '#f87171' : '#9ca3af';
  };

  const TRANSLATIONS = {
    en: {
      login: 'Sign in',
      sync: 'Sync study sessions',
      reset: 'Delete homework & re-scan',
      schedule: 'Open Schedule',
      openPronote: 'Open Pronote',
      openGcal: 'Open GCal',
      appTitle: 'PRONOTE Planner',
      appSubtitle: 'Capture homework \u2192 build sessions \u2192 sync in 1 click.',
      statusActive: 'Active',
      remindersTitle: 'Reminders',
      remindersHint: 'Create a reminder \u2014 it shows below and notifies you the day before it\u2019s due.',
      phReminderTitle: 'Reminder title',
      phReminderNote: 'What do you need to do?',
      phReminderTag: 'Tag (e.g., Math Team, Chores)',
      useWeekday: 'Use weekday (e.g., next Monday)',
      selectWeekday: 'Select weekday',
      nextMonday: 'Next Monday',
      nextTuesday: 'Next Tuesday',
      nextWednesday: 'Next Wednesday',
      nextThursday: 'Next Thursday',
      nextFriday: 'Next Friday',
      nextSaturday: 'Next Saturday',
      nextSunday: 'Next Sunday',
      saveReminder: 'Save reminder',
      gcalTitle: 'Google Calendar sync',
      usesWindows: 'Uses your defined study windows',
      windowsHint: 'Set your allowed study windows in the scheduling page so sessions never land at random times.',
      reminderSaved: 'Reminder saved.',
      reminderDeleted: 'Reminder deleted.',
      resetConfirm: 'Delete all stored homework/tests and re-run the scanner?',
      rescanSent: 'Sent re-scan\u2026',
      phReminderDate: 'DD/MM',
      reminderBadDate: 'Enter a date that exists, as DD/MM (e.g. 28/02).',
      noReminders: 'No reminders yet.',
      noDate: 'No date',
      reminderFallback: 'Reminder',
      deleteReminder: 'Delete reminder',
      apiUnavailable: 'Extension APIs not available',
      signingIn: 'Signing in...',
      loginFailed: 'Login failed',
      loginFailedDetail: 'Login failed: {detail}',
      signedIn: 'Signed in successfully',
      notPopup: 'Not running as an extension popup.',
      syncing: 'Syncing\u2026',
      syncStartFailed: 'Sync failed to start.',
      syncFailedDetail: 'Sync failed: {detail}',
      syncNoItems: 'No stored homework to sync',
      syncNoPlan: 'No sessions to sync (no upcoming items)',
      syncDone: 'Synced to PRONOTE Planner calendar: +{up}, removed {del}',
      syncNoneAddedDetail: 'No events added. {detail}',
      syncNoneAdded: 'No events added',
      syncFailed: 'Sync failed.',
      unknownError: 'unknown error',
      apiError: 'API error',
      openViaIcon: 'Open via the extension icon in Chrome.',
      gcalCalendarNote: 'Google sync uses the PRONOTE Planner calendar.'
    },
    fr: {
      login: 'Se connecter',
      sync: 'Synchroniser les s\u00e9ances',
      reset: 'Supprimer les devoirs & rescanner',
      schedule: 'Ouvrir le planning',
      openPronote: 'Ouvrir Pronote',
      openGcal: 'Ouvrir Google Agenda',
      appTitle: 'PRONOTE Planner',
      appSubtitle: 'Capturez les devoirs \u2192 cr\u00e9ez les s\u00e9ances \u2192 synchronisez en 1 clic.',
      statusActive: 'Actif',
      remindersTitle: 'Rappels',
      remindersHint: 'Cr\u00e9ez un rappel \u2014 il appara\u00eet ci-dessous et vous pr\u00e9vient la veille de l\u2019\u00e9ch\u00e9ance.',
      phReminderTitle: 'Titre du rappel',
      phReminderNote: 'Que devez-vous faire ?',
      phReminderTag: '\u00c9tiquette (ex. Club maths, T\u00e2ches)',
      useWeekday: 'Utiliser un jour de la semaine (ex. lundi prochain)',
      selectWeekday: 'Choisir un jour',
      nextMonday: 'Lundi prochain',
      nextTuesday: 'Mardi prochain',
      nextWednesday: 'Mercredi prochain',
      nextThursday: 'Jeudi prochain',
      nextFriday: 'Vendredi prochain',
      nextSaturday: 'Samedi prochain',
      nextSunday: 'Dimanche prochain',
      saveReminder: 'Enregistrer le rappel',
      gcalTitle: 'Synchronisation Google Agenda',
      usesWindows: 'Utilise vos cr\u00e9neaux d\u2019\u00e9tude d\u00e9finis',
      windowsHint: 'D\u00e9finissez vos cr\u00e9neaux d\u2019\u00e9tude autoris\u00e9s dans la page de planification pour que les s\u00e9ances ne tombent pas au hasard.',
      reminderSaved: 'Rappel enregistr\u00e9.',
      reminderDeleted: 'Rappel supprim\u00e9.',
      resetConfirm: 'Supprimer tous les devoirs/\u00e9valuations stock\u00e9s et relancer le scan ?',
      rescanSent: 'Scan relanc\u00e9\u2026',
      phReminderDate: 'JJ/MM',
      reminderBadDate: 'Saisissez une date qui existe, au format JJ/MM (ex. 28/02).',
      noReminders: 'Aucun rappel pour le moment.',
      noDate: 'Sans date',
      reminderFallback: 'Rappel',
      deleteReminder: 'Supprimer le rappel',
      apiUnavailable: 'API de l\u2019extension indisponibles',
      signingIn: 'Connexion\u2026',
      loginFailed: '\u00c9chec de la connexion',
      loginFailedDetail: '\u00c9chec de la connexion : {detail}',
      signedIn: 'Connexion r\u00e9ussie',
      notPopup: 'Cette fen\u00eatre ne tourne pas comme popup de l\u2019extension.',
      syncing: 'Synchronisation\u2026',
      syncStartFailed: 'La synchronisation n\u2019a pas pu d\u00e9marrer.',
      syncFailedDetail: '\u00c9chec de la synchronisation : {detail}',
      syncNoItems: 'Aucun devoir enregistr\u00e9 \u00e0 synchroniser',
      syncNoPlan: 'Aucune s\u00e9ance \u00e0 synchroniser (rien \u00e0 venir)',
      syncDone: 'Agenda PRONOTE Planner synchronis\u00e9 : +{up}, {del} supprim\u00e9(s)',
      syncNoneAddedDetail: 'Aucun \u00e9v\u00e9nement ajout\u00e9. {detail}',
      syncNoneAdded: 'Aucun \u00e9v\u00e9nement ajout\u00e9',
      syncFailed: '\u00c9chec de la synchronisation.',
      unknownError: 'erreur inconnue',
      apiError: 'erreur de l\u2019API',
      openViaIcon: 'Ouvrez ce panneau avec l\u2019ic\u00f4ne de l\u2019extension dans Chrome.',
      gcalCalendarNote: 'La synchro Google utilise l\u2019agenda PRONOTE Planner.'
    }
  };
  let currentLang = 'en';

  function tr(key) {
    const pack = TRANSLATIONS[currentLang] || TRANSLATIONS.en;
    return pack[key] || TRANSLATIONS.en[key] || key;
  }

  // tr() with {name} placeholders filled in from vars.
  function trf(key, vars) {
    return tr(key).replace(/\{(\w+)\}/g, (all, name) => (vars && name in vars ? String(vars[name]) : all));
  }

  function applyTranslations() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = tr(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = tr(el.getAttribute('data-i18n-placeholder'));
    });
    if (resetRescanBtn) resetRescanBtn.textContent = '↻ ' + tr('reset');
    // Remove any trailing text nodes for link buttons; icons only.
    if (scheduleLinkEl && scheduleLinkEl.lastChild) scheduleLinkEl.lastChild.textContent = '';
    if (pronoteLinkEl && pronoteLinkEl.lastChild) pronoteLinkEl.lastChild.textContent = '';
    if (googleLinkEl && googleLinkEl.lastChild) googleLinkEl.lastChild.textContent = '';
  }

  function hasChromeApis() {
    try {
      return !!(chrome && chrome.runtime && chrome.tabs && chrome.storage);
    } catch {
      return false;
    }
  }

  function applyPopupLinks(links) {
    popupLinks = { ...defaultLinks, ...(links || {}) };
    if (scheduleLinkEl) {
      scheduleLinkEl.href = popupLinks.scheduling;
      scheduleLinkEl.title = '';
    }
    if (pronoteLinkEl) {
      pronoteLinkEl.href = popupLinks.pronote;
      pronoteLinkEl.title = '';
    }
    if (googleLinkEl) {
      googleLinkEl.href = popupLinks.google;
      googleLinkEl.title = '';
    }
  }

  chrome.storage.sync.get({ popupLinks: defaultLinks, language: 'en' }, (res) => {
    currentLang = res.language || 'en';
    applyTranslations();
    applyPopupLinks(res.popupLinks);
    // The list and the opening note may have been drawn before the language was
    // known; draw them again (the note only if no other message replaced it).
    loadReminderList();
    if (statusEl && statusEl.textContent === TRANSLATIONS.en.gcalCalendarNote) setStatus(tr('gcalCalendarNote'));
  });

  if (scheduleIconEl) scheduleIconEl.src = chrome.runtime.getURL('Icon/Schedule.png');
  if (pronoteIconEl) pronoteIconEl.src = chrome.runtime.getURL('Icon/Pronote icon.png');
  if (googleIconEl) googleIconEl.src = chrome.runtime.getURL('Icon/Google_Calender.png');

  function refreshReminderMode() {
    if (!reminderUseWeekday || !reminderDateInput || !reminderWeekdaySelect) return;
    const useWeekday = reminderUseWeekday.checked;
    reminderDateInput.classList.toggle('hidden', useWeekday);
    reminderWeekdaySelect.classList.toggle('hidden', !useWeekday);
    if (useWeekday) {
      reminderDateInput.value = '';
    } else {
      reminderWeekdaySelect.value = '';
    }
  }

  if (reminderUseWeekday) {
    reminderUseWeekday.addEventListener('change', refreshReminderMode);
    refreshReminderMode();
  }

  function parseReminderDate(reminder) {
    if (!reminder || reminder.weekday) return null;
    const text = String(reminder.dateText || '').trim();
    if (!text) return null;
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (iso) {
      return new Date(parseInt(iso[1], 10), parseInt(iso[2], 10) - 1, parseInt(iso[3], 10));
    }
    const ddmm = /^(\d{1,2})[\/](\d{1,2})$/.exec(text);
    if (!ddmm) return null;
    const dueYear = parseInt(reminder.dueYear, 10);
    const year = Number.isFinite(dueYear) && dueYear >= 2000 ? dueYear : (new Date()).getFullYear();
    // shared/core.js: a day that doesn't exist that year (31/02) gives no date,
    // where new Date() would quietly move it into the next month.
    const dueISO = dayMonthToISO(ddmm[1], ddmm[2], year);
    if (!dueISO) return null;
    const [y, m, d] = dueISO.split('-').map((n) => parseInt(n, 10));
    return new Date(y, m - 1, d);
  }

  function reminderExpired(reminder) {
    const d = parseReminderDate(reminder);
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    d.setHours(0, 0, 0, 0);
    return d < today;
  }

  function nextWeekdayDate(weekday) {
    const map = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
    const target = map[String(weekday || '').toLowerCase()];
    if (target == null) return null;
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    let diff = target - d.getDay();
    if (diff <= 0) diff += 7;
    d.setDate(d.getDate() + diff);
    return d;
  }

  function reminderSortDate(reminder) {
    if (reminder && reminder.weekday) return nextWeekdayDate(reminder.weekday);
    return parseReminderDate(reminder);
  }

  function formatReminderDue(reminder) {
    if (reminder && reminder.weekday) {
      const label = String(reminder.weekday || '').trim();
      if (!label) return tr('noDate');
      const day = `${label.charAt(0).toUpperCase()}${label.slice(1).toLowerCase()}`;
      return TRANSLATIONS.en[`next${day}`] ? tr(`next${day}`) : `Next ${day}`;
    }
    const d = parseReminderDate(reminder);
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return tr('noDate');
    return d.toLocaleDateString(currentLang === 'fr' ? 'fr-FR' : undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function renderReminderList(reminders) {
    if (!reminderList) return;
    const arr = (Array.isArray(reminders) ? reminders : [])
      .filter((it) => !reminderExpired(it))
      .slice()
      .sort((a, b) => {
        const da = reminderSortDate(a);
        const db = reminderSortDate(b);
        const ta = da instanceof Date && !Number.isNaN(da.getTime()) ? da.getTime() : Number.MAX_SAFE_INTEGER;
        const tb = db instanceof Date && !Number.isNaN(db.getTime()) ? db.getTime() : Number.MAX_SAFE_INTEGER;
        return ta - tb || String(a?.title || a?.note || '').localeCompare(String(b?.title || b?.note || ''));
      });
    reminderList.innerHTML = '';
    if (!arr.length) {
      const empty = document.createElement('div');
      empty.className = 'reminder-empty';
      empty.textContent = tr('noReminders');
      reminderList.appendChild(empty);
      return;
    }
    arr.forEach((reminder) => {
      const item = document.createElement('div');
      item.className = 'reminder-item';

      const main = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'reminder-item-title';
      title.textContent = reminder.title || reminder.note || tr('reminderFallback');
      const meta = document.createElement('div');
      meta.className = 'reminder-item-meta';
      meta.textContent = [formatReminderDue(reminder), reminder.tag || ''].filter(Boolean).join(' • ');
      main.append(title, meta);
      if (reminder.note && reminder.note !== reminder.title) {
        const note = document.createElement('div');
        note.className = 'reminder-item-note';
        note.textContent = reminder.note;
        main.appendChild(note);
      }

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'reminder-delete';
      del.setAttribute('aria-label', tr('deleteReminder'));
      del.textContent = '×';
      del.addEventListener('click', () => deleteReminder(reminder.id));

      item.append(main, del);
      reminderList.appendChild(item);
    });
  }

  function loadReminderList() {
    if (!hasChromeApis()) return;
    chrome.storage.local.get({ reminders: [] }, (res) => {
      const src = Array.isArray(res.reminders) ? res.reminders : [];
      const kept = src.filter((it) => !reminderExpired(it));
      if (kept.length !== src.length) {
        chrome.storage.local.set({ reminders: kept }, () => renderReminderList(kept));
        return;
      }
      renderReminderList(kept);
    });
  }

  function deleteReminder(id) {
    if (!hasChromeApis()) return;
    chrome.storage.local.get({ reminders: [] }, (res) => {
      const src = Array.isArray(res.reminders) ? res.reminders : [];
      const next = src.filter((it) => it && it.id !== id);
      chrome.storage.local.set({ reminders: next }, () => {
        renderReminderList(next);
        setStatus(tr('reminderDeleted'));
      });
    });
  }

  function normalizeDueYear(dateText) {
    const ddmm = /^(\d{1,2})[\/](\d{1,2})$/.exec(String(dateText || '').trim());
    if (!ddmm) return null;
    // The next time this day comes round (shared/core.js): 29/02 waits for a leap
    // year, and a day that never exists, such as 31/04, gives null.
    const dueISO = dayMonthToISO(ddmm[1], ddmm[2], null);
    return dueISO ? parseInt(dueISO.slice(0, 4), 10) : null;
  }

  function saveReminder() {
    if (!hasChromeApis()) return;
    const title = (reminderTitle?.value || '').trim();
    const note = (reminderNote?.value || '').trim();
    const tag = (reminderTagInput?.value || '').trim();
    const useWeekday = !!reminderUseWeekday?.checked;
    const weekday = useWeekday ? (reminderWeekdaySelect?.value || '') : '';
    const dateText = useWeekday ? '' : (reminderDateInput?.value || '').trim();
    if (!title && !note) return;
    const r = {
      id: Date.now(),
      title,
      note,
      weekday: weekday || null,
      dateText: dateText || ''
    };
    const dueYear = normalizeDueYear(dateText);
    if (dateText && !dueYear) {
      // Saved as it was, a date like 31/02 would never trigger the reminder.
      setStatus(tr('reminderBadDate'), true);
      return;
    }
    if (dueYear) r.dueYear = dueYear;
    if (tag) r.tag = tag;
    chrome.storage.local.get({ reminders: [] }, (res) => {
      const arr = (Array.isArray(res.reminders) ? res.reminders : []).filter((it) => !reminderExpired(it));
      arr.push(r);
      chrome.storage.local.set({ reminders: arr }, () => {
        if (reminderTitle) reminderTitle.value = '';
        if (reminderNote) reminderNote.value = '';
        if (reminderTagInput) reminderTagInput.value = '';
        if (reminderDateInput) reminderDateInput.value = '';
        if (reminderWeekdaySelect) reminderWeekdaySelect.value = '';
        renderReminderList(arr);
        setStatus(tr('reminderSaved'));
      });
    });
  }

  if (reminderSave) {
    reminderSave.addEventListener('click', saveReminder);
  }

  loadReminderList();

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.reminders) loadReminderList();
    });
  } catch { }

  resetRescanBtn?.addEventListener('click', () => {
    if (!hasChromeApis()) return;
    if (!confirm(tr('resetConfirm'))) return;
    chrome.storage.local.set({ pronoteItems: [], [PLAN_OVERRIDES_KEY]: {} }, () => {
      setStatus(tr('rescanSent'));
      try {
        const targetUrl = popupLinks.pronote || defaultLinks.pronote;
        const sendCapture = (tabId) => {
          if (!tabId) return;
          chrome.tabs.sendMessage(tabId, { type: 'PRONOTE_SET_REPLACE_MODE' }, () => { void chrome.runtime.lastError; });
          chrome.tabs.sendMessage(tabId, { type: 'PRONOTE_FORCE_CAPTURE' }, () => { void chrome.runtime.lastError; });
        };
        const sendWhenReady = (tabId) => {
          if (!tabId) return;
          chrome.tabs.get(tabId, (t) => {
            if (chrome.runtime.lastError) return;
            if (t && t.status === 'complete') {
              sendCapture(tabId);
              return;
            }
            const listener = (updatedId, info) => {
              if (updatedId !== tabId || info.status !== 'complete') return;
              chrome.tabs.onUpdated.removeListener(listener);
              sendCapture(tabId);
            };
            chrome.tabs.onUpdated.addListener(listener);
          });
        };
        chrome.tabs.query({ url: ['*://*.index-education.net/pronote/*'] }, (tabs) => {
          const pronoteTabs = (tabs || []).filter(t => !!t.id);
          if (pronoteTabs.length) {
            pronoteTabs.forEach(tab => sendWhenReady(tab.id));
            return;
          }
          chrome.tabs.create({ url: targetUrl, active: true }, (tab) => {
            if (!tab || !tab.id) return;
            sendWhenReady(tab.id);
          });
        });
      } catch (e) { console.warn('[popup:reset-rescan]', e); }
    });
  });

  // Google Calendar login
  document.getElementById('gcal-login')?.addEventListener('click', () => {
    try {
      if (!hasChromeApis()) {
        setStatus(tr('apiUnavailable'), true);
        return;
      }

      setStatus(tr('signingIn'));
      chrome.runtime.sendMessage({ type: 'GCAL_LOGIN' }, (res) => {
        if (chrome.runtime.lastError) {
          console.error('Login error:', chrome.runtime.lastError);
          setStatus(tr('loginFailed'), true);
          return;
        }
        if (res && res.ok) {
          setStatus(tr('signedIn'));
        } else {
          const detail = res && res.error ? res.error : tr('unknownError');
          console.error('Login failed:', detail, res && res.extensionId ? `extension id: ${res.extensionId}` : '');
          setStatus(trf('loginFailedDetail', { detail }), true);
        }
      });
    } catch (e) {
      console.error('Login failed:', e);
      setStatus(tr('loginFailed'), true);
    }
  });

  // Google Calendar sync
  document.getElementById('gcal-sync')?.addEventListener('click', () => {
    try {
      if (!hasChromeApis()) {
        setStatus(tr('notPopup'), true);
        return;
      }
      setStatus(tr('syncing'));
      chrome.runtime.sendMessage({ type: 'GCAL_SYNC_NOW' }, (res) => {
        if (chrome.runtime.lastError) { setStatus(tr('syncStartFailed'), true); return; }
        if (!res || !res.ok) { setStatus(trf('syncFailedDetail', { detail: res?.error || tr('unknownError') }), true); return; }
        if (res.reason === 'no_items') { setStatus(tr('syncNoItems'), true); return; }
        if (res.reason === 'no_plan') { setStatus(tr('syncNoPlan'), true); return; }
        const up = res.upserted || 0;
        const del = res.deleted || 0;
        if (up > 0 || del > 0) { setStatus(trf('syncDone', { up, del })); return; }
        if (res.errors && res.errors.length) { const e = res.errors[0]; setStatus(trf('syncNoneAddedDetail', { detail: e.error || tr('apiError') }), true); return; }
        setStatus(tr('syncNoneAdded'), true);
      });
    } catch (e) { setStatus(tr('syncFailed'), true); }
  });

  // Initial check
  // Redrawn in the user's language once it has loaded (see the storage read above).
  if (!hasChromeApis()) setStatus(tr('openViaIcon'), true);
  else setStatus(tr('gcalCalendarNote'));
})();
