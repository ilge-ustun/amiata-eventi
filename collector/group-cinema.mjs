// Film screenings at one cinema on several days: one umbrella card with the whole timetable,
// and one card per day with that day's screenings ("Parte di: …"), like the cinema in Abbadia.
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const slug = (s) => norm(s).replace(/ /g, '-').slice(0, 50);
const FILM = /\b(cinema|film|proiezion[ei])\b/;
const day = (s) => s.slice(0, 10);
const hm = (s) => s.slice(11, 16);
const filmName = (t) => t.replace(/^\s*(al cinema|at the cinema|cinema|film screening|screening|film|proiezione( del film)?)\s*:\s*/i, '').trim();

// Merges programme lines without losing what is already there: a line with the same start is kept as it was,
// and a line without a time is not added to a day that already has lines.
export function mergeProgramme(old = [], add = []) {
  const out = [...old];
  for (const n of add) {
    if (out.some((o) => o.start === n.start)) continue;
    if (n.start.length === 10 && out.some((o) => day(o.start) === n.start)) continue;
    out.push(n);
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

const linesOf = (e) => (e.programme?.length ? e.programme : [{ start: e.start, title: { it: filmName(e.title.it), en: filmName(e.title.en ?? e.title.it) } }]);
const uniq = (xs) => [...new Set(xs)];
const list = (xs, and) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} ${and} ${xs.at(-1)}` : xs[0]);
const addSources = (to, from) => { for (const s of from) if (!to.some((x) => x.url === s.url)) to.push(s); };

export function groupCinema(events, today) {
  const loose = events.filter((e) => e.venue && !e.parent && !e.part_of && !e.end && FILM.test(norm(e.title.it)));
  const byVenue = new Map();
  for (const e of loose) { const k = `${norm(e.village)}|${norm(e.venue)}`; byVenue.set(k, [...(byVenue.get(k) ?? []), e]); }
  const drop = new Set();
  for (const group of byVenue.values()) {
    const { village, venue } = group[0];
    let umbrella = events.find((x) => x.end && !x.parent && norm(x.village) === norm(village) && norm(x.venue ?? '') === norm(venue));
    const days = uniq(group.map((e) => day(e.start))).sort();
    if (!umbrella && days.length < 3) continue;
    if (!umbrella) {
      umbrella = {
        id: `${days[0]}-${slug(village)}-al-${slug(venue)}`,
        title: { it: `Al ${venue}`, en: `At the ${venue}` },
        summary: { it: '', en: '' },
        start: days[0], end: days.at(-1), village, venue,
        categories: uniq(group.flatMap((e) => e.categories ?? [])).slice(0, 3),
        programme: [], sources: [], status: 'unverified',
        confidence: Math.max(...group.map((e) => e.confidence ?? 0)), updated_at: today,
      };
      events.push(umbrella);
    }
    for (const d of days) {
      const todays = group.filter((e) => day(e.start) === d);
      const card = events.find((x) => x.parent === umbrella.id && day(x.start) === d) ?? todays[0];
      for (const e of todays) {
        if (e === card) continue;
        card.programme = mergeProgramme(linesOf(card), linesOf(e));
        addSources(card.sources, e.sources);
        card.categories = uniq([...(card.categories ?? []), ...(e.categories ?? [])]).slice(0, 3);
        drop.add(e);
      }
      card.programme = mergeProgramme([], linesOf(card));
      const names = uniq(card.programme.map((l) => l.title.it));
      const namesEn = uniq(card.programme.map((l) => l.title.en ?? l.title.it));
      card.title = { it: `Al cinema: ${list(names, 'e')}`, en: `At the cinema: ${list(namesEn, 'and')}` };
      const timed = card.programme.filter((l) => hm(l.start));
      if (timed.length) card.summary = {
        it: timed.map((l, i) => `${i ? 'alle' : 'Alle'} ${hm(l.start)} «${l.title.it}»`).join(', ') + '.',
        en: timed.map((l) => `“${l.title.en ?? l.title.it}” at ${hm(l.start)}`).join(', ') + '.',
      };
      card.start = card.programme[0].start;
      card.part_of = umbrella.title.it;
      card.parent = umbrella.id;
      card.updated_at = today;
      umbrella.programme = mergeProgramme(umbrella.programme, card.programme);
      addSources(umbrella.sources, card.sources);
      if (d > umbrella.end) umbrella.end = d;
    }
    const films = uniq(umbrella.programme.map((l) => l.title.it));
    const filmsEn = uniq(umbrella.programme.map((l) => l.title.en ?? l.title.it));
    if (!umbrella.summary.it) umbrella.summary = {
      it: `In programma: ${films.map((f) => `«${f}»`).join(', ')}.`,
      en: `Showing: ${filmsEn.map((f) => `“${f}”`).join(', ')}.`,
    };
  }
  return events.filter((e) => !drop.has(e));
}

// node collector/group-cinema.mjs: applies it to data/events.json once.
if (import.meta.url === `file://${process.argv[1]}`) {
  const fs = await import('node:fs/promises');
  const { EVENTS } = await import('./config.mjs');
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
  const out = groupCinema(JSON.parse(await fs.readFile(EVENTS, 'utf8')), today).sort((a, b) => a.start.localeCompare(b.start));
  await fs.writeFile(EVENTS, JSON.stringify(out, null, 2) + '\n');
}
