// Cloudflare Worker that receives organizer submissions for the static site.
// Free plan only: Workers (100k requests/day) + one KV namespace + Turnstile.
//   POST /submit           public: { url, note?, email?, token } — Turnstile-checked, validated, rate-limited
//   GET  /pending          collector: Bearer ADMIN_TOKEN, returns pending submissions
//   POST /review           collector: Bearer ADMIN_TOKEN, { url, status: accepted|rejected|unsure, reason? }
//   POST /submit-event     public multipart: image × 1–10 (JPEG/PNG/WebP/PDF, ≤ 5 MB each, ≤ 20 MB in all), description?, contact, page?, token
//   GET  /events-pending   collector: list of submitted events (metadata only)
//   GET  /event-image/:id?n=0  collector: file n of the poster (meta.files lists them)
//   POST /event-review     collector: { id, status: approved|published|rejected|held, reason? } — the image is deleted
//                          on any final status; the contact is kept 30 days for questions, then expires.
// Secrets: TURNSTILE_SECRET, ADMIN_TOKEN. Vars: ALLOWED_ORIGIN. KV binding: SUBMISSIONS.
import { validatePageUrl } from './validate.js';

const MAX_PER_IP_PER_DAY = 5;
const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;
const MAX_FILES = 10;
// Magic bytes: only real JPEG, PNG or WebP files are stored, whatever the browser claims.
function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}
async function turnstileOk(env, token, ip) {
  const form = new FormData(); form.append('secret', env.TURNSTILE_SECRET); form.append('response', String(token ?? '')); form.append('remoteip', ip);
  return (await (await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })).json()).success === true;
}
async function underIpLimit(env, ip) {
  const key = `ip:${new Date().toISOString().slice(0, 10)}:${ip}`;
  const n = Number(await env.SUBMISSIONS.get(key) ?? 0);
  if (n >= MAX_PER_IP_PER_DAY) return false;
  await env.SUBMISSIONS.put(key, String(n + 1), { expirationTtl: 172800 });
  return true;
}
const emailOk = (s) => /^[^\s@]{1,64}@[^\s@]{1,100}\.[^\s@]{2,20}$/.test(s);
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // ALLOWED_ORIGIN may list several origins, comma-separated (github.io + custom domain).
    const origins = String(env.ALLOWED_ORIGIN).split(',').map((o) => o.trim());
    const origin = req.headers.get('origin') ?? '';
    const okOrigin = origins.includes(origin);
    const cors = { 'access-control-allow-origin': okOrigin ? origin : origins[0], 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname === '/submit' && req.method === 'POST') {
      if (!okOrigin) return json({ ok: false, error: 'origin' }, 403, cors);
      let body; try { body = await req.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400, cors); }
      const ip = req.headers.get('cf-connecting-ip') ?? '';
      // 1. Turnstile first, so bots never reach storage (KV writes are the scarce free resource: 1,000/day).
      if (!(await turnstileOk(env, body.token, ip))) return json({ ok: false, error: 'captcha' }, 400, cors);
      // 2. Strict link check.
      const v = validatePageUrl(body.url);
      if (!v.ok) return json({ ok: false, error: v.reason }, 400, cors);
      // 3. Rate limit per IP per day.
      // 4. Dedupe on the canonical URL.
      const key = `sub:${v.url}`;
      if (await env.SUBMISSIONS.get(key)) return json({ ok: true, duplicate: true }, 200, cors);
      if (!(await underIpLimit(env, ip))) return json({ ok: false, error: 'too_many' }, 429, cors);
      const email = String(body.email ?? '').trim().slice(0, 120);
      const rec = { url: v.url, kind: v.kind, note: String(body.note ?? '').slice(0, 500), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '', at: new Date().toISOString(), status: 'pending' };
      await env.SUBMISSIONS.put(key, JSON.stringify(rec));
      return json({ ok: true }, 200, cors);
    }

    if (url.pathname === '/submit-event' && req.method === 'POST') {
      if (!okOrigin) return json({ ok: false, error: 'origin' }, 403, cors);
      if (Number(req.headers.get('content-length') ?? 0) > MAX_TOTAL + 256 * 1024) return json({ ok: false, error: 'too_big' }, 413, cors);
      let form; try { form = await req.formData(); } catch { return json({ ok: false, error: 'bad_request' }, 400, cors); }
      const ip = req.headers.get('cf-connecting-ip') ?? '';
      if (!(await turnstileOk(env, form.get('token'), ip))) return json({ ok: false, error: 'captcha' }, 400, cors);
      const uploads = form.getAll('image').filter((f) => f && typeof f !== 'string');
      if (!uploads.length) return json({ ok: false, error: 'no_image' }, 400, cors);
      if (uploads.length > MAX_FILES) return json({ ok: false, error: 'too_many_files' }, 400, cors);
      const files = [];
      for (const f of uploads) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        if (bytes.length > MAX_FILE) return json({ ok: false, error: 'too_big' }, 413, cors);
        const type = imageType(bytes);
        if (!type) return json({ ok: false, error: 'not_image' }, 400, cors);
        files.push({ bytes, type });
      }
      if (files.reduce((n, f) => n + f.bytes.length, 0) > MAX_TOTAL) return json({ ok: false, error: 'too_big' }, 413, cors);
      const contact = String(form.get('contact') ?? '').trim();
      if (!emailOk(contact)) return json({ ok: false, error: 'contact' }, 400, cors);
      const page = form.get('page') ? validatePageUrl(form.get('page')) : null;
      if (page && !page.ok) return json({ ok: false, error: page.reason }, 400, cors);
      if (!(await underIpLimit(env, ip))) return json({ ok: false, error: 'too_many' }, 429, cors);
      const id = crypto.randomUUID();
      const meta = { id, type: files[0].type, size: files[0].bytes.length, files: files.map((f) => ({ type: f.type, size: f.bytes.length })), description: String(form.get('description') ?? '').slice(0, 1500), contact,
        page: page?.url ?? '', at: new Date().toISOString(), status: 'pending' };
      // Unreviewed submissions expire after 30 days anyway.
      for (const [n, f] of files.entries()) await env.SUBMISSIONS.put(n ? `img:${id}:${n}` : `img:${id}`, f.bytes, { expirationTtl: 30 * 86400 });
      await env.SUBMISSIONS.put(`evt:${id}`, JSON.stringify(meta), { expirationTtl: 30 * 86400 });
      return json({ ok: true }, 200, cors);
    }

    if (['/events-pending', '/event-review'].includes(url.pathname) || url.pathname.startsWith('/event-image/')) {
      if (!env.ADMIN_TOKEN || req.headers.get('authorization') !== `Bearer ${env.ADMIN_TOKEN}`) return json({ ok: false }, 401);
      if (url.pathname === '/events-pending') {
        const out = []; let cursor;
        do {
          const page = await env.SUBMISSIONS.list({ prefix: 'evt:', cursor });
          for (const k of page.keys) { const r = JSON.parse(await env.SUBMISSIONS.get(k.name) ?? 'null'); if (r && ['pending', 'held'].includes(r.status)) out.push(r); }
          cursor = page.list_complete ? undefined : page.cursor;
        } while (cursor);
        return json({ ok: true, events: out });
      }
      if (url.pathname.startsWith('/event-image/')) {
        const id = url.pathname.split('/').pop();
        const meta = JSON.parse(await env.SUBMISSIONS.get(`evt:${id}`) ?? 'null');
        const n = Math.max(0, Number(url.searchParams.get('n') ?? 0) | 0);
        const img = await env.SUBMISSIONS.get(n ? `img:${id}:${n}` : `img:${id}`, 'arrayBuffer');
        if (!meta || !img) return json({ ok: false, error: 'not_found' }, 404);
        return new Response(img, { headers: { 'content-type': meta.files?.[n]?.type ?? meta.type } });
      }
      if (req.method === 'POST') {
        const { id, status, reason } = await req.json();
        if (!['approved', 'published', 'rejected', 'held'].includes(status)) return json({ ok: false, error: 'status' }, 400);
        const meta = JSON.parse(await env.SUBMISSIONS.get(`evt:${id}`) ?? 'null');
        if (!meta) return json({ ok: false, error: 'not_found' }, 404);
        if (status !== 'held') for (let n = 0; n < (meta.files?.length ?? 1); n++) await env.SUBMISSIONS.delete(n ? `img:${id}:${n}` : `img:${id}`);
        await env.SUBMISSIONS.put(`evt:${id}`, JSON.stringify({ ...meta, status, reason: String(reason ?? '').slice(0, 300), reviewed_at: new Date().toISOString() }), { expiration: Math.max(Math.floor(Date.now() / 1000) + 120, Math.floor(Date.parse(meta.at) / 1000) + 30 * 86400) });
        return json({ ok: true });
      }
    }

    if (url.pathname === '/pending' || url.pathname === '/review') {
      if (!env.ADMIN_TOKEN || req.headers.get('authorization') !== `Bearer ${env.ADMIN_TOKEN}`) return json({ ok: false }, 401);
      if (url.pathname === '/pending' && req.method === 'GET') {
        const out = [];
        let cursor;
        do {
          const page = await env.SUBMISSIONS.list({ prefix: 'sub:', cursor });
          for (const k of page.keys) { const r = JSON.parse(await env.SUBMISSIONS.get(k.name) ?? 'null'); if (r && (r.status === 'pending' || url.searchParams.has('all'))) out.push(r); }
          cursor = page.list_complete ? undefined : page.cursor;
        } while (cursor);
        return json({ ok: true, submissions: out });
      }
      if (url.pathname === '/review' && req.method === 'POST') {
        const { url: u, status, reason } = await req.json();
        if (!['accepted', 'rejected', 'unsure'].includes(status)) return json({ ok: false, error: 'status' }, 400);
        const key = `sub:${u}`; const r = JSON.parse(await env.SUBMISSIONS.get(key) ?? 'null');
        if (!r) return json({ ok: false, error: 'not_found' }, 404);
        // Reviewed records drop the e-mail after 30 days.
        await env.SUBMISSIONS.put(key, JSON.stringify({ ...r, status, reason: String(reason ?? '').slice(0, 300), reviewed_at: new Date().toISOString() }), { expiration: Math.max(Math.floor(Date.now() / 1000) + 120, Math.floor(Date.parse(r.at) / 1000) + 30 * 86400) });
        return json({ ok: true });
      }
    }
    return json({ ok: false, error: 'not_found' }, 404, cors);
  },
};
