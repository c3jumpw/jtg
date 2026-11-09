/* Sends what a visitor just did to the MKC CRM, which records it in ClickUp
 * (finds or creates the person, fills the CRM's fields, logs the activity)
 * and tags them in Systeme.io (Jump Tech Group sub-account, "<BRAND> · <Action>").
 *
 * The same file is copied into every JTG site that has a form; keep the
 * copies identical. The CRM side is jtg-tools/api/lead-activity.ts, which also
 * lists the valid brands and actions (GET ?catalog=1).
 *
 * Call it only after the form has done its own job (saved, emailed). It is
 * best effort: it never throws and never fails the visitor's request.
 *
 * Env: CRM_SHARED_SECRET  required; equals INTAKE_SECRET on jtg-tools-mkc-crm
 *      CRM_ACTIVITY_URL   optional; defaults to the CRM's production URL */

const DEFAULT_URL = 'https://jtg-tools-mkc-crm.vercel.app/api/lead-activity';

/* Keep the function alive until `promise` settles without making the visitor
 * wait: Vercel's waitUntil (the mechanism behind @vercel/functions), with a
 * plain await as the fallback where it isn't available. */
export function inBackground(promise) {
  const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(promise);
    return Promise.resolve();
  }
  return promise;
}

export async function sendActivity(activity, env = process.env, fetchImpl = fetch) {
  const secret = (env.CRM_SHARED_SECRET || '').trim();
  if (!secret) return { ok: false, error: 'CRM_SHARED_SECRET is not set.' };
  const url = env.CRM_ACTIVITY_URL || DEFAULT_URL;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Form-Secret': secret },
      body: JSON.stringify(activity),
      signal: ctrl.signal
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 502) return { ok: false, error: j.error || `CRM returned ${res.status}` };
    return { ...j, ok: Boolean(j.ok) };
  } catch (e) {
    return { ok: false, error: e && e.name === 'AbortError' ? 'CRM did not answer within 25s' : `CRM request failed: ${e && e.message}` };
  } finally {
    clearTimeout(timer);
  }
}

/* Short summary of a CRM answer for logs and stored records. */
export function crmSummary(r) {
  return {
    ok: Boolean(r && r.ok),
    tag: (r && r.tag) || null,
    clickup: r && r.crm ? (r.crm.ok ? `${r.crm.action} ${r.crm.entryType} ${r.crm.entryId}` : `error: ${r.crm.error}`) : null,
    systeme: r && r.systeme ? (r.systeme.ok ? `tagged contact ${r.systeme.contactId}` : `error: ${r.systeme.error}`) : null,
    error: (r && r.error) || null
  };
}

/* The usual call: send in the background, log anything that went wrong, and
 * optionally hand the answer to `onResult` (e.g. to store it on a record). */
export function recordActivity(activity, { env = process.env, onResult } = {}) {
  const work = sendActivity(activity, env).then(async (r) => {
    const s = crmSummary(r);
    if (!s.ok) console.error('crm activity issue', activity.ref, JSON.stringify(s));
    if (onResult) {
      try { await onResult(r, s); } catch (e) { console.error('crm activity result handler failed', activity.ref, e && e.message); }
    }
    return r;
  });
  return inBackground(work);
}

/* "Ada Lovelace" -> { firstName: 'Ada', lastName: 'Lovelace' } */
export function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  return { firstName: parts.shift() || '', lastName: parts.join(' ') };
}
