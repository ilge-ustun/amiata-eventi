// Client-side behaviour for the event page: period / day / place / type filters,
// favourites kept only in this browser (localStorage), and an .ics download of the favourites.
// The page is fully rendered at build time; this script only hides and shows articles.

type Mode = 'oggi' | 'weekend' | 'settimana' | 'mese';
interface State { mode: Mode; day: string | null; loc: string; types: string[]; view: 'tutti' | 'miei'; favs: string[]; calMonth: string }
interface Ev { el: HTMLElement; id: string; start: string; end: string; village: string; place: string; cats: string[]; title: string; where: string; url: string }

const FAV_KEY = 'amiata-favs';
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];

const iso = (d: Date) => d.toLocaleDateString('sv-SE'); // YYYY-MM-DD in local time
const addDays = (s: string, n: number) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return iso(d); };
const dow = (s: string) => new Date(`${s}T12:00:00`).getDay();

export function initFilters() {
  const cfg = JSON.parse(document.getElementById('cfg')!.textContent!);
  const ui = cfg.ui;
  const locale = cfg.lang === 'it' ? 'it-IT' : 'en-GB';
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });

  const events: Ev[] = $$<HTMLElement>('article.ev').map((el) => ({
    el, id: el.dataset.id!, start: el.dataset.start!.slice(0, 10), end: (el.dataset.end || el.dataset.start!).slice(0, 10),
    village: el.dataset.village!, place: el.dataset.place || '', cats: (el.dataset.cats || '').split(' ').filter(Boolean),
    title: el.dataset.title!, where: el.dataset.where!, url: el.dataset.url || '',
  }));

  let favs: string[] = [];
  try { const f = JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); if (Array.isArray(f)) favs = f; } catch { /* storage off */ }
  // Drop favourites whose event has ended more than a week ago.
  const weekAgo = addDays(today, -7);
  favs = favs.filter((id) => { const e = events.find((x) => x.id === id); return !e || e.end >= weekAgo; });

  const st: State = { mode: 'settimana', day: null, loc: 'Tutti', types: [], view: 'tutti', favs, calMonth: today.slice(0, 7) };

  const range = (): [string, string] => {
    if (st.day) return [st.day, st.day];
    switch (st.mode) {
      case 'oggi': return [today, today];
      case 'weekend': { const d = dow(today); if (d === 0) return [today, today]; const sat = addDays(today, (6 - d + 7) % 7); return [d === 5 ? today : sat, addDays(sat, 1)]; }
      case 'settimana': return [today, addDays(today, 6)];
      case 'mese': return [today, addDays(today, 30)];
    }
  };
  const matchLoc = (e: Ev, key: string) => { if (key === 'Tutti') return true; const [k, name] = key.split('|'); return k === 'c' ? e.village === name : e.place === name; };
  const okT = (e: Ev) => st.types.length === 0 || e.cats.some((c) => st.types.includes(c));
  const inP = (e: Ev, [lo, hi]: [string, string]) => e.start <= hi && e.end >= lo;
  const n = (k: number) => `${k} ${k === 1 ? ui.event : ui.events}`;

  function save() { try { localStorage.setItem(FAV_KEY, JSON.stringify(st.favs)); } catch { /* storage off */ } }

  // Long lists show a page at a time; any filter change starts again from the first page.
  const PAGE = 15;
  let limit = PAGE;
  let announced = '';
  const canFocus = (x: Element | null | undefined): x is HTMLElement => !!x && x.isConnected && x.getClientRects().length > 0;
  const focusOn = (x: HTMLElement) => { if (x.tabIndex < 0) x.tabIndex = -1; x.focus({ preventScroll: true }); };
  function render(keepPage = false) {
    if (!keepPage) limit = PAGE;
    // Re-rendering replaces or hides some buttons: remember where the keyboard was, to put it back afterwards.
    const was = document.activeElement as HTMLElement | null;
    const wasDay = was?.dataset.day, wasIn = was?.closest('[data-cal]') ? '[data-cal]' : '[data-strip]';
    const chipAt = [...$('[data-chips]')!.children].indexOf(was!);
    const wasCard = events.findIndex((e) => e.el.contains(was));
    const r = range();
    const mine = st.view === 'miei';
    const visible = events.filter((e) => (mine ? st.favs.includes(e.id) : matchLoc(e, st.loc) && okT(e) && inP(e, r)));
    const shown = visible.slice(0, limit);
    events.forEach((e) => { e.el.hidden = !shown.includes(e); });
    const more = $<HTMLButtonElement>('[data-more]')!;
    const left = visible.length - shown.length;
    more.hidden = left <= 0;
    more.textContent = `${ui.moreEvents} (${left})`;
    // Favourite buttons and counters
    $$<HTMLButtonElement>('[data-fav]').forEach((b) => { const on = st.favs.includes(b.dataset.fav!); b.setAttribute('aria-pressed', String(on)); b.querySelector('[data-star]')!.textContent = on ? '★' : '☆'; });
    const nf = events.filter((e) => st.favs.includes(e.id)).length;
    $$('[data-fav-count]').forEach((x) => { x.textContent = String(nf); });
    $$<HTMLButtonElement>('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === st.view)));
    $$('[data-when-only]').forEach((x) => { x.hidden = mine; });
    // Period tabs
    $$<HTMLButtonElement>('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(!st.day && b.dataset.mode === st.mode)));
    // Place rows: count for the current period and type; hamlets with nothing are hidden unless selected.
    $$<HTMLButtonElement>('[data-loc]').forEach((b) => {
      const key = b.dataset.loc!; const c = events.filter((e) => inP(e, r) && okT(e) && matchLoc(e, key)).length;
      b.querySelector('.n')!.textContent = String(c);
      b.setAttribute('aria-pressed', String(st.loc === key));
      if (key.startsWith('f|')) b.hidden = c === 0 && st.loc !== key;
    });
    $$<HTMLButtonElement>('[data-cat]').forEach((b) => {
      const cat = b.dataset.cat!; const c = events.filter((e) => inP(e, r) && matchLoc(e, st.loc) && e.cats.includes(cat)).length;
      b.querySelector('.n')!.textContent = String(c);
      b.setAttribute('aria-pressed', String(st.types.includes(cat)));
    });
    // Headline, chips, messages
    const label = mine ? ui.labels.miei : st.day ? new Date(`${st.day}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }) : ui.labels[st.mode];
    $$('[data-result]').forEach((x) => { x.textContent = `${label} · ${n(visible.length)}`; });
    // Screen readers hear the new result only when it changes, not on page load.
    const said = `${label}, ${n(visible.length)}`;
    if (announced && said !== announced) $('[data-status]')!.textContent = said;
    announced = said;
    const chips = $('[data-chips]')!; chips.textContent = '';
    const active: [string, () => void][] = [];
    if (!mine && st.loc !== 'Tutti') active.push([st.loc.split('|')[1], () => { st.loc = 'Tutti'; }]);
    if (!mine) st.types.forEach((ty) => active.push([$(`[data-cat="${ty}"]`)?.textContent?.replace(/\d+$/, '').trim() || ty, () => { st.types = st.types.filter((x) => x !== ty); }]));
    for (const [text, undo] of active) { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = `${text} ×`; b.setAttribute('aria-label', `${text} ×: ${ui.removeFilter}`); b.addEventListener('click', () => { undo(); render(); }); chips.append(b); }
    if (active.length) { const b = document.createElement('button'); b.type = 'button'; b.className = 'linkbtn'; b.textContent = ui.reset; b.addEventListener('click', reset); chips.append(b); }
    $$('[data-filter-count]').forEach((x) => { x.textContent = active.length ? ` (${active.length})` : ''; });
    $$('[data-show-label]').forEach((x) => { x.textContent = `${ui.show} ${n(visible.length)}`; });
    $('[data-empty-filter]')!.hidden = mine || visible.length > 0;
    $('[data-empty-mine]')!.hidden = !mine || visible.length > 0;
    $('[data-ics-box]')!.hidden = !mine || visible.length === 0;
    renderCalendar(r);
    renderStrip(r);
    if (was && was !== document.body && !canFocus(was)) {
      const next = wasDay ? $(`${wasIn} [data-day="${wasDay}"]`)
        : chipAt >= 0 ? $('[data-chips]')!.children[Math.min(chipAt, chips.children.length - 1)]
        : wasCard >= 0 ? (events.slice(wasCard).find((e) => !e.el.hidden) ?? visible[visible.length - 1])?.el.querySelector('[data-fav]') : null;
      const to = [next, ...$$('[data-result]')].find(canFocus);
      if (to) focusOn(to);
    }
  }

  function dayButton(d: string, r: [string, string], withWeekday: boolean) {
    const b = document.createElement('button'); b.type = 'button';
    // Long-running events (over a week) only mark their first and last day, so they don't dot the whole month.
    const long = (e: Ev) => (Date.parse(e.end) - Date.parse(e.start)) / 864e5 > 7;
    const has = events.some((e) => matchLoc(e, st.loc) && okT(e) && inP(e, [d, d]) && (!long(e) || d === e.start || d === e.end));
    b.className = ['day', has && 'has', d >= r[0] && d <= r[1] && 'in', st.day === d && 'sel', d === today && 'today'].filter(Boolean).join(' ');
    const num = String(Number(d.slice(8)));
    if (withWeekday) { const sm = document.createElement('small'); sm.textContent = ui.wd[dow(d)]; sm.setAttribute('aria-hidden', 'true'); b.append(sm); }
    const vis = document.createElement('span'); vis.setAttribute('aria-hidden', 'true'); vis.textContent = num; b.append(vis);
    b.dataset.day = d;
    const spoken = new Date(`${d}T12:00:00`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
    const sr = document.createElement('span'); sr.className = 'sr'; sr.textContent = [spoken, d === today && ui.today.toLowerCase(), has && ui.hasEvents].filter(Boolean).join(', '); b.append(sr);
    b.setAttribute('aria-pressed', String(st.day === d));
    if (d === today) b.setAttribute('aria-current', 'date');
    b.addEventListener('click', () => { st.day = st.day === d ? null : d; if (st.day) track('when/day'); render(); });
    return b;
  }

  function renderCalendar(r: [string, string]) {
    const cal = $('[data-cal]'); if (!cal) return;
    const [y, m] = st.calMonth.split('-').map(Number);
    $('[data-cal-title]')!.textContent = `${ui.months[m - 1]} ${y}`;
    cal.textContent = '';
    [1, 2, 3, 4, 5, 6, 0].forEach((i) => { const h = document.createElement('span'); h.className = 'wdh'; h.setAttribute('aria-hidden', 'true'); h.textContent = ui.wd[i]; cal.append(h); });
    const first = `${st.calMonth}-01`;
    for (let i = 0; i < (dow(first) + 6) % 7; i++) cal.append(document.createElement('span'));
    for (let d = first; d.slice(0, 7) === st.calMonth; d = addDays(d, 1)) cal.append(dayButton(d, r, false));
  }

  function renderStrip(r: [string, string]) {
    const strip = $('[data-strip]'); if (!strip) return;
    const scroll = strip.scrollLeft; strip.textContent = '';
    for (let i = 0; i < 31; i++) strip.append(dayButton(addDays(today, i), r, true));
    strip.scrollLeft = scroll;
  }

  function reset() { st.loc = 'Tutti'; st.types = []; st.day = null; render(); }

  function downloadIcs() {
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
    const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//amiata-events//favourites//IT', `X-WR-CALNAME:${esc(ui.mine)}`];
    for (const e of events.filter((x) => st.favs.includes(x.id) && !x.el.classList.contains('cancelled'))) {
      const s = e.el.dataset.start!; const end = e.el.dataset.end;
      const dt = (v: string) => (v.length > 10 ? `;TZID=Europe/Rome:${v.replace(/[-:]/g, '')}00` : `;VALUE=DATE:${v.replace(/-/g, '')}`);
      const dtend = end ? (end.length > 10 ? dt(end) : dt(addDays(end, 1))) : s.length > 10 ? null : dt(addDays(s, 1));
      lines.push('BEGIN:VEVENT', `UID:${e.id}@amiata-events`, `DTSTAMP:${stamp}`, `DTSTART${dt(s)}`, ...(dtend ? [`DTEND${dtend}`] : []),
        `SUMMARY:${esc(e.title)}`, `LOCATION:${esc(e.where)}`, `DESCRIPTION:${esc(`${location.origin}${cfg.base}/ · ${e.url}`)}`, `URL:${e.url}`,
        'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, 'TRIGGER:-P1D', 'END:VALARM', 'END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar' }));
    a.download = 'amiata-miei-eventi.ics';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Analytics (GoatCounter, no cookies): which filters people use and what they act on. No personal data.
  const track = (name: string) => { try { (window as any).goatcounter?.count?.({ path: `${cfg.lang}/${name}`, title: name, event: true }); } catch { /* blocked */ } };
  document.addEventListener('click', (ev) => {
    const a = (ev.target as HTMLElement).closest<HTMLAnchorElement>('a');
    if (!a) return;
    // "Parte di …": show the umbrella event even if the current filters hide it.
    const goto = a.dataset.parent ?? a.dataset.goto;
    if (goto) {
      ev.preventDefault();
      st.view = 'tutti'; st.loc = 'Tutti'; st.types = []; st.day = null; st.mode = 'mese'; render();
      const el = document.getElementById(`ev-${goto}`);
      if (el) { if (el.hidden) { el.hidden = false; } el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); focusOn(el.querySelector('h2')!); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
      track(a.dataset.parent ? 'parent' : 'programme-item'); return;
    }
    const art = a.closest<HTMLElement>('article');
    if (a.dataset.sub) track(`subscribe/${a.dataset.sub}`);
    else if (a.classList.contains('addcal')) track(`calendar/${art?.dataset.id}`);
    else if (art && a.target === '_blank') track(`source/${art.dataset.id ?? 'past'}`);
  });

  // Phone filter sheet: a modal dialog. The page behind is inert, so focus and screen readers stay inside.
  const side = $('.side')!;
  const behind = $$('.skip, .topbar, header.hero, .mbar, main.feed, footer.foot');
  function sheet(open: boolean) {
    if (open === document.body.classList.contains('sheet-open')) return;
    document.body.classList.toggle('sheet-open', open);
    behind.forEach((x) => { x.inert = open; });
    if (open) { side.setAttribute('role', 'dialog'); side.setAttribute('aria-modal', 'true'); side.querySelector<HTMLElement>('.x')!.focus(); }
    else { side.setAttribute('role', 'complementary'); side.removeAttribute('aria-modal'); const o = $('[data-open-sheet]'); if (canFocus(o)) o.focus(); }
  }
  matchMedia('(max-width: 820px)').addEventListener('change', () => sheet(false));

  // Wiring
  document.addEventListener('click', (ev) => {
    const t = (ev.target as HTMLElement).closest<HTMLElement>('button');
    if (!t) return;
    if (t.dataset.mode) { st.mode = t.dataset.mode as Mode; st.day = null; track(`when/${st.mode}`); }
    else if (t.dataset.loc) { st.loc = t.dataset.loc; track(`where/${st.loc.split('|').pop()}`); }
    else if (t.dataset.cat) { const c = t.dataset.cat; st.types = st.types.includes(c) ? st.types.filter((x) => x !== c) : [...st.types, c]; if (st.types.includes(c)) track(`type/${c}`); }
    else if (t.dataset.view) { st.view = t.dataset.view as State['view']; sheet(false); window.scrollTo({ top: 0 }); }
    else if (t.dataset.fav) { const id = t.dataset.fav; st.favs = st.favs.includes(id) ? st.favs.filter((x) => x !== id) : [...st.favs, id]; save(); if (st.favs.includes(id)) track(`interested/${id}`); }
    else if (t.hasAttribute('data-cal-prev') || t.hasAttribute('data-cal-next')) { const [y, m] = st.calMonth.split('-').map(Number); const d = new Date(y, m - 1 + (t.hasAttribute('data-cal-next') ? 1 : -1), 1); st.calMonth = iso(d).slice(0, 7); }
    else if (t.hasAttribute('data-open-sheet')) { sheet(true); return; }
    else if (t.hasAttribute('data-close-sheet')) { sheet(false); return; }
    else if (t.hasAttribute('data-reset')) { reset(); return; }
    else if (t.hasAttribute('data-ics')) { downloadIcs(); track('calendar-mine'); return; }
    else return;
    render();
  });
  $('[data-close-sheet].scrim')?.addEventListener('click', () => sheet(false));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') sheet(false); });
  save();
  $('[data-more]')!.addEventListener('click', () => {
    const before = new Set(events.filter((e) => !e.el.hidden));
    limit += PAGE; render(true); track('more');
    // Continue reading from the first event just revealed.
    const first = events.find((e) => !e.el.hidden && !before.has(e));
    if (first) focusOn(first.el.querySelector('h2')!);
  });
  initPast(track);
  render();
}

// Past events are fetched only when their block is opened, and shown 15 at a time.
function initPast(track: (name: string) => void) {
  const box = $<HTMLDetailsElement>('details[data-past-src]');
  if (!box) return;
  const list = box.querySelector<HTMLElement>('[data-past-list]')!;
  const more = box.querySelector<HTMLButtonElement>('[data-past-more]')!;
  let items: HTMLElement[] = [], shown = 0, loaded = false;
  const show = () => {
    items.slice(shown, shown + 15).forEach((el) => (el.hidden = false));
    shown = Math.min(items.length, shown + 15);
    more.hidden = shown >= items.length;
    if (!more.hidden) more.textContent = `${more.dataset.label ?? more.textContent} (${items.length - shown})`;
  };
  more.dataset.label = more.textContent ?? '';
  box.addEventListener('toggle', async () => {
    if (!box.open || loaded) return;
    loaded = true;
    try {
      const r = await fetch(box.dataset.pastSrc!);
      if (!r.ok) throw new Error(String(r.status));
      list.innerHTML = await r.text();
      items = [...list.querySelectorAll<HTMLElement>('article.ev-past')];
      items.forEach((el) => (el.hidden = true));
      show();
      track('past');
    } catch { loaded = false; }
  });
  more.addEventListener('click', () => {
    const next = items[shown];
    show(); track('past-more');
    next?.querySelector<HTMLElement>('h3')?.setAttribute('tabindex', '-1');
    next?.querySelector<HTMLElement>('h3')?.focus();
  });
}
