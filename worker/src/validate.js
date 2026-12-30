// Strict check of a page link submitted by an organizer. Shared by the Worker (at submit time)
// and the collector (before opening the page). Returns { ok, url, kind, reason }.
// Only exact Instagram/Facebook hosts over https, only profile/page/group paths, no look-alike
// domains, no shorteners, no credentials or ports. The canonical URL is used for dedupe.

const IG_HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
const FB_HOSTS = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com']);
const IG_RESERVED = new Set(['p', 'reel', 'reels', 'tv', 'explore', 'stories', 'accounts', 'direct', 'about', 'legal', 'developer', 'privacy']);
const FB_RESERVED = new Set(['login', 'sharer', 'share', 'watch', 'marketplace', 'events', 'gaming', 'help', 'policies', 'privacy', 'settings', 'photo', 'photos', 'story.php', 'permalink.php', 'l.php', 'dialog', 'plugins', 'hashtag', 'search', 'reel', 'reels']);

export function validatePageUrl(input) {
  const raw = String(input ?? '').trim();
  if (!raw || raw.length > 300) return { ok: false, reason: 'empty_or_long' };
  let u;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'not_a_url' }; }
  if (u.protocol !== 'https:') return { ok: false, reason: 'not_https' };
  if (u.username || u.password || u.port) return { ok: false, reason: 'bad_url' };
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);

  if (IG_HOSTS.has(host)) {
    if (parts.length !== 1) return { ok: false, reason: 'ig_not_profile' };
    const h = parts[0].toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(h) || IG_RESERVED.has(h)) return { ok: false, reason: 'ig_not_profile' };
    return { ok: true, kind: 'instagram', url: `https://www.instagram.com/${h}/` };
  }
  if (FB_HOSTS.has(host)) {
    if (parts[0] === 'profile.php' && parts.length === 1) {
      const id = u.searchParams.get('id');
      if (id && /^\d{5,20}$/.test(id)) return { ok: true, kind: 'facebook', url: `https://www.facebook.com/profile.php?id=${id}` };
      return { ok: false, reason: 'fb_not_page' };
    }
    if (parts[0] === 'groups' && parts.length === 2 && /^[A-Za-z0-9.\-_]{1,100}$/.test(parts[1]))
      return { ok: true, kind: 'facebook', url: `https://www.facebook.com/groups/${parts[1].toLowerCase()}/` };
    if (parts[0] === 'people' && parts.length === 3 && /^\d{5,20}$/.test(parts[2]))
      return { ok: true, kind: 'facebook', url: `https://www.facebook.com/profile.php?id=${parts[2]}` };
    if (parts.length === 1 && /^[A-Za-z0-9.\-]{3,80}$/.test(parts[0]) && !FB_RESERVED.has(parts[0].toLowerCase()))
      return { ok: true, kind: 'facebook', url: `https://www.facebook.com/${parts[0].toLowerCase()}/` };
    return { ok: false, reason: 'fb_not_page' };
  }
  return { ok: false, reason: 'not_instagram_or_facebook' };
}
