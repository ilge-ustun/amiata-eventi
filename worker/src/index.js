// Cloudflare Worker that receives organizer submissions for the static site.
// Free plan only: Workers (100k requests/day) + one KV namespace + Turnstile.
//   POST /submit           public: { url, note?, email?, token } — Turnstile-checked, validated, rate-limited
//   GET  /pending          collector: Bearer ADMIN_TOKEN, returns pending submissions
//   POST /review           collector: Bearer ADMIN_TOKEN, { url, status: accepted|rejected|unsure, reason? }
// Secrets: TURNSTILE_SECRET, ADMIN_TOKEN. Vars: ALLOWED_ORIGIN. KV binding: SUBMISSIONS.
import { validatePageUrl } from './validate.js';

const MAX_PER_IP_PER_DAY = 5;
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = { 'access-control-allow-origin': env.ALLOWED_ORIGIN, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname === '/submit' && req.method === 'POST') {
      if (req.headers.get('origin') !== env.ALLOWED_ORIGIN) return json({ ok: false, error: 'origin' }, 403, cors);
      let body; try { body = await req.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400, cors); }
      const ip = req.headers.get('cf-connecting-ip') ?? '';
      // 1. Turnstile first, so bots never reach storage (KV writes are the scarce free resource: 1,000/day).
      const form = new FormData(); form.append('secret', env.TURNSTILE_SECRET); form.append('response', String(body.token ?? '')); form.append('remoteip', ip);
      const ts = await (await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })).json();
      if (!ts.success) return json({ ok: false, error: 'captcha' }, 400, cors);
      // 2. Strict link check.
      const v = validatePageUrl(body.url);
      if (!v.ok) return json({ ok: false, error: v.reason }, 400, cors);
      // 3. Rate limit per IP per day.
      const day = new Date().toISOString().slice(0, 10);
      const ipKey = `ip:${day}:${ip}`;
      const n = Number(await env.SUBMISSIONS.get(ipKey) ?? 0);
      if (n >= MAX_PER_IP_PER_DAY) return json({ ok: false, error: 'too_many' }, 429, cors);
      // 4. Dedupe on the canonical URL.
      const key = `sub:${v.url}`;
      if (await env.SUBMISSIONS.get(key)) return json({ ok: true, duplicate: true }, 200, cors);
      const email = String(body.email ?? '').trim().slice(0, 120);
      const rec = { url: v.url, kind: v.kind, note: String(body.note ?? '').slice(0, 500), email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '', at: new Date().toISOString(), status: 'pending' };
      await env.SUBMISSIONS.put(key, JSON.stringify(rec));
      await env.SUBMISSIONS.put(ipKey, String(n + 1), { expirationTtl: 172800 });
      return json({ ok: true }, 200, cors);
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
        await env.SUBMISSIONS.put(key, JSON.stringify({ ...r, status, reason: String(reason ?? '').slice(0, 300), reviewed_at: new Date().toISOString() }), status === 'unsure' ? {} : { expirationTtl: 30 * 86400 });
        return json({ ok: true });
      }
    }
    return json({ ok: false, error: 'not_found' }, 404, cors);
  },
};
