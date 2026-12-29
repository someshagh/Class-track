-- ClassTrack public cloud schema. Run this in Supabase SQL Editor.
-- Only authenticated owners can read their own profile/workspace.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.student_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{"subjects":[],"classes":[],"schedules":[]}'::jsonb,
  revision bigint not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now(),
  constraint workspace_data_object check (jsonb_typeof(data) = 'object')
);

alter table public.profiles enable row level security;
alter table public.student_workspaces enable row level security;

grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update on public.student_workspaces to authenticated;

drop policy if exists "Students read own profile" on public.profiles;
create policy "Students read own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
drop policy if exists "Students update own profile" on public.profiles;
create policy "Students update own profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists "Students read own workspace" on public.student_workspaces;
create policy "Students read own workspace" on public.student_workspaces for select to authenticated using (user_id = (select auth.uid()));
-- Writes are performed through save_my_workspace so revision checks are atomic.
drop policy if exists "Students insert own workspace" on public.student_workspaces;
create policy "Students insert own workspace" on public.student_workspaces for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "Students update own workspace" on public.student_workspaces;
create policy "Students update own workspace" on public.student_workspaces for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function public.save_my_workspace(p_data jsonb, p_expected_revision bigint)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare new_revision bigint;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'INVALID_WORKSPACE_DATA'; end if;
  if p_expected_revision = 0 then
    insert into public.student_workspaces(user_id, data, revision, updated_at)
    values (auth.uid(), p_data, 1, now())
    on conflict (user_id) do nothing
    returning revision into new_revision;
  else
    update public.student_workspaces
       set data = p_data, revision = revision + 1, updated_at = now()
     where user_id = auth.uid() and revision = p_expected_revision
     returning revision into new_revision;
  end if;
  if new_revision is null then raise exception 'REVISION_CONFLICT: workspace changed on another device; reload before saving.'; end if;
  return new_revision;
end;
$$;
revoke all on function public.save_my_workspace(jsonb,bigint) from public;
grant execute on function public.save_my_workspace(jsonb,bigint) to authenticated;

create or replace function public.handle_new_class_track_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name',''))
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_class_track on auth.users;
create trigger on_auth_user_created_class_track after insert on auth.users
for each row execute procedure public.handle_new_class_track_user();
