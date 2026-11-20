/* Rules for changelog entries, kept apart from the HTTP handler so they can be tested. */

import { clean } from './core.js';

export const TOOL = 'mkc-admin';
export const KINDS = ['new', 'improved', 'fixed', 'security', 'notice'];
export const ROLES = ['super_admin', 'admin', 'rep'];
export const MAX_NEW = 10; // most entries the What's New popup will carry

/** Turn an editor's input into a row, or return { error }. `partial` allows updates that omit fields. */
export function validateEntry(input, { partial = false } = {}) {
  const b = input || {};
  const row = {};

  if (!partial || b.title !== undefined) {
    const title = clean(b.title, 200);
    if (!title) return { error: 'Give the entry a title.' };
    if (title.length > 140) return { error: 'Keep the title under 140 characters.' };
    row.title = title;
  }
  if (!partial || b.body !== undefined) {
    const body = typeof b.body === 'string' ? b.body.replace(/\r\n/g, '\n').trim() : '';
    if (body.length > 4000) return { error: 'Keep the description under 4,000 characters.' };
    row.body = body;
  }
  if (!partial || b.kind !== undefined) {
    const kind = clean(b.kind, 20).toLowerCase() || 'new';
    if (!KINDS.includes(kind)) return { error: 'Unknown entry type.' };
    row.kind = kind;
  }
  if (!partial || b.audience !== undefined) {
    const aud = Array.isArray(b.audience) ? [...new Set(b.audience.map((r) => clean(r, 20)))] : [];
    if (aud.length === 0) return { error: 'Choose at least one role who should see this.' };
    if (aud.some((r) => !ROLES.includes(r))) return { error: 'Unknown role.' };
    row.audience = ROLES.filter((r) => aud.includes(r)); // stable order
  }
  if (!partial || b.publishedAt !== undefined) {
    if (b.publishedAt === null || b.publishedAt === '' || b.publishedAt === undefined) {
      row.published_at = null; // draft
    } else {
      const t = new Date(b.publishedAt);
      if (Number.isNaN(t.getTime())) return { error: 'That publish date isn’t valid.' };
      row.published_at = t.toISOString();
    }
  }
  if (!partial || b.ref !== undefined) {
    row.ref = clean(b.ref, 200) || null;
  }
  return { row };
}

/** The moment after which entries count as new for this person. */
export function baseline({ seenAt, personCreatedAt }, now = new Date()) {
  if (seenAt) return new Date(seenAt);
  if (personCreatedAt) return new Date(personCreatedAt); // joined after older changes; don't replay them
  return now; // unknown person: nothing is "new"
}

/** Does this entry apply to this role? Super admins see everything on the page, but
 *  What's New only shows them entries addressed to super admins. */
export function appliesTo(entry, role) {
  return Array.isArray(entry.audience) && entry.audience.includes(role);
}

/** Entries the popup should show: published, after the baseline, not in the future, for this role. */
export function newFor(entries, role, since, now = new Date()) {
  const s = since.getTime(), n = now.getTime();
  return entries
    .filter((e) => e.published_at && appliesTo(e, role))
    .filter((e) => { const t = new Date(e.published_at).getTime(); return t > s && t <= n; })
    .sort((a, b) => new Date(b.published_at) - new Date(a.published_at));
}

/** Shape a DB row for the browser. Audience and ref are only useful to editors. */
export function toClient(e, { editor = false } = {}) {
  const out = { id: e.id, kind: e.kind, title: e.title, body: e.body, publishedAt: e.published_at };
  if (editor) Object.assign(out, { audience: e.audience, ref: e.ref, createdAt: e.created_at, updatedAt: e.updated_at });
  return out;
}
