# Student passport photo storage

Student passport uploads are stored in a private Supabase Storage bucket. The
server creates the `student-passports` bucket on the first upload if it does not
exist, with a 100 KB file-size limit and JPEG, PNG, and WebP content types.
Student pages and attendance pages use one-hour signed URLs; the service key
stays on the server.

## Render configuration

Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in the Render service environment.
Create a secret key in Supabase project API settings and keep it server-only;
do not use the publishable/anon key for passport uploads. For existing projects
using legacy keys, the app also accepts `SUPABASE_SERVICE_ROLE_KEY`.
`SUPABASE_STORAGE_BUCKET` defaults to `student-passports`.

The Render configuration sets `UPLOAD_DIR=/var/data/uploads` so legacy local
photo files already present on the persistent disk remain available. Existing
`/uploads/...` database values are still served locally; new and replacement
photos use Supabase.

If older photos exist only in the service's ephemeral filesystem rather than
the Render disk, this change cannot recover them after that filesystem is
replaced. Those files must be copied to persistent storage or re-uploaded.

## Local development

Without Supabase server credentials, development uploads continue to use
`UPLOAD_DIR` or `public/uploads`. Set the same server-only Supabase variables
locally to test Storage uploads. Never add Storage credentials to browser code
or commit them to the repository.
