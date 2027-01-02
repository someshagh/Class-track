-- ============================================================================
-- ClassTrack v2 — Clean Relational Schema & Admin-Only Security Policies
-- Safe to run multiple times (idempotent) in Supabase SQL Editor.
-- Preserves existing auth.users and public.profiles rows.
-- ============================================================================

-- 1. PROFILES (extends existing table safely if already created)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles add column if not exists role text not null default 'student';
alter table public.profiles add column if not exists student_code text;
alter table public.profiles add column if not exists class_name text not null default '';
alter table public.profiles add column if not exists is_active boolean not null default true;
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

-- Ensure role is strictly 'admin' or 'student'
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_role_check' and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_role_check check (role in ('admin', 'student'));
  end if;
end $$;

create unique index if not exists profiles_student_code_unique_idx
  on public.profiles (upper(student_code))
  where student_code is not null and student_code <> '';

-- 2. SUBJECTS (shared across the class — no 10-subject limit)
create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null default '',
  teacher text not null default '',
  class_name text not null default '',
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists subjects_active_idx on public.subjects (is_active, name);

-- 3. ATTENDANCE RECORDS (one row per student + subject + date -> enables bulk marking!)
create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  class_date date not null,
  status text not null check (status in ('present', 'absent', 'noclass')),
  topic text not null default '',
  notes text not null default '',
  marked_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, subject_id, class_date)
);

create index if not exists attendance_student_date_idx
  on public.attendance_records (student_id, class_date desc);
create index if not exists attendance_subject_date_idx
  on public.attendance_records (subject_id, class_date desc);

-- 4. WEEKLY TIMETABLE SLOTS (shared class timetable)
create table if not exists public.timetable_slots (
  id uuid primary key default gen_random_uuid(),
  day_of_week int not null check (day_of_week between 0 and 6), -- 0=Sun..6=Sat
  subject_id uuid not null references public.subjects(id) on delete cascade,
  start_time text not null, -- HH:MM (24h)
  end_time text not null,   -- HH:MM (24h)
  room text not null default '',
  class_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists timetable_day_idx on public.timetable_slots (day_of_week, start_time);

-- 5. HOLIDAYS
create table if not exists public.holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null unique,
  name text not null,
  created_at timestamptz not null default now()
);

-- 6. EXAMS
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  title text not null,
  exam_date date not null,
  exam_time text not null default '',
  max_marks numeric not null default 100 check (max_marks > 0),
  venue text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists exams_date_idx on public.exams (exam_date);

-- 7. ADMIN CHECK HELPER (security definer avoids RLS recursion)
create or replace function public.is_classtrack_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
      and is_active is distinct from false
  );
$$;

revoke all on function public.is_classtrack_admin() from public;
grant execute on function public.is_classtrack_admin() to authenticated, service_role;

-- 8. UPDATED_AT TRIGGER HELPER
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute procedure public.touch_updated_at();

drop trigger if exists trg_attendance_updated_at on public.attendance_records;
create trigger trg_attendance_updated_at
  before update on public.attendance_records
  for each row execute procedure public.touch_updated_at();

-- 9. NEW AUTH USER TRIGGER (preserves existing trigger name cleanly)
create or replace function public.handle_new_class_track_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, student_code, class_name, role, is_active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'display_name', ''),
    nullif(upper(coalesce(new.raw_user_meta_data->>'student_code', '')), ''),
    coalesce(new.raw_user_meta_data->>'class_name', ''),
    'student',
    true
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_class_track on auth.users;
create trigger on_auth_user_created_class_track
  after insert on auth.users
  for each row execute procedure public.handle_new_class_track_user();

-- 10. ENABLE ROW LEVEL SECURITY
alter table public.profiles enable row level security;
alter table public.subjects enable row level security;
alter table public.attendance_records enable row level security;
alter table public.timetable_slots enable row level security;
alter table public.holidays enable row level security;
alter table public.exams enable row level security;

-- 11. TABLE GRANTS (explicit grants for both authenticated and service_role!)
grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on table
  public.profiles,
  public.subjects,
  public.attendance_records,
  public.timetable_slots,
  public.holidays,
  public.exams
to service_role;

-- Authenticated users get SELECT (and Admin-only writes guarded by RLS)
revoke all on table public.profiles from authenticated;
grant select, update on table public.profiles to authenticated;

revoke all on table public.subjects from authenticated;
grant select, insert, update, delete on table public.subjects to authenticated;

revoke all on table public.attendance_records from authenticated;
grant select, insert, update, delete on table public.attendance_records to authenticated;

revoke all on table public.timetable_slots from authenticated;
grant select, insert, update, delete on table public.timetable_slots to authenticated;

revoke all on table public.holidays from authenticated;
grant select, insert, update, delete on table public.holidays to authenticated;

revoke all on table public.exams from authenticated;
grant select, insert, update, delete on table public.exams to authenticated;

-- 12. RLS POLICIES

-- PROFILES: students read own only; admins read & update all
drop policy if exists "Students read own profile" on public.profiles;
drop policy if exists "Students update own profile" on public.profiles;
drop policy if exists "Admins read all profiles" on public.profiles;
drop policy if exists "Admins update all profiles" on public.profiles;
drop policy if exists "profiles_select_policy" on public.profiles;
drop policy if exists "profiles_admin_update_policy" on public.profiles;

create policy "profiles_select_policy"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_classtrack_admin());

create policy "profiles_admin_update_policy"
  on public.profiles for update to authenticated
  using (public.is_classtrack_admin())
  with check (public.is_classtrack_admin());

-- SUBJECTS: all signed-in read; only admins write
drop policy if exists "subjects_select_all" on public.subjects;
drop policy if exists "subjects_admin_write" on public.subjects;
drop policy if exists "subjects_admin_insert" on public.subjects;
drop policy if exists "subjects_admin_update" on public.subjects;
drop policy if exists "subjects_admin_delete" on public.subjects;

create policy "subjects_select_all"
  on public.subjects for select to authenticated
  using (true);
create policy "subjects_admin_insert"
  on public.subjects for insert to authenticated
  with check (public.is_classtrack_admin());
create policy "subjects_admin_update"
  on public.subjects for update to authenticated
  using (public.is_classtrack_admin())
  with check (public.is_classtrack_admin());
create policy "subjects_admin_delete"
  on public.subjects for delete to authenticated
  using (public.is_classtrack_admin());

-- ATTENDANCE RECORDS: students read ONLY own; admins read/insert/update/delete ALL
drop policy if exists "attendance_select_policy" on public.attendance_records;
drop policy if exists "attendance_admin_insert" on public.attendance_records;
drop policy if exists "attendance_admin_update" on public.attendance_records;
drop policy if exists "attendance_admin_delete" on public.attendance_records;

create policy "attendance_select_policy"
  on public.attendance_records for select to authenticated
  using (student_id = (select auth.uid()) or public.is_classtrack_admin());
create policy "attendance_admin_insert"
  on public.attendance_records for insert to authenticated
  with check (public.is_classtrack_admin());
create policy "attendance_admin_update"
  on public.attendance_records for update to authenticated
  using (public.is_classtrack_admin())
  with check (public.is_classtrack_admin());
create policy "attendance_admin_delete"
  on public.attendance_records for delete to authenticated
  using (public.is_classtrack_admin());

-- TIMETABLE SLOTS: all signed-in read; only admins write
drop policy if exists "timetable_select_all" on public.timetable_slots;
drop policy if exists "timetable_admin_insert" on public.timetable_slots;
drop policy if exists "timetable_admin_update" on public.timetable_slots;
drop policy if exists "timetable_admin_delete" on public.timetable_slots;

create policy "timetable_select_all"
  on public.timetable_slots for select to authenticated
  using (true);
create policy "timetable_admin_insert"
  on public.timetable_slots for insert to authenticated
  with check (public.is_classtrack_admin());
create policy "timetable_admin_update"
  on public.timetable_slots for update to authenticated
  using (public.is_classtrack_admin())
  with check (public.is_classtrack_admin());
create policy "timetable_admin_delete"
  on public.timetable_slots for delete to authenticated
  using (public.is_classtrack_admin());

-- HOLIDAYS: all signed-in read; only admins write
drop policy if exists "holidays_select_all" on public.holidays;
drop policy if exists "holidays_admin_insert" on public.holidays;
drop policy if exists "holidays_admin_update" on public.holidays;
drop policy if exists "holidays_admin_delete" on public.holidays;

create policy "holidays_select_all"
  on public.holidays for select to authenticated
  using (true);
create policy "holidays_admin_insert"
  on public.holidays for insert to authenticated
  with check (public.is_classtrack_admin());
create policy "holidays_admin_update"
  on public.holidays for update to authenticated
  using (public.is_classtrack_admin())
  with check (public.is_classtrack_admin());
create policy "holidays_admin_delete"
  on public.holidays for delete to authenticated
  using (public.is_classtrack_admin());

-- EXAMS: all signed-in read; only admins write
drop policy if exists "exams_select_all" on public.exams;
drop policy if exists "exams_admin_insert" on public.exams;
drop policy if exists "exams_admin_update" on public.exams;
drop policy if exists "exams_admin_delete" on public.exams;

create policy "exams_select_all"
  on public.exams for select to authenticated
  using (true);
create policy "exams_admin_insert"
  on public.exams for insert to authenticated
  with check (public.is_classtrack_admin());
create policy "exams_admin_update"
  on public.exams for update to authenticated
  using (public.is_classtrack_admin())
  with check (public.is_classtrack_admin());
create policy "exams_admin_delete"
  on public.exams for delete to authenticated
  using (public.is_classtrack_admin());

-- Verify your admin row after running (optional):
-- select id, display_name, role, student_code, class_name, is_active from public.profiles order by created_at;
