-- Role-based access. Each person's power now comes only from the roles they
-- hold in Staff & roles:
--   1. The old admins list no longer gives anyone power on its own.
--   2. Only an admin role for the whole college counts as admin. An admin role
--      tagged to one programme or department no longer acts college-wide.
--   3. A role can be tied to a department, and a head of department needs one.
--      A head of department or level adviser tied to a department covers every
--      programme in it.
--   4. A staff member switched off (staff.active = false) loses every role.
--      (The switch itself is on the College setup page.)
--   5. The college always keeps at least one active admin for the whole
--      college, so nobody can be locked out by mistake.
-- Then the roles agreed on Dec 31: arridainfo2025@gmail.com stays the one
-- full admin; admin1 registrar, admin2 bursar, admin3 exams officer, admin4
-- head of department and lecturer. All four lose admin power.

-- Does a role row (programme / department scope) cover this programme?
create or replace function public.role_covers(r_programme uuid, r_department uuid, p_programme uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select (r_programme is null and r_department is null)
      or (p_programme is not null and r_programme = p_programme)
      or (r_department is not null and p_programme is not null and r_department =
          (select department_id from public.programmes where id = p_programme));
$$;
grant execute on function public.role_covers(uuid, uuid, uuid) to anon, authenticated, service_role;

-- 1 and 2: admin power only from an active, college-wide admin role.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
                 where r.user_id = auth.uid() and s.active and r.role = 'admin'
                   and r.programme_id is null and r.department_id is null);
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;

create or replace function public.has_role(want text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
    where r.user_id = auth.uid() and s.active and r.role = want);
$$;
grant execute on function public.has_role(text) to anon, authenticated, service_role;

create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and active);
$$;
grant execute on function public.is_staff() to anon, authenticated, service_role;

-- 3: department scope for heads of department and level advisers.
create or replace function public.is_hod_for(p_programme uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
    where r.user_id = auth.uid() and s.active and r.role = 'hod'
      and public.role_covers(r.programme_id, r.department_id, p_programme));
$$;

create or replace function public.can_advise(p_programme uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('registrar') or exists (
    select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
    where r.user_id = auth.uid() and s.active and r.role in ('level_adviser', 'hod')
      and public.role_covers(r.programme_id, r.department_id, p_programme));
$$;

-- A new head of department role needs a department (older rows are left alone).
create or replace function public.hod_needs_department()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.role = 'hod' and new.department_id is null then
    raise exception 'Pick the department this head of department runs.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists hod_needs_department on public.staff_roles;
create trigger hod_needs_department before insert or update of role, department_id on public.staff_roles
  for each row execute function public.hod_needs_department();

-- 5: never leave the college without an active, college-wide admin.
create or replace function public.keep_one_admin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
                 where s.active and r.role = 'admin' and r.programme_id is null and r.department_id is null) then
    raise exception 'The college needs at least one active admin for the whole college. Give someone else the admin role first.'
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
drop trigger if exists keep_one_admin on public.staff_roles;
create trigger keep_one_admin after delete or update on public.staff_roles
  for each statement execute function public.keep_one_admin();
drop trigger if exists keep_one_admin on public.staff;
create trigger keep_one_admin after delete or update of active on public.staff
  for each statement execute function public.keep_one_admin();

-- The roles agreed on Dec 31.
do $$
declare
  boss uuid := (select id from auth.users where lower(email) = 'arridainfo2025@gmail.com');
  a1 uuid := (select id from auth.users where lower(email) = 'admin1@arrida.com');
  a2 uuid := (select id from auth.users where lower(email) = 'admin2@arrida.com');
  a3 uuid := (select id from auth.users where lower(email) = 'admin3@arrida.com');
  a4 uuid := (select id from auth.users where lower(email) = 'admin4@arrida.com');
  hs uuid := (select department_id from public.programmes where code = 'MLT');
begin
  -- Only on a database that has these accounts (skips on a fresh one).
  if boss is null or a1 is null or a2 is null or a3 is null or a4 is null then return; end if;
  -- The Gmail account must hold the college-wide admin role before anyone loses theirs.
  if not exists (select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
                 where r.user_id = boss and s.active and r.role = 'admin'
                   and r.programme_id is null and r.department_id is null) then
    raise exception 'arridainfo2025@gmail.com is not a college-wide admin; stopping so nobody is locked out.';
  end if;
  delete from public.staff_roles where user_id in (a1, a2, a3, a4) and role = 'admin';
  insert into public.staff_roles (user_id, role) values
    (a1, 'registrar'), (a2, 'bursar'), (a3, 'exams_officer'), (a4, 'lecturer')
  on conflict do nothing;
  insert into public.staff_roles (user_id, role, department_id) values (a4, 'hod', hs)
  on conflict do nothing;
  delete from public.admins where id in (a1, a2, a3, a4);
end $$;
