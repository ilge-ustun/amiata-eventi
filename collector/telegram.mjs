// Telegram messages to the owner. Setup: create a bot with @BotFather, put its token in docker/.env as
// AMIATA_TELEGRAM_TOKEN, then send any message to the bot once: the chat is found by itself and remembered.
//   node collector/telegram.mjs "text"     send one message
//   node collector/telegram.mjs --digest   morning summary of what waits for the owner (sent only if something does)
//   node collector/telegram.mjs --test     check the setup
// AMIATA_TELEGRAM (an old full sendMessage URL with chat_id) still works.
import fs from 'node:fs/promises';
import path from 'node:path';
import { HOME, RAW_DIR } from './config.mjs';

const TOKEN = process.env.AMIATA_TELEGRAM_TOKEN;
const CHAT_FILE = path.join(HOME, 'telegram-chat');
const hide = (m) => [TOKEN, process.env.AMIATA_TELEGRAM].filter(Boolean).reduce((t, v) => t.split(v).join('***'), String(m)).replace(/bot\d+:[\w-]+/g, 'bot***');
const when = (d) => { if (!d) return '?'; const t = new Date(d.length > 10 ? d : `${d}T12:00`); if (isNaN(t)) return d; const o = { day: 'numeric', month: 'long', timeZone: 'Europe/Rome' }; return t.toLocaleDateString('ru-RU', o) + (d.length > 10 ? `, ${d.slice(11, 16)}` : ''); };
const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return d; } };

async function chatId() {
  const saved = (await fs.readFile(CHAT_FILE, 'utf8').catch(() => '')).trim();
  if (saved) return saved;
  const r = await (await fetch(`https://api.telegram.org/bot${TOKEN}/getUpdates`)).json();
  const id = r.result?.map((u) => u.message?.chat?.id).filter(Boolean).at(-1);
  if (!id) throw new Error('no chat yet: send any message to your bot in Telegram, then try again');
  await fs.writeFile(CHAT_FILE, String(id));
  return String(id);
}
export async function send(text) {
  const body = { text: text.slice(0, 4000), disable_web_page_preview: true };
  let url = /^https:\/\//.test(process.env.AMIATA_TELEGRAM ?? '') ? process.env.AMIATA_TELEGRAM : null;
  if (TOKEN) { url = `https://api.telegram.org/bot${TOKEN}/sendMessage`; body.chat_id = await chatId(); }
  if (!url) return false;
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`Telegram HTTP ${r.status}`);
  return true;
}

const PROBLEM = { 'place outside Amiata or unknown': 'место вне Амиаты или неизвестно', 'date guessed': 'дата угадана', 'bad date': 'неверная дата', 'end before start': 'конец раньше начала', 'too far ahead': 'слишком далеко в будущем', 'relative date without post date': '«завтра/в субботу» без даты поста', 'ongoing without dates': 'идёт сейчас, даты неизвестны' };
const problem = (p) => (p.startsWith('low confidence') ? `бот не уверен (${p.split(' ').pop()})` : PROBLEM[p] ?? p);
async function digest() {
  const out = [];
  const held = path.join(HOME, 'submitted-held');
  const posters = [];
  for (const f of await fs.readdir(held).catch(() => [])) {
    if (!f.endsWith('.json')) continue;
    const h = await readJson(path.join(held, f), {});
    const ev = (h.candidates ?? []).map((c) => `${when(c.start)} · ${c.place ?? ''} · ${c.title_it}`).join('; ') || '—';
    posters.push(`• ${ev}\n  ${h.reason ?? ''} [${f.slice(0, 8)}]`);
  }
  if (posters.length) out.push(`📮 Афиши из формы ждут решения (${posters.length}):\n${posters.join('\n')}`);
  const runs = (await fs.readdir(RAW_DIR).catch(() => [])).sort();
  const last = runs.at(-1);
  const all = last ? await readJson(path.join(RAW_DIR, last, 'held-dates.json'), []) : [];
  const skipped = all.filter((h) => h.problem !== 'place outside Amiata or unknown');
  const away = all.length - skipped.length;
  const seen = new Set();
  const lines = skipped.filter((h) => { const k = `${h.title}|${h.start}`; return !seen.has(k) && seen.add(k); })
    .map((h) => `• ${when(h.start)} · ${h.place ?? h.village} · ${h.title}\n  ${problem(h.problem)}${h.source ? ` — ${h.source}` : ''}`);
  if (lines.length) out.push(`⏸ Не опубликованы в утреннем сборе (${lines.length}):\n${lines.join('\n')}${away ? `\n(ещё ${away} вне Амиаты пропущены без вопросов)` : ''}`);
  const disc = (await readJson(path.join(HOME, 'discover.json'), { waiting: [] })).waiting;
  if (disc.length) out.push(`🔎 Новые страницы ждут решения (${disc.length}):\n${disc.map((w) => `• ${w.name ?? ''} — ${w.url}\n  ${w.verdict}: ${w.reason}`).join('\n')}`);
  const unsure = (await fs.readFile(path.join(HOME, 'review-unsure.txt'), 'utf8').catch(() => '')).trim();
  if (unsure) out.push(`❓ Страницы из формы под вопросом:\n${unsure.split('\n').map((u) => `• ${u}`).join('\n')}`);
  if (!out.length) { console.log('telegram: nothing waits'); return; }
  const sent = await send(`Amiata eventi — на проверку\n\n${out.join('\n\n')}\n\nОтветьте в чате проекта: «опубликуй …», «не надо», «добавь страницу».`);
  console.log(sent ? 'telegram: digest sent' : 'telegram: not configured, digest not sent');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = process.argv[2];
  try {
    if (arg === '--digest') await digest();
    else if (arg === '--test') console.log((await send('Amiata eventi: Telegram collegato ✔')) ? 'telegram: ok' : 'telegram: not configured');
    else if (arg) await send(arg);
  } catch (e) { console.log(`telegram: ${hide(e.message)}`); process.exitCode = 1; }
}
