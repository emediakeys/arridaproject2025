-- Staff given the admin role in Staff & roles count as admins on the older
-- pages too (students, results, attendance, exams, news), not only people in
-- the old admins table. Nothing else changes.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where a.id = auth.uid())
      or exists (select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
                 where r.user_id = auth.uid() and s.active and r.role = 'admin');
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;
