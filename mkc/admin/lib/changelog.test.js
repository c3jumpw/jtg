import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEntry, baseline, newFor, appliesTo, toClient } from './changelog.js';
import { siteUrl, DEFAULT_SITE_URL } from './site.js';

const entry = (over) => ({
  id: 'x', kind: 'new', title: 't', body: '', audience: ['super_admin', 'admin', 'rep'],
  published_at: '2026-11-20T10:00:00Z', ...over
});

test('a complete entry validates and audience comes back in a stable order', () => {
  const { row, error } = validateEntry({ title: ' Hello ', body: 'Line 1\r\nLine 2', kind: 'fixed', audience: ['rep', 'admin'], publishedAt: '2026-11-20T10:00:00Z', ref: 'abc123' });
  assert.equal(error, undefined);
  assert.equal(row.title, 'Hello');
  assert.equal(row.body, 'Line 1\nLine 2');
  assert.deepEqual(row.audience, ['admin', 'rep']);
  assert.equal(row.published_at, '2026-11-20T10:00:00.000Z');
});

test('missing title, empty audience, unknown kind or role, and bad dates are refused', () => {
  assert.ok(validateEntry({ title: '', audience: ['rep'] }).error);
  assert.ok(validateEntry({ title: 'x', audience: [] }).error);
  assert.ok(validateEntry({ title: 'x', audience: ['rep'], kind: 'party' }).error);
  assert.ok(validateEntry({ title: 'x', audience: ['owner'] }).error);
  assert.ok(validateEntry({ title: 'x', audience: ['rep'], publishedAt: 'not a date' }).error);
  assert.ok(validateEntry({ title: 'x'.repeat(141), audience: ['rep'] }).error);
});

test('no publish date means draft', () => {
  assert.equal(validateEntry({ title: 'x', audience: ['rep'], publishedAt: null }).row.published_at, null);
});

test('partial updates only touch the fields sent', () => {
  const { row } = validateEntry({ title: 'Renamed' }, { partial: true });
  assert.deepEqual(Object.keys(row), ['title']);
});

test('baseline: last seen wins, then join date, else nothing is new', () => {
  const now = new Date('2026-11-20T12:00:00Z');
  assert.equal(baseline({ seenAt: '2026-11-01T00:00:00Z', personCreatedAt: '2026-09-01T00:00:00Z' }, now).toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(baseline({ personCreatedAt: '2026-09-01T00:00:00Z' }, now).toISOString(), '2026-09-01T00:00:00.000Z');
  assert.equal(baseline({}, now).toISOString(), now.toISOString());
});

test('What’s New shows only published entries for the role, after the baseline, newest first, none from the future', () => {
  const now = new Date('2026-11-20T12:00:00Z');
  const since = new Date('2026-11-10T00:00:00Z');
  const rows = [
    entry({ id: 'old', published_at: '2026-11-01T00:00:00Z' }),
    entry({ id: 'admins-only', published_at: '2026-11-15T00:00:00Z', audience: ['super_admin', 'admin'] }),
    entry({ id: 'a', published_at: '2026-11-12T00:00:00Z' }),
    entry({ id: 'b', published_at: '2026-11-18T00:00:00Z' }),
    entry({ id: 'draft', published_at: null }),
    entry({ id: 'scheduled', published_at: '2026-12-01T00:00:00Z' })
  ];
  assert.deepEqual(newFor(rows, 'rep', since, now).map((e) => e.id), ['b', 'a']);
  assert.deepEqual(newFor(rows, 'admin', since, now).map((e) => e.id), ['b', 'admins-only', 'a']);
});

test('appliesTo and toClient keep editor-only fields from everyone else', () => {
  assert.equal(appliesTo(entry({ audience: ['admin'] }), 'rep'), false);
  assert.equal('audience' in toClient(entry()), false);
  assert.deepEqual(toClient(entry({ ref: 'abc' }), { editor: true }).audience, ['super_admin', 'admin', 'rep']);
});

const reqFor = (host) => new Request(`https://${host}/api/auth-request`, { headers: { host } });

test('sign-in links return to the address the person used when it is ours', () => {
  delete process.env.SITE_URL;
  assert.equal(siteUrl(reqFor('passport.mkcworkspace.com')), 'https://passport.mkcworkspace.com');
  assert.equal(siteUrl(reqFor('admin.mkcworkspace.com')), 'https://admin.mkcworkspace.com');
});

test('a foreign or preview host can never become the link address', () => {
  process.env.SITE_URL = 'https://passport.mkcworkspace.com/';
  assert.equal(siteUrl(reqFor('evil.example.com')), 'https://passport.mkcworkspace.com');
  assert.equal(siteUrl(reqFor('mkc-admin-abc123-c3-jumpw.vercel.app')), 'https://passport.mkcworkspace.com');
  // Retired domain: no longer ours, so it can't be a link address either.
  assert.equal(siteUrl(reqFor('mkc.jtgworkspace.com')), 'https://passport.mkcworkspace.com');
  delete process.env.SITE_URL;
  assert.equal(siteUrl(reqFor('evil.example.com')), DEFAULT_SITE_URL);
});
