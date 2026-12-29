// One-time: opens a visible browser with the collector's own profile.
// Log into the project's Facebook and Instagram accounts, then close the window.
// The session is saved in ~/.amiata/browser-profile and reused by collect.mjs.
import { chromium } from 'playwright';
import { PROFILE_DIR } from './config.mjs';

const ctx = await chromium.launchPersistentContext(PROFILE_DIR, { headless: false, viewport: { width: 1280, height: 900 }, locale: 'it-IT' });
const [p] = ctx.pages();
await p.goto('https://www.facebook.com/');
const ig = await ctx.newPage();
await ig.goto('https://www.instagram.com/');
console.log('Log into both tabs, then close the browser window.');
await new Promise((r) => ctx.on('close', r));
