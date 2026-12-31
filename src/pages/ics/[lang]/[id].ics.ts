// One .ics file per event and language, behind the "+ Calendario" button on each card.
import type { APIRoute, GetStaticPaths } from 'astro';
import { upcomingEvents, type EventItem, type Lang } from '../../../lib/events';
import { icsResponse } from '../../../lib/ics';

export const getStaticPaths: GetStaticPaths = () =>
  (['it', 'en'] as Lang[]).flatMap((lang) =>
    upcomingEvents().filter((e) => e.status !== 'cancelled').map((event) => ({ params: { lang, id: event.id }, props: { event } })));

export const GET: APIRoute = ({ params, props, site }) => icsResponse([props.event as EventItem], params.lang as Lang, site);
