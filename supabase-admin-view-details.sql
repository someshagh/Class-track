-- Optional: Run this in Supabase SQL Editor to allow active administrators
-- to view student attendance workspaces inside the ClassTrack Admin Console.
-- Students remain strictly limited to reading and updating only their own data.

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
