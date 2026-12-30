// Visits every source once with the saved session and stores what a person would see:
// a screenshot plus the visible text of each new post, its pictures in full size (of an
// Instagram post that begins with a video, the cover), plus profile bios and Instagram
// stories. No DOM parsing beyond finding posts, their links and pictures, so Meta's markup
// changes rarely break it; the LLM reads screenshots and text.
//
//   node collector/collect.mjs [--only id1,id2] [--headed]
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { PROFILE_DIR, RAW_DIR, STATE_FILE, SOURCES, PAUSE_MS, IG_POSTS_PER_PROFILE, IG_PICTURES_PER_POST, FB_POSTS_PER_PAGE, FB_PICTURES_PER_POST, MAX_STORY_FRAMES } from './config.mjs';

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

const openBrowser = () => chromium.launchPersistentContext(PROFILE_DIR, { headless: !headed, viewport: { width: 1280, height: 1100 }, locale: 'it-IT', timezoneId: 'Europe/Rome' });
// Once in a while the browser does not start. Without a second try the whole day would be lost.
const ctx = await openBrowser().catch(async (e) => {
  console.log(`the browser did not start, trying once more: ${e.message}`);
  // A run that was cut off (the Mac shut down, Docker was closed) leaves its lock on the profile, and no later run could start. A fresh lock may be the login window.
  const lock = path.join(PROFILE_DIR, 'SingletonLock');
  const locked = await fs.lstat(lock).then((s) => s.mtimeMs, () => Date.now());
  if (Date.now() - locked > 12 * 3600_000) await fs.rm(lock);
  return openBrowser();
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
const items = []; // one entry per captured thing, read by extract.mjs
const problems = [];

async function capture(source, kind, url, n, post) { // post: the n-th one of a Facebook page, without its neighbours
  const shot = path.join(runDir, `${source.id}-${kind}-${n}.png`);
  await (post ?? page).screenshot({ path: shot, style: post && `[aria-posinset]:not([aria-posinset="${n}"]) { opacity: 0 }` });
  const text = (await (post ?? page.locator('body')).innerText()).slice(0, 6000);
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

async function savePicture(item, src) {
  const file = item.screenshot.replace(/\.png$/, `-${item.pictures.length + 1}.jpg`);
  await fs.writeFile(file, await (await ctx.request.get(src, { failOnStatusCode: true })).body());
  item.pictures.push(file);
}

// Something of a source could not be read: note it and go on with the rest.
function note(source_id, what, e) {
  const error = `${what}: ${e.message.split('\n')[0]}`; // the lines after the first can hold request headers with cookies
  problems.push({ source_id, error });
  console.log(`part ${source_id} ${error}`);
}

// A picture did not open: read what there is, and open the post again next time.
function readInPart(item, e) {
  item.part = true;
  note(item.source_id, item.url, e);
}

// Every picture of the open post, in full size: a programme often goes on over pictures 2, 3, 4…
// This browser cannot play most videos: a post that begins with one gives its cover, further videos are skipped.
async function pictures(item, cover) {
  item.pictures = [];
  const saved = new Set();
  for (let k = 1; k <= IG_PICTURES_PER_POST; k++) {
    // The picture on show: visible at its centre, its longer side 500 px or more (the previews of other posts are smaller).
    const src = (await page.evaluate(() => [...document.images].find((i) => {
      const r = i.getBoundingClientRect();
      return Math.max(r.width, r.height) >= 500 && document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2).includes(i);
    })?.currentSrc)) || (k === 1 && cover);
    if (src && !saved.has(src)) {
      saved.add(src);
      await savePicture(item, src);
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
  const covers = await page.$$eval('a[href*="/p/"], a[href*="/reel/"]', (as) => Object.fromEntries(as.map((a) => [a.href, a.querySelector('img')?.currentSrc])));
  const fresh = Object.keys(covers).slice(0, IG_POSTS_PER_PROFILE).filter((u) => !state.seen[u]);
  let n = 1;
  for (const u of fresh) {
    await page.goto(u, { waitUntil: 'domcontentloaded' });
    await pause();
    await capture(source, 'post', u, n++);
    state.seen[u] = runId; // for this run only (two profiles can share a post): extract.mjs saves the list once the post is read
    try {
      await page.locator('time').first().waitFor({ timeout: 10_000 }); // every post shows its date; a page without one is a login wall or an error
      if (source.kind !== 'instagram_stories') await pictures(items.at(-1), covers[u]); // a private person's profile: only the screenshot
    } catch (e) { readInPart(items.at(-1), e); }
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

// The address without Facebook's tracking parameters.
function cleanUrl(href) {
  const u = new URL(href, page.url());
  for (const k of [...u.searchParams.keys()]) if (!['story_fbid', 'id', 'fbid', 'set', 'v'].includes(k)) u.searchParams.delete(k);
  return u.href;
}

// This browser cannot play most videos, and Facebook then puts an error in place of the cover. While the file does not arrive, the cover stays.
const FB_VIDEO_FILES = /^https:\/\/video[^/]*\.fbcdn\.net\//;

async function facebook(source) {
  const posters = []; // opened after the last post: coming back to the feed would start it again
  try {
    await page.route(FB_VIDEO_FILES, () => {});
    await page.goto(source.url, { waitUntil: 'domcontentloaded' });
    await pause();
    if (await loginWall()) throw new Error('login wall / checkpoint');
    for (let n = 1; n <= FB_POSTS_PER_PAGE; n++) {
      const post = page.locator(`[role="main"] [aria-posinset="${n}"]`).first();
      if (!(await post.count())) await page.mouse.wheel(0, 5000); // more posts load at the end of the page
      if (!(await post.waitFor({ state: 'attached', timeout: 15_000 }).then(() => true, () => false))) {
        if (n > 1) { console.log(`     ${source.id}: ${n - 1} posts on the page`); break; }
        await capture(source, 'screen', source.url, 1);
        throw new Error('no posts found, only the screen is kept');
      }
      try {
        const links = await facebookPost(source, post, n);
        if (links.length) posters.push([items.at(-1), links]);
      } catch (e) { note(source.id, `post ${n}`, e); }
    }
  } finally {
    await page.unroute(FB_VIDEO_FILES);
    for (const [item, links] of posters) {
      item.pictures = [];
      try { await facebookPictures(item, links); } catch (e) { readInPart(item, e); }
    }
  }
}

// Captures one post of the feed, unless it is known. Returns the links of its pictures that are worth opening.
async function facebookPost(source, post, n) {
  await post.scrollIntoViewIfNeeded();
  // The bars that stay on top would cover the post.
  await page.evaluate(() => { for (const e of document.querySelectorAll('body *')) if (/fixed|sticky/.test(getComputedStyle(e).position)) e.style.display = 'none'; });
  await page.waitForTimeout(800 + Math.random() * 1200);
  // Only under the pointer does a post's time stamp get its address, and a tooltip with the exact date. The first stamp is the post's own, a second one belongs to what it shares.
  let url = source.url, date = '';
  const stamp = await post.locator('a[href^="?"]:visible, a[href*="/posts/"]:visible, a[href*="/permalink/"]:visible, a[href*="story_fbid="]:visible').first().elementHandle({ timeout: 2000 }).catch(() => null);
  if (stamp) {
    const tooltip = page.locator('[role="tooltip"]').first();
    await stamp.hover({ timeout: 5000 }).catch(() => {});
    date = await tooltip.textContent({ timeout: 3000 }).catch(() => '');
    const href = await stamp.getAttribute('href');
    if (!href.startsWith('?')) url = cleanUrl(href);
    await page.mouse.move(0, 0);
    await tooltip.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  }
  const photos = await post.locator('a[href^="/photo/?fbid="], a[href^="https://www.facebook.com/photo/?fbid="]').evaluateAll((as) => as.map((a) => ({ href: a.href, alt: a.querySelector('img')?.alt })));
  // state.json knows a post by its number; a page's post has none (its address, …/posts/pfbid…, changes), but its date and first picture stay.
  const id = /\/(posts|permalink|videos|reel)\/\d/.test(url) ? url : date && [source.id, date, photos[0]?.href.match(/fbid=[^&]+/)[0]].filter(Boolean).join(' ');
  if (id && state.seen[id]) return [];
  for (const name of [/^(See original|Vedi originale)$/, /^(See more|Altro…|Mostra altro)$/]) for (const b of await post.getByRole('button', { name }).elementHandles()) await b.click({ timeout: 2000 }).catch(() => {});
  await pause(); // the opened text may still be on its way
  await capture(source, 'post', url, n, post);
  const item = items.at(-1);
  item.text = `${date}\n${item.text}`;
  if (id) { item.id = id; state.seen[id] = runId; } // for this run only, as above
  return photos.filter((p) => mayBePoster(p.alt)).map((p) => p.href);
}

// Facebook describes pictures by itself ("May be an image of 2 people"): without a word about text it is a photo, not a poster.
const mayBePoster = (alt) => !/^(May be|Può essere|Potrebbe essere)/.test(alt) || /text|testo/i.test(alt);

// The pictures of a post in full size: on the page they are too small to read a programme.
async function facebookPictures(item, links) {
  const several = links.find((l) => l.includes('set=pcb.')); // a post with several pictures: "Next" goes through them; anywhere else it goes on to other posts
  for (const link of several ? [several] : links) {
    await page.goto(cleanUrl(link), { waitUntil: 'domcontentloaded' });
    await pause();
    const saved = new Set();
    for (let k = 1, src; k <= FB_PICTURES_PER_POST; k++) {
      // The picture on show, once it is no longer the one before; a video among the pictures has none.
      const shown = await page.waitForFunction((old) => {
        const i = document.querySelector('img[data-visualcompletion="media-vc-image"]');
        return i ? i.currentSrc && i.currentSrc !== old && { src: i.currentSrc, alt: i.alt } : document.querySelector('video') && {};
      }, src, { timeout: 10_000 }).then((h) => h.jsonValue());
      if (shown.src) {
        src = shown.src;
        if (saved.has(src)) break; // back at the first one
        saved.add(src);
        if (mayBePoster(shown.alt)) await savePicture(item, src);
      }
      const next = page.getByRole('button', { name: /^(Next photo|Foto successiva)$/ });
      if (!several || !(await next.count())) break;
      await next.first().click({ timeout: 5000 });
      await page.waitForTimeout(1000 + Math.random() * 1500);
    }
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
console.log(`\n${items.length} captures, ${problems.length} problems → ${runDir}`);
// Exit 2 when Meta put up a wall: the runner turns this into a notification.
process.exit(problems.some((p) => /login wall|checkpoint/.test(p.error)) ? 2 : 0);
