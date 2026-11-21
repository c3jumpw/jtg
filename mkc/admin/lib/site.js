/* Which address to put in sign-in links and redirects.
 *
 * The admin answers on several hostnames (admin. and passport.mkcworkspace.com,
 * plus the old jtgworkspace.com names while they redirect). A sign-in link has
 * to come back to the hostname the person asked from, or the session cookie is
 * set on one host and the app is opened on another.
 *
 * The request's own host is used only when it is one of ours; anything else
 * (a preview URL, a forged Host header) falls back to SITE_URL, so a link can
 * never be pointed at someone else's domain. */

export const DEFAULT_SITE_URL = 'https://admin.mkcworkspace.com';

export const KNOWN_HOSTS = [
  'admin.mkcworkspace.com',
  'passport.mkcworkspace.com',
  // Old addresses. vercel.json forwards them to the new ones before any function runs,
  // so these only matter if that redirect is ever removed.
  'mkc.jtgworkspace.com',
  'mkc-passport.jtgworkspace.com'
];

function allowedHosts() {
  const extra = (process.env.SITE_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return new Set([...KNOWN_HOSTS, ...extra]);
}

export function requestHost(request) {
  let host = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
  if (!host) { try { host = new URL(request.url).host; } catch { host = ''; } }
  return host.split(',')[0].trim().toLowerCase();
}

export function siteUrl(request) {
  const host = request ? requestHost(request) : '';
  if (host && allowedHosts().has(host)) return `https://${host}`;
  return (process.env.SITE_URL || DEFAULT_SITE_URL).replace(/\/$/, '');
}
