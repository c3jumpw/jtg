# MKC Admin — working notes

**Keep the changelog current.** Every change that ships to this tool (anything under `mkc/admin/`
that reaches `main`) gets a `core.changelog` row in the MKC-Admin Supabase project
(`symbmscaajjmgywbifhv`). People see it in What's New the next time they sign in, so:

- Write the title and body for the people affected — what changed and what it means for them — not a commit message.
- `audience`: only the roles it actually affects (`super_admin`, `admin`, `rep`). Admin-only screens never go to reps.
- `kind`: `new`, `improved`, `fixed`, `security` or `notice`. `ref`: the commit sha.
- Set `published_at` to when the deploy is live; leave it null (draft) if the change isn't live yet.
- Internal refactors with no visible effect don't need an entry.

See SETUP.md → "Changelog and What's New" for the SQL.

**Addresses.** Production is admin.mkcworkspace.com and passport.mkcworkspace.com. Sign-in links follow the
host the person used (`lib/site.js`); add new hostnames there, never trust the Host header outside that list.

**Tests:** `node --test lib/changelog.test.js lib/google.test.js`
