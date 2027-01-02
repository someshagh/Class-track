# ClassTrack v2 — Clean Class Attendance Tracker

A clean, mobile-friendly class attendance tracker built with **HTML, CSS, vanilla JavaScript**, and **Supabase** (deployed on GitHub Pages).

## Key Features
- **Separate portals:**
  - `index.html` — Portal chooser (**Student Login** vs **Admin Login**)
  - `student.html` — View-only Student Portal (**Overview**, **Calendar**, **History**, **Schedule & Exams**)
  - `admin.html` — Full-control Admin Console (**Take Attendance**, **Dashboard & Alerts**, **Students**, **Subjects & Schedule**, **Reports**)
- **Bulk Take Attendance:** Mark every student **Present / Absent / No class** on one screen and save in one click.
- **Low-Attendance Alerts:** Automatically highlights students below **75%**.
- **Real Relational Schema (`schema-v2.sql`):** `profiles`, `subjects`, `attendance_records`, `timetable_slots`, `holidays`, and `exams` with Admin-only writes and Student read-only RLS.
- **Unlimited subjects** (removed the old 10-subject limit).
- **Local/IST-safe dates** (fixed the UTC date shift bug).
- **Real CSV exports** (`text/csv`) and **clean Print / PDF reports**.
- **Fixed Edge Functions** (`admin-create-student`, `admin-manage-student`, `delete-account`) without legacy `SUPABASE_ANON_KEY` dependency.

## Setup (One-Time)
1. **Run `schema-v2.sql`** in **Supabase → SQL Editor → New query → Run**.
   - Preserves existing `auth.users` and `public.profiles` rows.
   - Adds `subjects`, `attendance_records`, `timetable_slots`, `holidays`, and `exams`.
   - Grants `service_role` access so Edge Functions never hit `permission denied`.
   - Enforces Admin-only writes and Student read-only access at the database level.
2. **Deploy updated Edge Functions** (in Supabase Dashboard → Edge Functions or CLI):
   - `supabase/functions/admin-create-student/index.ts`
   - `supabase/functions/admin-manage-student/index.ts`
   - `supabase/functions/delete-account/index.ts`
3. **Upload files to GitHub (`main`):**
   - `index.html`, `student.html`, `admin.html`
   - `styles.css`, `common.js`, `student.js`, `admin.js`
   - `service-worker.js`, `privacy.html`, `terms.html`
   - `schema-v2.sql`, `README.md`
   - GitHub Pages deploys automatically via `.github/workflows/pages.yml`.

## Live URLs
- Portal Chooser: `https://someshagh.github.io/Class-track/`
- Student Login (view-only): `https://someshagh.github.io/Class-track/student.html`
- Admin Login (full edit): `https://someshagh.github.io/Class-track/admin.html`

## Project Files
- `styles.css` — Shared design system (light/dark mode, responsive, print styles)
- `common.js` — IST-safe date helpers, stats calculator, CSV export, auth & UI helpers
- `student.js` — View-only Student Portal logic
- `admin.js` — Bulk attendance, alerts, CRUD & Reports logic
- `supabase-config.js` — Public Supabase URL and publishable key (never put `service_role` here!)
- `schema-v2.sql` — Canonical database schema & RLS policies
- `supabase/` — Edge Functions & `config.toml`
