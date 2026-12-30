// Shared paths and settings for the collector. Everything lives outside the repo
// except data/events.json, which is the only thing that gets committed.
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = process.env.AMIATA_HOME ?? path.join(os.homedir(), '.amiata');
export const PROFILE_DIR = path.join(HOME, 'browser-profile'); // saved Facebook/Instagram session
export const RAW_DIR = path.join(HOME, 'raw');                 // screenshots + page text per run
export const STATE_FILE = path.join(HOME, 'state.json');        // posts already read, and failed tries of the others
export const SOURCES = path.join(REPO, 'data', 'sources.json');
export const EVENTS = path.join(REPO, 'data', 'events.json');

// Politeness: one source at a time, human-like pauses, few pages per source.
export const PAUSE_MS = [2500, 6000];
export const IG_POSTS_PER_PROFILE = 6;
export const IG_PICTURES_PER_POST = 20; // Instagram's own maximum
export const POST_TRIES = 3; // a post that cannot be read is opened again on the next runs; after this many failures it is given up
export const FB_POSTS_PER_PAGE = 6;
export const FB_PICTURES_PER_POST = 10;
export const MAX_STORY_FRAMES = 15;
export const PUBLISH_THRESHOLD = 0.7;
export const CLAUDE_MODEL = process.env.AMIATA_MODEL ?? 'sonnet';
