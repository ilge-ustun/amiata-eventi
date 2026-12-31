// Subscription feed linked from the footer. Keep this address: subscribed calendars fetch it again and again.
import type { APIRoute } from 'astro';
import { upcomingEvents } from '../../lib/events';
import { icsFeed } from '../../lib/ics';

export const GET: APIRoute = ({ site }) => icsFeed(upcomingEvents(), 'en', site);
