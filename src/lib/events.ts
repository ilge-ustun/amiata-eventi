import rawEvents from '../../data/events.json';
import rawSources from '../../data/sources.json';

export type Lang = 'it' | 'en';
export type Category = 'sagra' | 'musica' | 'serate' | 'cultura' | 'mercato' | 'religione' | 'sport' | 'famiglia' | 'altro';
export const CATEGORIES: Category[] = ['sagra', 'musica', 'serate', 'cultura', 'mercato', 'famiglia', 'sport', 'religione', 'altro'];

export interface EventItem {
  id: string;
  title: { it: string; en?: string };
  summary?: { it?: string; en?: string };
  start: string;
  end?: string;
  village: string;
  place?: string;
  venue?: string;
  categories: Category[];
  price?: string;
  /** Timed programme shown inside the card (one day with hours, or the days of a festival). end = last day of an item that runs for several days. */
  programme?: { start: string; end?: string; title: { it: string; en?: string }; venue?: string }[];
  /** id of the umbrella event this day belongs to ("Parte di …"). */
  parent?: string;
  part_of?: string;
  sources: { url: string; source_id: string; seen_at?: string }[];
  status: 'confirmed' | 'cancelled' | 'unverified';
  confidence: number;
  updated_at: string;
}

export interface Source { id: string; name: string; kind: string; url: string; village: string }

/** Events below this LLM confidence are never published. */
export const PUBLISH_THRESHOLD = 0.7;

/** "Today" for the build. BUILD_DATE=YYYY-MM-DD lets you preview a past or future day. */
export function today(): string {
  return process.env.BUILD_DATE ?? new Date().toISOString().slice(0, 10);
}

const dateOnly = (s: string) => s.slice(0, 10);

export function upcomingEvents(): EventItem[] {
  const t = today();
  return (rawEvents as EventItem[])
    .filter((e) => e.confidence >= PUBLISH_THRESHOLD)
    .filter((e) => dateOnly(e.end ?? e.start) >= t)
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** Events that have ended: kept on the site in a separate, greyed-out archive, newest first. */
export function pastEvents(): EventItem[] {
  const t = today();
  return (rawEvents as EventItem[])
    .filter((e) => e.confidence >= PUBLISH_THRESHOLD)
    .filter((e) => dateOnly(e.end ?? e.start) < t)
    .sort((a, b) => b.start.localeCompare(a.start));
}

/** Contact for organizers (fix or remove an event). Empty = the contact line is not shown. */
export const CONTACT_EMAIL = '';
export const MADE_BY = 'AmmodoLab';

export const sources = rawSources as Source[];
export const ORGANIZER_SOURCE = 'organizer';
export const sourceName = (id: string, lang: Lang = 'it') => id === ORGANIZER_SOURCE ? (lang === 'en' ? 'Sent by the organizer' : 'Segnalato dall’organizzatore') : sources.find((s) => s.id === id)?.name ?? id;

/** Group by the first day that is still relevant: an event that started yesterday and runs until Sunday shows under today. */
export function groupByDay(events: EventItem[]): [string, EventItem[]][] {
  const t = today();
  const groups = new Map<string, EventItem[]>();
  for (const e of events) {
    const day = dateOnly(e.start) < t ? t : dateOnly(e.start);
    groups.set(day, [...(groups.get(day) ?? []), e]);
  }
  return [...groups.entries()];
}

export const t = {
  it: {
    title: 'Cosa succede in Amiata',
    lead: 'Sagre, concerti, mercati e feste nei paesi del Monte Amiata, raccolti ogni giorno dalle pagine degli organizzatori.',
    all: 'Tutti i paesi',
    empty: 'Nessun evento in programma per ora.',
    today: 'Oggi',
    until: 'fino a',
    source: 'Fonte',
    unverified: 'Da verificare',
    cancelled: 'Annullato',
    auto: 'Raccolto automaticamente: controlla sempre la fonte prima di partire.',
    ics: 'Aggiungi al calendario (iCal)',
    other: 'English',
    categories: { sagra: 'Sagra', musica: 'Musica', serate: 'DJ e serate', cultura: 'Cultura', mercato: 'Mercato', religione: 'Religione', sport: 'Sport', famiglia: 'Famiglia', altro: 'Altro' },
    removal: 'Sei un organizzatore e vuoi correggere o rimuovere un evento? Scrivici.',
  },
  en: {
    title: "What's on in Amiata",
    lead: 'Food festivals, concerts, markets and village feasts around Monte Amiata, collected daily from the organizers’ own pages.',
    all: 'All villages',
    empty: 'No events scheduled right now.',
    today: 'Today',
    until: 'until',
    source: 'Source',
    unverified: 'Unverified',
    cancelled: 'Cancelled',
    auto: 'Collected automatically: always check the source before you set off.',
    ics: 'Add to calendar (iCal)',
    other: 'Italiano',
    categories: { sagra: 'Food festival', musica: 'Live music', serate: 'DJ & nights', cultura: 'Culture', mercato: 'Market', religione: 'Religious', sport: 'Outdoor', famiglia: 'Families', altro: 'Other' },
    removal: 'Organizer and want to fix or remove an event? Write to us.',
  },
} as const;

export function formatDay(iso: string, lang: Lang): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString(lang === 'it' ? 'it-IT' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Rome' });
}

export function formatTime(start: string): string | undefined {
  return start.length > 10 ? start.slice(11, 16) : undefined;
}
