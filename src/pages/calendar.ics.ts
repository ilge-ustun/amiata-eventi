import type { APIRoute } from 'astro';
import { upcomingEvents } from '../lib/events';

// RFC 5545: escape text, fold is skipped because our lines stay short enough for common clients.
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
const dt = (s: string) => (s.length > 10 ? `;TZID=Europe/Rome:${s.replace(/[-:]/g, '')}00` : `;VALUE=DATE:${s.replace(/-/g, '')}`);
// For all-day events DTEND is exclusive, so add one day.
const nextDay = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);

export const GET: APIRoute = () => {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//amiata-events//IT', 'X-WR-CALNAME:Eventi Amiata'];
  for (const e of upcomingEvents()) {
    if (e.status === 'cancelled') continue;
    // A timed event without an end gets no DTEND (clients treat it as a point in time).
    const dtend = e.end ? (e.end.length > 10 ? dt(e.end) : dt(nextDay(e.end))) : e.start.length > 10 ? null : dt(nextDay(e.start));
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.id}@amiata-events`,
      `DTSTAMP:${stamp}`,
      `DTSTART${dt(e.start)}`,
      ...(dtend ? [`DTEND${dtend}`] : []),
      `SUMMARY:${esc(e.title.it)}`,
      `LOCATION:${esc([e.venue, e.place && e.place !== e.village ? e.place : null, e.village].filter(Boolean).join(', '))}`,
      ...(e.sources.find((x) => x.url) ? [`URL:${e.sources.find((x) => x.url)!.url}`] : []),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return new Response(lines.join('\r\n'), { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } });
};
