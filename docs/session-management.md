# Concurrent logins and admin return paths

The portal stores Express sessions in PostgreSQL when `DB_DRIVER=postgres` or
when `DATABASE_URL` is set without an explicit driver. This keeps independent
student and admin sessions available across simultaneous requests and Render
restarts. Local development without PostgreSQL continues to use SQLite.

The PostgreSQL store uses a small connection pool (`SESSION_PG_POOL_MAX`, default
2) and the private `tlmps_private.sessions` table. On startup, the app creates
the schema/table if needed, enables row-level security, and revokes access from
public API roles. Session data stays server-side; the browser cookie contains
only that browser's session identifier.

Previously, production sessions were written to `data/sessions.sqlite`, which
is outside Render's persistent disk mount. Concurrent session writes also used
SQLite without its intended WAL option because the option name did not match
the store's API. Those limitations can make requests unable to find or persist
a session, even though a student's login should not invalidate a different
visitor's admin login.

When an unauthenticated visitor opens a protected `/superadmin/...` URL, the
login form carries that internal destination. A successful password check
creates and saves a fresh admin session before redirecting back to the requested
page. Destinations are validated as same-site superadmin paths to prevent
external redirects.

## Keeping sessions stable

- Keep Render's `SESSION_SECRET` configured and unchanged between deploys and
  app instances. Rotating it invalidates existing browser cookies.
- Keep all production instances pointed at the same `DATABASE_URL`.
- Do not replace the production session store with Express's in-memory store or
  a filesystem store on Render's ephemeral filesystem.
- Students using separate browser profiles/devices have independent session
  cookies. Signing in as a different role in the same browser replaces that
  browser's existing authenticated session, as expected.
