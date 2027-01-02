// Merges a run's candidates into data/events.json: one event per (date, village, similar title),
// all sources kept on it. Drops past events and anything under the confidence threshold.
//
//   node collector/merge.mjs [runDir]
import fs from 'node:fs/promises';
import path from 'node:path';
import { RAW_DIR, EVENTS, SOURCES, PUBLISH_THRESHOLD, REPO } from './config.mjs';
import { groupCinema, mergeProgramme } from './group-cinema.mjs';

const runDir = process.argv[2] ?? path.join(RAW_DIR, (await fs.readdir(RAW_DIR)).sort().at(-1));
const found = JSON.parse(await fs.readFile(path.join(runDir, 'extracted.json'), 'utf8'));
const events = JSON.parse(await fs.readFile(EVENTS, 'utf8'));
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2 && !['del', 'della', 'dei', 'con', 'per', 'festa', 'evento'].includes(w)));
const FILM = ['proiezione', 'film', 'cinema'];
const similar = (a, b) => {
  if (norm(a) === norm(b)) return true;
  const A = words(a), B = words(b);
  if ([A, B].every((s) => FILM.some((w) => s.has(w)))) for (const w of FILM) { A.delete(w); B.delete(w); } // two films: only their names count
  const inter = [...A].filter((w) => B.has(w)).length;
  return inter / Math.max(1, Math.min(A.size, B.size)) >= 0.5;
};
// place -> comune, using data/places.json; an event in the comune's main town gets no place. Unknown places fall back to the source's village and are reported.
const PLACES = JSON.parse(await fs.readFile(path.join(REPO, 'data', 'places.json'), 'utf8'));
const key = (s) => norm(s).replace(/ (gr|si)$/, '').replace(/ /g, ''); // "Santa Fiora (GR)", "Casteldelpiano"
const placeIndex = new Map();
for (const [comune, fr] of Object.entries(PLACES)) { if (comune.startsWith('_')) continue; placeIndex.set(key(comune), { village: comune, place: undefined }); for (const f of fr) placeIndex.set(key(f), { village: comune, place: f }); }
const unknownPlaces = new Set();
const locate = (c) => { const hit = placeIndex.get(key(c.place ?? '')); if (hit) return hit; if (c.place) unknownPlaces.add(`${c.place} (source ${c.source_id})`); const village = c.village_hint ?? c.place ?? '?'; return { village, place: c.place === village ? undefined : c.place }; };
// Events the owner removed by hand stay removed: data/excluded.json [{ date, village, title, reason }].
const EXCLUDED = JSON.parse(await fs.readFile(path.join(REPO, 'data', 'excluded.json'), 'utf8').catch(() => '[]'));
const isExcluded = (date, village, title) => EXCLUDED.some((x) => x.date === date.slice(0, 10) && norm(x.village) === norm(village) && similar(x.title, title));
// Date sanity: a real calendar day, end not before start, not absurdly far ahead.
const realDay = (d) => /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(d) && !isNaN(Date.parse(`${d.slice(0, 10)}T12:00:00Z`)) && new Date(`${d.slice(0, 10)}T12:00:00Z`).toISOString().slice(0, 10) === d.slice(0, 10);
const plusDays = (n) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function dateProblem(c) {
  if (!realDay(c.start) || (c.end && !realDay(c.end))) return 'bad date';
  if (c.end && c.end.slice(0, 10) < c.start.slice(0, 10)) return 'end before start';
  if (c.start.slice(0, 10) > plusDays(400)) return 'too far ahead';
  if (c.date_evidence === 'unclear') return 'date guessed';
  // "domani"/"sabato" without the post's date: the day may be off, hold it back.
  if (c.date_evidence === 'relative' && !c.post_date) return 'relative date without post date';
  // "already running" with the start set to the day we looked: the real start is unknown.
  if (c.date_evidence === 'ongoing' && !c.end && c.start.slice(0, 10) === c.seen_at) return 'ongoing without dates';
  return null;
}
const held = [];
const slug = (s) => norm(s).replace(/ /g, '-').slice(0, 50);
const sameEvent = (e, c) => e.start.slice(0, 10) === c.start.slice(0, 10) && norm(e.village) === norm(c.village) && similar(e.title.it, c.title_it);

const prog = (items) => items.filter((i) => realDay(i.start) && i.title_it).map((i) => ({ start: i.start, ...(i.end && realDay(i.end) ? { end: i.end } : {}), title: { it: i.title_it, ...(i.title_en ? { en: i.title_en } : {}) }, ...(i.venue ? { venue: i.venue } : {}) })).sort((a, b) => a.start.localeCompare(b.start));
let added = 0, updated = 0;
for (const c0 of found) {
  const c = { ...c0, ...locate(c0) };
  // Only places in data/places.json: a town outside Amiata (Grosseto, Livorno…) or an unknown place is held back, not published.
  if ((c0.place && !placeIndex.get(key(c0.place))) || !placeIndex.get(key(c.village))) { held.push({ title: c.title_it, start: c.start, village: c.village, place: c0.place, source: c.source_url, problem: 'place outside Amiata or unknown' }); continue; }
  // Too unsure to publish: dropped, but a plausible one is listed for the owner (Telegram digest).
  if (c.confidence < PUBLISH_THRESHOLD) { if (c.confidence >= 0.4 && (c.end ?? c.start ?? '').slice(0, 10) >= today) held.push({ title: c.title_it, start: c.start, village: c.village, place: c0.place, source: c.source_url, problem: `low confidence ${c.confidence}` }); continue; }
  const problem = dateProblem(c);
  if (problem) { held.push({ title: c.title_it, start: c.start, village: c.village, source: c.source_url, problem }); continue; }
  if (isExcluded(c.start, c.village, c.title_it)) continue;
  if ((c.end ?? c.start).slice(0, 10) < today) continue;
  // A day of a programme read as one event, when its parts already have events of their own: those stay.
  const parts = c.part_of ? (c.programme ?? []).map((r) => events.find((x) => sameEvent(x, { ...c, start: r.start, title_it: r.title_it }))).filter(Boolean) : [];
  if (new Set(parts).size > 1) { if (c.cancelled) for (const p of parts) p.status = 'cancelled'; continue; }
  const src = { source_id: c.source_id, url: c.source_url, seen_at: c.seen_at };
  const e = events.find((x) => sameEvent(x, c));
  if (e) {
    // The address of a post on a Facebook page (pfbid…) changes: one such link per source is enough.
    if (!e.sources.some((s) => s.url === src.url || (s.source_id === src.source_id && s.url.includes('pfbid') && src.url.includes('pfbid')))) e.sources.push(src);
    if (c.cancelled) e.status = 'cancelled';
    if (c.start.length > e.start.length) e.start = c.start; // keep the version that has a time
    e.categories = [...new Set([...(e.categories ?? []), ...(c.categories ?? [])])].slice(0, 3);
    if (c.programme?.length) e.programme = mergeProgramme(e.programme, prog(c.programme));
    if (c.part_of && !e.part_of) e.part_of = c.part_of;
    if (c.end && !e.end) e.end = c.end;
    e.confidence = Math.max(e.confidence, c.confidence);
    e.updated_at = today;
    updated++;
  } else {
    events.push({
      id: `${c.start.slice(0, 10)}-${slug(c.village)}-${slug(c.title_it)}`,
      title: { it: c.title_it, en: c.title_en },
      summary: { it: c.summary_it, en: c.summary_en },
      start: c.start, ...(c.end ? { end: c.end } : {}),
      village: c.village, ...(c.place ? { place: c.place } : {}), ...(c.venue ? { venue: c.venue } : {}),
      categories: c.categories?.length ? c.categories : ['altro'], ...(c.price ? { price: c.price } : {}),
      ...(c.programme?.length ? { programme: prog(c.programme) } : {}), ...(c.part_of ? { part_of: c.part_of } : {}),
      sources: [src],
      status: c.cancelled ? 'cancelled' : 'unverified',
      confidence: c.confidence, updated_at: today,
    });
    added++;
  }
}
// A link that opens only the page or group goes as soon as the same source has a link to the post itself.
const PAGES = new Map(JSON.parse(await fs.readFile(SOURCES, 'utf8')).map((s) => [s.id, s.url]));
for (const e of events) e.sources = e.sources.filter((s) => s.url !== PAGES.get(s.source_id) || !e.sources.some((o) => o.source_id === s.source_id && o.url !== s.url));
// Days of a programme point to their umbrella event (same comune, similar title, date inside its range).
for (const e of events) {
  if (!e.part_of || e.parent) continue;
  const u = events.find((x) => x !== e && x.end && norm(x.village) === norm(e.village) && similar(x.title.it, e.part_of) && x.start.slice(0, 10) <= e.start.slice(0, 10) && x.end.slice(0, 10) >= e.start.slice(0, 10));
  if (u) e.parent = u.id;
}
const grouped = groupCinema(events, today); events.length = 0; events.push(...grouped);
// An event seen in two independent sources counts as confirmed.
for (const e of events) if (e.status === 'unverified' && new Set(e.sources.map((s) => s.source_id)).size >= 2) e.status = 'confirmed';
// Keep 60 days of past events out of the file.
const keep = events.filter((e) => !isExcluded(e.start, e.village, e.title.it)).filter((e) => (e.end ?? e.start).slice(0, 10) >= new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10));
keep.sort((a, b) => a.start.localeCompare(b.start));
await fs.writeFile(EVENTS, JSON.stringify(keep, null, 2) + '\n');
if (held.length) await fs.writeFile(path.join(runDir, 'held-dates.json'), JSON.stringify(held, null, 2));
if (unknownPlaces.size) await fs.writeFile(path.join(runDir, 'unknown-places.json'), JSON.stringify([...unknownPlaces], null, 2));
console.log(`${added} added, ${updated} updated, ${keep.length} events in file${held.length ? `, ${held.length} held back (see held-dates.json)` : ''}${unknownPlaces.size ? `, ${unknownPlaces.size} unknown places (see unknown-places.json)` : ''}`);
