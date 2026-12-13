'use strict';
// In-memory stand-in for the parts of the Google Calendar v3 REST API that
// background.js calls. No network. Each request waits `latencyMs` on a real
// timer so two concurrent syncs genuinely interleave.
// Simplifications: a missing event answers 404
// (the real API may answer 410 for an already-deleted event); list pagination
// uses an integer offset as pageToken.

function createFakeGcal({ latencyMs = 2, pageSize = 2500 } = {}) {
  const calendars = new Map();
  let calSeq = 0;
  let evSeq = 0;
  const log = [];
  const faults = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const respond = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body || {}))
  });
  const err = (status, message) => respond(status, { error: { code: status, message } });

  async function fetch(url, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    const u = new URL(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    await sleep(latencyMs);
    const entry = { method, path: decodeURIComponent(u.pathname), query: Object.fromEntries(u.searchParams) };
    log.push(entry);
    for (let i = 0; i < faults.length; i++) {
      const f = faults[i];
      if (f.match(entry, body)) {
        if (f.times !== Infinity && --f.times <= 0) faults.splice(i, 1);
        entry.fault = f.status;
        return err(f.status, f.message || 'injected fault');
      }
    }
    const m = /^\/calendar\/v3\/calendars(?:\/([^/]+))?(?:\/events(?:\/([^/]+))?)?$/.exec(u.pathname);
    if (!m) return err(400, 'unknown route');
    const calId = m[1] ? decodeURIComponent(m[1]) : null;
    const isEvents = u.pathname.includes('/events');
    const evId = m[2] ? decodeURIComponent(m[2]) : null;

    if (!calId && method === 'POST') {
      const id = `cal-${++calSeq}@group.calendar.google.com`;
      calendars.set(id, { id, summary: body.summary, description: body.description, timeZone: body.timeZone, events: new Map() });
      return respond(200, { id, summary: body.summary, description: body.description });
    }
    const cal = calId ? calendars.get(calId) : null;
    if (!cal) return err(404, 'Not Found');
    if (!isEvents && method === 'GET') return respond(200, { id: cal.id, summary: cal.summary, description: cal.description });

    if (isEvents && !evId && method === 'GET') {
      const tMin = Date.parse(u.searchParams.get('timeMin'));
      const tMax = Date.parse(u.searchParams.get('timeMax'));
      const all = [...cal.events.values()]
        .filter((e) => Date.parse(e.end.dateTime) > tMin && Date.parse(e.start.dateTime) < tMax)
        .sort((a, b) => Date.parse(a.start.dateTime) - Date.parse(b.start.dateTime));
      const offset = parseInt(u.searchParams.get('pageToken') || '0', 10);
      const size = Math.min(pageSize, parseInt(u.searchParams.get('maxResults') || '250', 10));
      const page = all.slice(offset, offset + size);
      const out = { items: page.map((e) => JSON.parse(JSON.stringify(e))) };
      if (offset + size < all.length) out.nextPageToken = String(offset + size);
      return respond(200, out);
    }
    if (isEvents && !evId && method === 'POST') {
      const id = `evt${++evSeq}`;
      const ev = { id, ...JSON.parse(JSON.stringify(body)) };
      cal.events.set(id, ev);
      return respond(200, ev);
    }
    if (isEvents && evId && method === 'PATCH') {
      const ev = cal.events.get(evId);
      if (!ev) return err(404, 'Not Found');
      Object.assign(ev, JSON.parse(JSON.stringify(body)));
      return respond(200, ev);
    }
    if (isEvents && evId && method === 'DELETE') {
      if (!cal.events.has(evId)) return err(404, 'Not Found');
      cal.events.delete(evId);
      return respond(204, '');
    }
    return err(400, 'unsupported');
  }

  const api = {
    fetch,
    log,
    calendars,
    // Inject a failure: match(entry, body) -> bool; fires `times` times.
    fault(match, status, { times = 1, message } = {}) { faults.push({ match, status, times, message }); },
    events(calId) { const c = calendars.get(calId); return c ? [...c.events.values()].map((e) => JSON.parse(JSON.stringify(e))) : []; },
    allEvents() { return [...calendars.values()].flatMap((c) => [...c.events.values()].map((e) => ({ cal: c.id, ...e }))); },
    countByKey(calId) {
      const counts = {};
      for (const e of api.events(calId)) {
        const k = e.extendedProperties?.private?.pronoteKey || '(none)';
        counts[k] = (counts[k] || 0) + 1;
      }
      return counts;
    },
    resetLog() { log.length = 0; }
  };
  return api;
}

module.exports = { createFakeGcal };
