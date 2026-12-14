# Local-only development

Use the local start command to work without connecting the app to the hosted
Postgres database:

```powershell
npm run start:local
```

The local mode binds to `127.0.0.1`, uses a separate SQLite database at
`data/local-development.sqlite`, and keeps sessions and uploads under `data/`.
Staff documents are stored separately under `data/local-staff-uploads` and are
served only to the signed-in staff member. A local encryption key for optional
NIN values is kept in `data/local-staff-encryption.key`. It does not copy the
bundled database or use `DATABASE_URL`. The data directory is ignored by Git;
do not delete the encryption key while encrypted NIN values need to be read.

If port 3000 is already in use, run the local app on another port:

```powershell
$env:LOCAL_PORT = "3001"
npm run start:local
```

Then open `http://localhost:3001`. Stop the existing server before using the
default port. Staff registration and login are deliberately enabled only by
the local start command.

## Local staff onboarding

1. Sign in as superadmin and open **Register Staff**.
2. Create the staff record with the phone number and email they will use to sign
   in. Confirm in person that the staff member is the person being registered.
3. Staff open `http://localhost:3000/staff/login` (or the configured local port),
   enter both registered contacts, and create a password with at least eight
   characters, including a letter and a number.
4. Staff complete their profile. Employment start date generates a permanent
   global ID in the form `TLMPS/YYYY/001`. They may save qualifications one or
   more at a time and add optional photos/certificate files later.

The staff sign-in/profile routes are disabled unless `npm run start:local` is
used. Phone and email must both match the superadmin-created record. The
superadmin's in-person verification is the first-login approval; contact
details alone are not used as a password or stored as a password substitute.
