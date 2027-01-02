# ClassTrack 20.0 — Public Cloud Release Candidate

This package preserves the existing ClassTrack 20.0 HTML application and adds a Supabase authentication/cloud-storage layer, a PWA manifest/service worker, SQL schema, and deployment documentation. It is a **release candidate**, not yet publicly deployed.

## Included
- `index.html` — ClassTrack application with a Portal Chooser landing screen, separate **Student Login** and **Admin Login** views, dedicated Admin Console with student details modal, and student cloud sync.
- `student.html` — direct entry link to the **Student Login** page (`./index.html?portal=student#student`).
- `admin.html` — direct entry link to the **Admin Login** page (`./index.html?portal=admin#admin`).
- `supabase-config.js` — public Supabase URL + anon/publishable key placeholders.
- `supabase-schema.sql` — profiles/workspace tables, RLS policies, atomic revision-checked save function, and profile trigger.
- `supabase-admin-view-details.sql` — optional RLS policy allowing active administrators to view student attendance percentages and details inside the Admin Console.
- `supabase-admin-only-edit.sql` — enforces Admin-only edits across `profiles` and `student_workspaces` (read-only for students) and adds `admin_save_student_workspace` so admins can edit any student's workspace directly.
- `manifest.webmanifest`, `service-worker.js`, `icons/` — installable PWA shell.
- `privacy.html`, `terms.html` — policy templates; operator details must be completed before public release.
- `supabase/functions/delete-account/index.ts` — authenticated account-deletion Edge Function.

## 1. Create Supabase project
1. Create a project at https://supabase.com/dashboard.
2. In SQL Editor, run all of `supabase-schema.sql`.
3. In Authentication → Providers, enable Email. Require email confirmation.
4. In Authentication → URL Configuration, set the Site URL to the eventual GitHub Pages URL and add that URL (and local test URL) to Redirect URLs.
5. Set sensible auth rate limits. If enabling CAPTCHA, first add the matching CAPTCHA widget/token integration to the frontend; enabling provider CAPTCHA without sending its token will block registration.
6. Copy the Project URL and publishable/anon key from Project Settings → API.
7. Put those values in `supabase-config.js`. This key is public by design; never use `service_role` or a secret key in the frontend.

## 2. Test locally
Run a local static server (not `file://`), for example `python -m http.server 8000`, then open `http://localhost:8000`. Add the local URL to Supabase redirect allow-list. Test signup, email verification, login, password reset, logout, cloud save/load, and PWA installation.

## 3. Deploy the account-deletion function
1. Install the Supabase CLI and link it to your project using `supabase link --project-ref YOUR_PROJECT_REF`.
2. Deploy with `supabase functions deploy delete-account`.
3. Confirm the function has the platform-provided `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` secrets. The service-role key must remain server-side and must never be copied into `supabase-config.js` or GitHub.
4. Test deletion using a disposable test account and confirm its profile/workspace rows are removed by the foreign-key cascade.

## 4. Deploy to GitHub Pages
1. Review the package locally first. For free GitHub Pages hosting, create a **public** repository named `classtrack` (or another chosen name). The Supabase anon/publishable key is intentionally public; no service-role key belongs in the repository.
2. Upload the contents of this folder to the repository root (not the containing folder).
3. In Settings → Pages, set the build/deployment source to **GitHub Actions**. The included `.github/workflows/pages.yml` deploys the repository root on each push to `main`.
4. Wait for GitHub Pages to publish. Add the resulting `https://<username>.github.io/<repo>/` URL to Supabase Site URL and Redirect URLs.
5. Test from a clean browser and a second account before announcing the site.

## 5. Required pre-publication work
- Complete `privacy.html` and `terms.html` with operator identity/contact, retention, deletion policy, support contact and applicable legal terms.
- Deploy and test the included account-deletion Edge Function. Do not publish until it works end-to-end.
- Test RLS with two unrelated accounts: account A must not read/update account B's workspace, even by direct API calls.
- Test concurrent edits on two devices. Revision conflicts are rejected; the UI currently reports the error and user should reload before continuing.
- Test all existing modules and import/export backup compatibility.
- Configure database backups and recovery/retention appropriate to the intended user base.
- Consider a custom domain and legal review before broad public release.

## Data migration safeguards
On first sign-in, if the account has no cloud workspace but the browser has local ClassTrack records, the app asks whether to upload those records. This is explicit because a public/shared browser may contain another student's data. If the account already has cloud data, local data is not silently uploaded; the app offers a local JSON download before loading cloud data. Before switching from the old downloaded HTML or a different website origin, export a JSON backup from the old ClassTrack and import it after signing in; browsers do not let a website read data stored under another origin or `file://`.

## Important limitations of this release candidate
- The app still keeps a local IndexedDB/localStorage copy for recovery, while cloud storage is the authoritative save target after login.
- No privileged server key is required in the frontend.
- The AI assistant remains the existing local/offline implementation; no external AI provider is configured.
- Email confirmation, CAPTCHA, backup policy, account deletion workflow and final privacy/legal details must be completed and tested in the Supabase project before enabling public registrations.

## Existing ClassTrack data
Before moving from the standalone HTML file, open that existing copy on the device/browser that contains your records and use **Export backup**. After deploying and signing in to the new cloud edition, use **Import backup**. This is the safest path because browser storage is origin-specific and cannot automatically be read by a different hosted website.
