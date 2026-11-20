import { select, insert, patch, remove, json, clean, UUID_RE, readJson, originAllowed } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { TOOL, MAX_NEW, validateEntry, baseline, newFor, toClient } from '../lib/changelog.js';

/* Release notes for MKC Admin.
 *
 *   GET  /api/changelog              every published entry for your role (super admins: all, plus drafts)
 *   GET  /api/changelog?view=new     what's been published for your role since you last looked
 *   POST /api/changelog?action=seen  you've looked; stop showing those as new
 *   POST / PATCH / DELETE            super admins write entries
 */

const COLS = 'id,tool,published_at,kind,title,body,audience,ref,created_at,updated_at';

async function seenBaseline(session) {
  if (!session.personId) return baseline({});
  const [seen, person] = await Promise.all([
    select('core', 'changelog_seen', `select=seen_at&person_id=eq.${session.personId}&tool=eq.${TOOL}`),
    select('core', 'people', `select=created_at&id=eq.${session.personId}`)
  ]);
  return baseline({
    seenAt: seen && seen[0] && seen[0].seen_at,
    personCreatedAt: person && person[0] && person[0].created_at
  });
}

async function published(role, { everything = false } = {}) {
  const parts = [`select=${COLS}`, `tool=eq.${TOOL}`, 'published_at=not.is.null', 'order=published_at.desc', 'limit=500'];
  if (!everything) parts.push(`audience=ov.{${role}}`);
  return (await select('core', 'changelog', parts.join('&'))) || [];
}

async function listAll(session) {
  const editor = session.role === 'super_admin';
  const now = Date.now();
  const [rows, since, drafts] = await Promise.all([
    published(session.role, { everything: editor }),
    seenBaseline(session),
    editor
      ? select('core', 'changelog', `select=${COLS}&tool=eq.${TOOL}&published_at=is.null&order=created_at.desc`)
      : Promise.resolve([])
  ]);
  // Scheduled entries stay hidden from everyone but editors until their time comes.
  const visible = rows.filter((e) => editor || new Date(e.published_at).getTime() <= now);
  return json(200, {
    canEdit: editor,
    lastSeenAt: since.toISOString(),
    entries: visible.map((e) => toClient(e, { editor })),
    drafts: (drafts || []).map((e) => toClient(e, { editor: true }))
  });
}

async function listNew(session) {
  const [rows, since] = await Promise.all([published(session.role), seenBaseline(session)]);
  const fresh = newFor(rows, session.role, since);
  return json(200, {
    total: fresh.length,
    entries: fresh.slice(0, MAX_NEW).map((e) => toClient(e))
  });
}

async function markSeen(session) {
  if (!session.personId) return json(200, { ok: true });
  await insert('core', 'changelog_seen',
    { person_id: session.personId, tool: TOOL, seen_at: new Date().toISOString() },
    { onConflict: 'person_id,tool' });
  return json(200, { ok: true });
}

async function audit(session, action, entityId, detail) {
  try {
    await insert('core', 'audit_log', {
      actor_person_id: session.personId || null, tool: TOOL, action,
      entity: 'changelog', entity_id: entityId || null, detail: detail || {}
    });
  } catch (e) { console.error('changelog audit failed', e.message); }
}

async function create(body, session) {
  const { row, error } = validateEntry(body);
  if (error) return json(400, { error });
  const created = await insert('core', 'changelog', { ...row, tool: TOOL, created_by: session.personId || null });
  const entry = created && created[0];
  await audit(session, 'changelog.create', entry && entry.id, { title: row.title, published_at: row.published_at });
  return json(201, { entry: entry && toClient(entry, { editor: true }) });
}

async function update(body, session) {
  const id = clean(body.id, 64);
  if (!UUID_RE.test(id)) return json(400, { error: 'Bad id.' });
  const { row, error } = validateEntry(body, { partial: true });
  if (error) return json(400, { error });
  row.updated_at = new Date().toISOString();
  const updated = await patch('core', 'changelog', `id=eq.${id}&tool=eq.${TOOL}`, row);
  if (!updated || !updated[0]) return json(404, { error: 'That entry no longer exists.' });
  await audit(session, 'changelog.update', id, { fields: Object.keys(row).filter((k) => k !== 'updated_at') });
  return json(200, { entry: toClient(updated[0], { editor: true }) });
}

async function destroy(url, session) {
  const id = clean(url.searchParams.get('id'), 64);
  if (!UUID_RE.test(id)) return json(400, { error: 'Bad id.' });
  const gone = await remove('core', 'changelog', `id=eq.${id}&tool=eq.${TOOL}`);
  if (!gone || !gone[0]) return json(404, { error: 'That entry no longer exists.' });
  await audit(session, 'changelog.delete', id, { title: gone[0].title });
  return json(200, { ok: true });
}

async function handler(request) {
  let session;
  try { session = await requireSession(request); } catch (e) { return e; }
  const url = new URL(request.url);

  try {
    if (request.method === 'GET') {
      return url.searchParams.get('view') === 'new' ? await listNew(session) : await listAll(session);
    }

    if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });

    if (request.method === 'POST' && url.searchParams.get('action') === 'seen') return await markSeen(session);

    if (session.role !== 'super_admin') return json(403, { error: 'Only super admins can edit the changelog.' });

    if (request.method === 'DELETE') return await destroy(url, session);
    if (request.method === 'POST' || request.method === 'PATCH') {
      const { body, error } = await readJson(request, 20000);
      if (error) return error;
      return request.method === 'POST' ? await create(body, session) : await update(body, session);
    }
    return json(405, { error: 'Method not allowed.' });
  } catch (e) {
    console.error('changelog failed', e.message);
    return json(500, { error: 'The changelog couldn’t be loaded right now.' });
  }
}

export default { fetch: handler };
