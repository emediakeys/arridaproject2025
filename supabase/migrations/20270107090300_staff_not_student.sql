-- One account is either staff or a student, never both. A staff role can't
-- go to an account that has a student record, and a student record can't
-- be linked to an account that is staff. Enforced in the database, so no
-- page or API call can get round it. (Demo student ACHSTS0011 was removed
-- first, because it shared the admin's account.)
create or replace function public.staff_student_apart()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is null then return new; end if;
  if tg_table_name in ('staff_roles', 'staff') then
    if exists (select 1 from public.students s where s.user_id = new.user_id) then
      raise exception 'This account belongs to a student, so it can''t be given a staff role. Staff need their own account.'
        using errcode = 'check_violation';
    end if;
  elsif tg_table_name = 'students' then
    if exists (select 1 from public.staff_roles r where r.user_id = new.user_id)
       or exists (select 1 from public.staff st where st.user_id = new.user_id) then
      raise exception 'This is a staff account, so it can''t be used as a student. Apply with a different email address.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.staff_student_apart() from public, anon, authenticated;

drop trigger if exists staff_student_apart on public.staff_roles;
create trigger staff_student_apart before insert or update of user_id on public.staff_roles
  for each row execute function public.staff_student_apart();
drop trigger if exists staff_student_apart on public.staff;
create trigger staff_student_apart before insert or update of user_id on public.staff
  for each row execute function public.staff_student_apart();
drop trigger if exists staff_student_apart on public.students;
create trigger staff_student_apart before insert or update of user_id on public.students
  for each row execute function public.staff_student_apart();
