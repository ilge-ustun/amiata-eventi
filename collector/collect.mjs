// Visits every source once with the saved session and stores what a person would see:
// a screenshot plus the visible text, per post (Instagram) or per screen (Facebook),
// every picture of an Instagram post in full size,
// plus profile bios and Instagram stories. No DOM parsing beyond finding post links,
// so Meta's markup changes do not break it; the LLM reads screenshots and text.
//
//   node collector/collect.mjs [--only id1,id2] [--headed]
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { PROFILE_DIR, RAW_DIR, STATE_FILE, SOURCES, PAUSE_MS, IG_POSTS_PER_PROFILE, IG_PICTURES_PER_POST, FB_SCREENS_PER_PAGE, MAX_STORY_FRAMES } from './config.mjs';

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const headed = args.includes('--headed') || process.env.AMIATA_HEADED === '1';
const anon = args.includes('--anon'); // test without a session: skip the login-wall check

const pause = () => new Promise((r) => setTimeout(r, PAUSE_MS[0] + Math.random() * (PAUSE_MS[1] - PAUSE_MS[0])));
const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return d; } };

const sources = (await readJson(SOURCES, [])).filter((s) => !only || only.includes(s.id));
const state = await readJson(STATE_FILE, { seen: {} });
const runId = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const runDir = path.join(RAW_DIR, runId);
await fs.mkdir(runDir, { recursive: true });

const ctx = await chromium.launchPersistentContext(PROFILE_DIR, { headless: !headed, viewport: { width: 1280, height: 1100 }, locale: 'it-IT', timezoneId: 'Europe/Rome' });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const items = []; // one entry per captured thing, read by extract.mjs
const problems = [];

async function capture(source, kind, url, n) {
  const shot = path.join(runDir, `${source.id}-${kind}-${n}.png`);
  await page.screenshot({ path: shot });
  const text = (await page.evaluate(() => document.body.innerText)).slice(0, 6000);
  items.push({ source_id: source.id, source_name: source.name, village_hint: source.village, kind, url, screenshot: shot, text, captured_at: new Date().toISOString() });
}

async function dismissCookies() {
  const b = page.getByRole('button', { name: /Decline optional cookies|Rifiuta cookie facoltativi|Only allow essential cookies|Consenti solo i cookie essenziali/i });
  if (await b.count()) { await b.first().click().catch(() => {}); await page.waitForTimeout(800); }
}

async function loginWall() {
  await dismissCookies();
  if (anon) return false;
  const t = (await page.evaluate(() => document.body.innerText)).slice(0, 3000);
  return /Log in|Accedi|Sign up|Iscriviti|You must log in|confirm.*(identity|it'?s you)|conferma.*identit/i.test(t) && !/Home|Notifiche|Notifications/.test(t);
}

// Every picture of the open post, in full size: a programme often goes on over pictures 2, 3, 4…
// Videos are skipped: this browser cannot play most of them, Instagram then shows an error in their place.
async function pictures(item) {
  item.pictures = [];
  const saved = new Set();
  for (let k = 1; k <= IG_PICTURES_PER_POST; k++) {
    // The picture on show: visible at its centre, its longer side 500 px or more (the previews of other posts are smaller).
    const src = await page.evaluate(() => [...document.images].find((i) => {
      const r = i.getBoundingClientRect();
      return Math.max(r.width, r.height) >= 500 && document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).includes(i);
    })?.currentSrc);
    if (src && !saved.has(src)) {
      saved.add(src);
      const file = item.screenshot.replace(/\.png$/, `-${k}.jpg`);
      await fs.writeFile(file, await (await ctx.request.get(src, { failOnStatusCode: true })).body());
      item.pictures.push(file);
    }
    const next = page.getByRole('button', { name: /^(Avanti|Next)$/ });
    if (!(await next.count())) break;
    await next.first().click({ timeout: 5000 });
    await page.waitForTimeout(1000 + Math.random() * 1500);
  }
}

async function instagram(source) {
  await page.goto(source.url, { waitUntil: 'domcontentloaded' });
  await pause();
  if (await loginWall()) throw new Error('login wall / checkpoint');
  await capture(source, 'bio', source.url, 0); // profile header: bios carry announcements too
  const links = await page.$$eval('a[href*="/p/"], a[href*="/reel/"]', (as) => [...new Set(as.map((a) => a.href))]);
  const fresh = links.slice(0, IG_POSTS_PER_PROFILE).filter((u) => !state.seen[u]);
  let n = 1;
  for (const u of fresh) {
    await page.goto(u, { waitUntil: 'domcontentloaded' });
    await pause();
    await capture(source, 'post', u, n++);
    try {
      if (source.kind !== 'instagram_stories') await pictures(items.at(-1)); // a private person's profile: only the screenshot
      state.seen[u] = runId;
    } catch (e) { // a picture did not open: read what there is, and open the post again next time
      const error = `${u}: ${e.message.split('\n')[0]}`; // the lines after the first can hold request headers with cookies
      problems.push({ source_id: source.id, error });
      console.log(`part ${source.id} ${error}`);
    }
  }
}

async function instagramStories(source) {
  const user = new URL(source.url).pathname.split('/').filter(Boolean)[0];
  await page.goto(`https://www.instagram.com/stories/${user}/`, { waitUntil: 'domcontentloaded' });
  await pause();
  // Instagram asks "view as <account>?" before playing stories.
  const view = page.getByRole('button', { name: /View story|Visualizza la storia|Guarda la storia/i });
  if (await view.count()) await view.first().click();
  for (let n = 1; n <= MAX_STORY_FRAMES; n++) {
    await page.waitForTimeout(1500);
    if (!page.url().includes('/stories/')) break; // no (more) stories
    await capture(source, 'story', page.url(), n);
    await page.keyboard.press('ArrowRight');
  }
  await instagram(source); // highlights and posts still matter
}

async function facebook(source) {
  await page.goto(source.url, { waitUntil: 'domcontentloaded' });
  await pause();
  if (await loginWall()) throw new Error('login wall / checkpoint');
  for (let n = 1; n <= FB_SCREENS_PER_PAGE; n++) {
    // Expand "See more"/"Altro…" so the whole post text is captured.
    for (const b of await page.getByRole('button', { name: /^(See more|Altro…|Mostra altro)$/ }).all()) await b.click().catch(() => {});
    await capture(source, 'screen', page.url(), n);
    await page.mouse.wheel(0, 950);
    await pause();
  }
}

async function web(source) {
  await page.goto(source.url, { waitUntil: 'domcontentloaded' });
  await pause();
  await capture(source, 'page', source.url, 1);
}

const handlers = { instagram, instagram_stories: instagramStories, facebook_page: facebook, facebook_group: facebook, web };

for (const s of sources) {
  const h = handlers[s.kind];
  if (!h || s.disabled) continue;
  try {
    await h(s);
    console.log(`ok   ${s.id}`);
  } catch (e) {
    problems.push({ source_id: s.id, error: String(e.message ?? e) });
    console.log(`FAIL ${s.id}: ${e.message}`);
  }
}

await ctx.close();
await fs.writeFile(path.join(runDir, 'items.json'), JSON.stringify(items, null, 2));
await fs.writeFile(path.join(runDir, 'problems.json'), JSON.stringify(problems, null, 2));
await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2));
console.log(`\n${items.length} captures, ${problems.length} problems → ${runDir}`);
// Exit 2 when Meta put up a wall: the runner turns this into a notification.
process.exit(problems.some((p) => /login wall|checkpoint/.test(p.error)) ? 2 : 0);
