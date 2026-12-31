// iCalendar output, shared by the per-event files (/ics/…) and the subscription feeds (/calendar.ics, /en/calendar.ics).
import type { EventItem, Lang } from './events';

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const compact = (d: Date) => d.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
const nextDay = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);

/** Rome wall-clock time to UTC, so the file needs no time zone definition (Outlook rejects a bare TZID). */
function romeToUtc(s: string): Date {
  const wall = Date.parse(`${s.slice(0, 16)}:00Z`);
  const shown = new Date(wall).toLocaleString('sv-SE', { timeZone: 'Europe/Rome' }).replace(' ', 'T');
  return new Date(wall - (Date.parse(`${shown}Z`) - wall));
}

/** RFC 5545: lines are at most 75 bytes; longer ones continue on the next line after a space. */
function fold(line: string): string {
  let out = '', n = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    if (n + size > 75) { out += '\r\n '; n = 1; }
    out += ch; n += size;
  }
  return out;
}

function vevent(e: EventItem, lang: Lang, site: URL | undefined): string[] {
  const timed = e.start.length > 10;
  // Start and end must be of the same kind: a timed start with a date-only end (or the reverse) becomes all-day.
  const allDay = !timed || (!!e.end && e.end.length <= 10);
  const when = allDay
    ? [`DTSTART;VALUE=DATE:${e.start.slice(0, 10).replace(/-/g, '')}`, `DTEND;VALUE=DATE:${nextDay((e.end ?? e.start).slice(0, 10)).replace(/-/g, '')}`]
    : [`DTSTART:${compact(romeToUtc(e.start))}`, ...(e.end ? [`DTEND:${compact(romeToUtc(e.end))}`] : [])];
  const page = new URL(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/${lang === 'en' ? 'en/' : ''}`, site).href;
  const url = e.sources.find((x) => x.url)?.url;
  return [
    'BEGIN:VEVENT',
    `UID:${e.id}@amiata-events`, `DTSTAMP:${compact(new Date())}`, ...when,
    `SUMMARY:${esc(e.title[lang] ?? e.title.it)}`,
    `LOCATION:${esc([e.venue, e.place && e.place !== e.village ? e.place : null, e.village].filter(Boolean).join(', '))}`,
    `DESCRIPTION:${esc([allDay && timed && `${lang === 'en' ? 'Starts at' : 'Inizio ore'} ${e.start.slice(11, 16)}`, e.summary?.[lang], page].filter(Boolean).join('\n'))}`,
    ...(url ? [`URL:${url}`] : []),
    'END:VEVENT',
  ];
}

/** header: extra calendar-level lines, such as the name and refresh hint of a subscription feed. */
export function icsResponse(events: EventItem[], lang: Lang, site: URL | undefined, header: string[] = []): Response {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//amiata-events//IT', ...header, ...events.flatMap((e) => vevent(e, lang, site)), 'END:VCALENDAR', ''];
  return new Response(lines.map(fold).join('\r\n'), { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } });
}

/** All upcoming events. Calendar apps that subscribe to it fetch it again on their own, so changes and new events arrive by themselves. */
export function icsFeed(events: EventItem[], lang: Lang, site: URL | undefined): Response {
  const name = lang === 'en' ? 'Events in Amiata' : 'Eventi in Amiata';
  return icsResponse(events.filter((e) => e.status !== 'cancelled'), lang, site,
    [`X-WR-CALNAME:${name}`, `NAME:${name}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT12H', 'X-PUBLISHED-TTL:PT12H']);
}
