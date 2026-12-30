// Merges a run's candidates into data/events.json: one event per (date, village, similar title),
// all sources kept on it. Drops past events and anything under the confidence threshold.
//
//   node collector/merge.mjs [runDir]
import fs from 'node:fs/promises';
import path from 'node:path';
import { RAW_DIR, EVENTS, PUBLISH_THRESHOLD, REPO } from './config.mjs';

const runDir = process.argv[2] ?? path.join(RAW_DIR, (await fs.readdir(RAW_DIR)).sort().at(-1));
const found = JSON.parse(await fs.readFile(path.join(runDir, 'extracted.json'), 'utf8'));
const events = JSON.parse(await fs.readFile(EVENTS, 'utf8'));
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2 && !['del', 'della', 'dei', 'con', 'per', 'festa', 'evento'].includes(w)));
const similar = (a, b) => { const A = words(a), B = words(b); const inter = [...A].filter((w) => B.has(w)).length; return inter / Math.max(1, Math.min(A.size, B.size)) >= 0.5; };
// place -> comune, using data/places.json; an event in the comune's main town gets no place. Unknown places fall back to the source's village and are reported.
const PLACES = JSON.parse(await fs.readFile(path.join(REPO, 'data', 'places.json'), 'utf8'));
const key = (s) => norm(s).replace(/ (gr|si)$/, '').replace(/ /g, ''); // "Santa Fiora (GR)", "Casteldelpiano"
const placeIndex = new Map();
for (const [comune, fr] of Object.entries(PLACES)) { if (comune.startsWith('_')) continue; placeIndex.set(key(comune), { village: comune, place: undefined }); for (const f of fr) placeIndex.set(key(f), { village: comune, place: f }); }
const unknownPlaces = new Set();
const locate = (c) => { const hit = placeIndex.get(key(c.place ?? '')); if (hit) return hit; if (c.place) unknownPlaces.add(`${c.place} (source ${c.source_id})`); const village = c.village_hint ?? c.place ?? '?'; return { village, place: c.place === village ? undefined : c.place }; };
const slug = (s) => norm(s).replace(/ /g, '-').slice(0, 50);
const sameEvent = (e, c) => e.start.slice(0, 10) === c.start.slice(0, 10) && norm(e.village) === norm(c.village) && similar(e.title.it, c.title_it);

let added = 0, updated = 0;
for (const c0 of found) {
  const c = { ...c0, ...locate(c0) };
  if (c.confidence < PUBLISH_THRESHOLD || !/^\d{4}-\d{2}-\d{2}/.test(c.start)) continue;
  if ((c.end ?? c.start).slice(0, 10) < today) continue;
  const src = { source_id: c.source_id, url: c.source_url, seen_at: c.seen_at };
  const e = events.find((x) => sameEvent(x, c));
  if (e) {
    if (!e.sources.some((s) => s.url === src.url)) e.sources.push(src);
    if (c.cancelled) e.status = 'cancelled';
    if (c.start.length > e.start.length) e.start = c.start; // keep the version that has a time
    e.categories = [...new Set([...(e.categories ?? []), ...(c.categories ?? [])])].slice(0, 3);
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
      sources: [src],
      status: c.cancelled ? 'cancelled' : 'unverified',
      confidence: c.confidence, updated_at: today,
    });
    added++;
  }
}
// An event seen in two independent sources counts as confirmed.
for (const e of events) if (e.status === 'unverified' && new Set(e.sources.map((s) => s.source_id)).size >= 2) e.status = 'confirmed';
// Keep 60 days of past events out of the file.
const keep = events.filter((e) => (e.end ?? e.start).slice(0, 10) >= new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10));
keep.sort((a, b) => a.start.localeCompare(b.start));
await fs.writeFile(EVENTS, JSON.stringify(keep, null, 2) + '\n');
if (unknownPlaces.size) await fs.writeFile(path.join(runDir, 'unknown-places.json'), JSON.stringify([...unknownPlaces], null, 2));
console.log(`${added} added, ${updated} updated, ${keep.length} events in file${unknownPlaces.size ? `, ${unknownPlaces.size} unknown places (see unknown-places.json)` : ''}`);
