-- ClassTrack: Admin-Only Edit Enforcement (run once in Supabase SQL Editor)
-- Students keep READ-ONLY access to their own profile and workspace.
-- Only active Administrators can create, edit, or delete academic records.

-- 1. Ensure service_role has table privileges (needed by Edge Functions)
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.profiles to service_role;
grant select, insert, update, delete on table public.student_workspaces to service_role;

-- 2. PROFILES: Students read own only; no student updates
drop policy if exists "Students update own profile" on public.profiles;
drop policy if exists "Admins update all profiles" on public.profiles;
create policy "Admins update all profiles"
  on public.profiles
  for update to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'admin'
        and p.is_active is distinct from false
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'admin'
        and p.is_active is distinct from false
    )
  );
revoke update on table public.profiles from authenticated;
grant select on table public.profiles to authenticated;

-- 3. STUDENT WORKSPACES: Students SELECT own only; Admins SELECT all
drop policy if exists "Students insert own workspace" on public.student_workspaces;
drop policy if exists "Students update own workspace" on public.student_workspaces;
drop policy if exists "Admins read all workspaces" on public.student_workspaces;
create policy "Admins read all workspaces"
  on public.student_workspaces
  for select to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'admin'
        and p.is_active is distinct from false
    )
  );
revoke insert, update, delete on table public.student_workspaces from authenticated;
grant select on table public.student_workspaces to authenticated;

-- 4. Lock save_my_workspace to active Administrators only
create or replace function public.save_my_workspace(p_data jsonb, p_expected_revision bigint)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  new_revision bigint;
  is_admin boolean;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  select (role = 'admin' and is_active is distinct from false)
    into is_admin
    from public.profiles
   where id = auth.uid();
  if coalesce(is_admin, false) is not true then
    raise exception 'ADMIN_REQUIRED: Only administrators can edit records.';
  end if;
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
  if new_revision is null then
    raise exception 'REVISION_CONFLICT: workspace changed on another device; reload before saving.';
  end if;
  return new_revision;
end;
$$;
revoke all on function public.save_my_workspace(jsonb, bigint) from public;
grant execute on function public.save_my_workspace(jsonb, bigint) to authenticated;

-- 5. Allow active Administrators to save ANY student's workspace atomically
create or replace function public.admin_save_student_workspace(
  p_student_id uuid,
  p_data jsonb,
  p_expected_revision bigint
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  new_revision bigint;
  is_admin boolean;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  select (role = 'admin' and is_active is distinct from false)
    into is_admin
    from public.profiles
   where id = auth.uid();
  if coalesce(is_admin, false) is not true then
    raise exception 'ADMIN_REQUIRED: Only administrators can edit student records.';
  end if;
  if p_student_id is null then raise exception 'MISSING_STUDENT_ID'; end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'INVALID_WORKSPACE_DATA'; end if;

  if p_expected_revision = 0 then
    insert into public.student_workspaces(user_id, data, revision, updated_at)
    values (p_student_id, p_data, 1, now())
    on conflict (user_id) do nothing
    returning revision into new_revision;
  else
    update public.student_workspaces
       set data = p_data, revision = revision + 1, updated_at = now()
     where user_id = p_student_id and revision = p_expected_revision
     returning revision into new_revision;
  end if;

  if new_revision is null then
    raise exception 'REVISION_CONFLICT: student workspace changed on another device; reload before saving.';
  end if;
  return new_revision;
end;
$$;
revoke all on function public.admin_save_student_workspace(uuid, jsonb, bigint) from public;
grant execute on function public.admin_save_student_workspace(uuid, jsonb, bigint) to authenticated;
