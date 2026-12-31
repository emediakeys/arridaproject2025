-- Phase 1 of the college system plan: the college describes itself once.
--
-- Adds departments, programmes (with entry requirements), sessions and
-- semesters, courses, the grading scale, staff and their roles, and fee items
-- with a change log, plus an audit log that nobody can edit.
--
-- Additive only: no existing table or column is changed or dropped, so the
-- current pages keep working. The old subjects and admins tables stay; their
-- rows are copied in at the end.

-- ---------------------------------------------------------------- roles
create table if not exists public.staff (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  staff_no    text unique,
  full_name   text not null,
  email       text,
  phone       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.departments (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  name       text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.programmes (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique check (code ~ '^[A-Z]{2,6}$'),
  name                text not null unique,
  department_id       uuid references public.departments(id),
  award               text,                          -- e.g. Certificate, National Diploma
  duration_years      int  check (duration_years between 1 and 6),
  summary             text,
  description         text,
  required_subjects   text[] not null default '{}',  -- O'Level credits required
  min_credits         int    not null default 5 check (min_credits between 0 and 9),
  max_sittings        int    not null default 2 check (max_sittings between 1 and 3),
  jamb_required       boolean not null default false,
  other_requirements  text[] not null default '{}',  -- anything else, one line each
  active              boolean not null default true,
  sort_order          int not null default 0,
  updated_at          timestamptz not null default now(),
  updated_by          uuid references auth.users(id)
);

create table if not exists public.staff_roles (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.staff(user_id) on delete cascade,
  role          text not null check (role in ('admin','registrar','bursar','exams_officer','hod','level_adviser','lecturer','postings_coordinator')),
  programme_id  uuid references public.programmes(id),
  department_id uuid references public.departments(id),
  created_at    timestamptz not null default now(),
  unique nulls not distinct (user_id, role, programme_id, department_id)
);

-- Does the signed-in person hold this role? Old admin accounts count as admin
-- until the staff portal moves to the new roles.
create or replace function public.has_role(want text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
    where r.user_id = auth.uid() and s.active and r.role in (want, 'admin')
  ) or exists (select 1 from public.admins a where a.id = auth.uid());
$$;
grant execute on function public.has_role(text) to anon, authenticated, service_role;

-- Is the signed-in person on the staff at all?
create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and active)
      or exists (select 1 from public.admins where id = auth.uid());
$$;
grant execute on function public.is_staff() to anon, authenticated, service_role;

-- ---------------------------------------------------------------- calendar
create table if not exists public.academic_sessions (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (name ~ '^\d{4}/\d{4}$'),
  starts_on  date,
  ends_on    date,
  is_current boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists one_current_session on public.academic_sessions (is_current) where is_current;

create table if not exists public.semesters (
  id                  uuid primary key default gen_random_uuid(),
  session_id          uuid not null references public.academic_sessions(id) on delete cascade,
  number              int  not null check (number in (1,2,3)),
  starts_on           date,
  ends_on             date,
  registration_opens  date,
  registration_closes date,
  results_due         date,
  is_current          boolean not null default false,
  unique (session_id, number)
);
create unique index if not exists one_current_semester on public.semesters (is_current) where is_current;

-- ---------------------------------------------------------------- courses
create table if not exists public.courses (
  id            uuid primary key default gen_random_uuid(),
  programme_id  uuid not null references public.programmes(id),
  code          text not null,
  title         text not null,
  units         int  not null default 2 check (units between 0 and 12),
  level         int  not null default 1 check (level between 1 and 6),
  semester_no   int  not null default 1 check (semester_no in (1,2,3)),
  is_core       boolean not null default true,
  active        boolean not null default true,
  legacy_subject_id bigint,
  unique (programme_id, code)
);

create table if not exists public.lecturer_courses (
  course_id   uuid not null references public.courses(id) on delete cascade,
  semester_id uuid not null references public.semesters(id) on delete cascade,
  user_id     uuid not null references public.staff(user_id) on delete cascade,
  primary key (course_id, semester_id, user_id)
);

create table if not exists public.grading_scale (
  id        uuid primary key default gen_random_uuid(),
  min_score numeric not null check (min_score between 0 and 100),
  max_score numeric not null check (max_score between 0 and 100),
  grade     text not null unique,
  point     numeric not null check (point between 0 and 5),
  remark    text,
  check (min_score <= max_score)
);

-- ---------------------------------------------------------------- fees
-- A fee item is the price list. Bills (phase 3) copy the amount when they are
-- issued, so changing a fee here changes new bills only. An issued bill
-- changes only through a logged adjustment.
create table if not exists public.fee_items (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  category          text not null check (category in ('Application','Acceptance','Tuition','Other')),
  amount            numeric(12,2) not null check (amount > 0),
  programme_id      uuid references public.programmes(id),   -- empty means every programme
  level             int check (level between 1 and 6),       -- empty means every level
  applies_to        text not null default 'all' check (applies_to in ('all','new','returning')),
  allow_instalments boolean not null default false,
  min_first_payment numeric(12,2) check (min_first_payment is null or min_first_payment > 0),
  active            boolean not null default true,
  change_note       text,                                    -- why it was last changed; copied to the log
  updated_at        timestamptz not null default now(),
  updated_by        uuid references auth.users(id),
  check (min_first_payment is null or min_first_payment <= amount)
);

create table if not exists public.fee_item_changes (
  id          bigint generated always as identity primary key,
  fee_item_id uuid not null references public.fee_items(id),
  changed_at  timestamptz not null default now(),
  changed_by  uuid,
  action      text not null,
  old_amount  numeric(12,2),
  new_amount  numeric(12,2),
  note        text,
  old_row     jsonb,
  new_row     jsonb
);

create or replace function public.stamp_fee_item() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists fee_items_stamp on public.fee_items;
create trigger fee_items_stamp before insert or update on public.fee_items
  for each row execute function public.stamp_fee_item();

create or replace function public.log_fee_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.fee_item_changes (fee_item_id, changed_by, action, note, old_amount, new_amount, old_row, new_row)
  values (new.id, auth.uid(), lower(tg_op), new.change_note,
          case when tg_op = 'UPDATE' then old.amount end, new.amount,
          case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end $$;
drop trigger if exists fee_items_log on public.fee_items;
create trigger fee_items_log after insert or update on public.fee_items
  for each row execute function public.log_fee_change();

-- ---------------------------------------------------------------- audit
create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      uuid,
  table_name text not null,
  row_id     text,
  action     text not null,
  old_row    jsonb,
  new_row    jsonb
);

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare r jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_log (actor, table_name, row_id, action, old_row, new_row)
  values (auth.uid(), tg_table_name, coalesce(r->>'id', r->>'user_id', r->>'course_id'), lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

do $$ declare t text; begin
  foreach t in array array['staff','staff_roles','departments','programmes','academic_sessions','semesters','courses','lecturer_courses','grading_scale']
  loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

create or replace function public.touch_programme() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists programmes_touch on public.programmes;
create trigger programmes_touch before update on public.programmes for each row execute function public.touch_programme();

-- ---------------------------------------------------------------- access
alter table public.staff             enable row level security;
alter table public.staff_roles       enable row level security;
alter table public.departments       enable row level security;
alter table public.programmes        enable row level security;
alter table public.academic_sessions enable row level security;
alter table public.semesters         enable row level security;
alter table public.courses           enable row level security;
alter table public.lecturer_courses  enable row level security;
alter table public.grading_scale     enable row level security;
alter table public.fee_items         enable row level security;
alter table public.fee_item_changes  enable row level security;
alter table public.audit_log         enable row level security;

-- Public: what the website shows.
create policy "public reads departments" on public.departments for select using (true);
create policy "public reads active programmes" on public.programmes for select using (active or has_role('registrar'));
create policy "public reads sessions" on public.academic_sessions for select using (true);
create policy "public reads semesters" on public.semesters for select using (true);
create policy "public reads active courses" on public.courses for select using (active or has_role('registrar'));
create policy "public reads grading" on public.grading_scale for select using (true);
create policy "public reads active fees" on public.fee_items for select using (active or has_role('bursar'));

-- Setup is for admin and registrar (has_role also lets admin through).
create policy "registrar edits departments" on public.departments for all using (has_role('registrar')) with check (has_role('registrar'));
create policy "registrar edits programmes" on public.programmes for all using (has_role('registrar')) with check (has_role('registrar'));
create policy "registrar edits sessions" on public.academic_sessions for all using (has_role('registrar')) with check (has_role('registrar'));
create policy "registrar edits semesters" on public.semesters for all using (has_role('registrar')) with check (has_role('registrar'));
create policy "registrar edits courses" on public.courses for all using (has_role('registrar')) with check (has_role('registrar'));
create policy "exams officer edits grading" on public.grading_scale for all using (has_role('exams_officer')) with check (has_role('exams_officer'));

-- Fees: the bursar adds and edits; nobody deletes (switch a fee off instead).
create policy "bursar adds fees" on public.fee_items for insert with check (has_role('bursar'));
create policy "bursar edits fees" on public.fee_items for update using (has_role('bursar')) with check (has_role('bursar'));
create policy "bursar reads fee log" on public.fee_item_changes for select using (has_role('bursar'));

-- Staff: everyone on staff sees the staff list; admin manages it.
create policy "staff see staff" on public.staff for select using (is_staff() or user_id = auth.uid());
create policy "admin manages staff" on public.staff for all using (has_role('admin')) with check (has_role('admin'));
create policy "staff see roles" on public.staff_roles for select using (is_staff() or user_id = auth.uid());
create policy "admin manages roles" on public.staff_roles for all using (has_role('admin')) with check (has_role('admin'));
create policy "staff see course assignments" on public.lecturer_courses for select using (is_staff());
create policy "hod assigns lecturers" on public.lecturer_courses for all using (has_role('hod')) with check (has_role('hod'));

-- Audit log: admin reads; no one writes except the triggers, no one edits.
create policy "admin reads audit" on public.audit_log for select using (has_role('admin'));

grant select on public.departments, public.programmes, public.academic_sessions, public.semesters,
  public.courses, public.grading_scale, public.fee_items to anon;
grant select, insert, update, delete on public.staff, public.staff_roles, public.departments, public.programmes,
  public.academic_sessions, public.semesters, public.courses, public.lecturer_courses, public.grading_scale to authenticated;
grant select, insert, update on public.fee_items to authenticated;
grant select on public.fee_item_changes, public.audit_log to authenticated;
revoke update, delete on public.audit_log, public.fee_item_changes from authenticated, anon;

-- Admin adds someone who already has a sign-in account (by its email) to the
-- staff list.
create or replace function public.add_staff(staff_email text, name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not has_role('admin') then raise exception 'Only an admin can add staff.'; end if;
  select id into uid from auth.users where lower(email) = lower(trim(staff_email));
  if uid is null then raise exception 'No account uses that email yet. They need to create an account first.'; end if;
  insert into public.staff (user_id, full_name, email) values (uid, trim(name), lower(trim(staff_email)))
  on conflict (user_id) do update set full_name = excluded.full_name, active = true;
  return uid;
end $$;
revoke execute on function public.add_staff(text, text) from public, anon;
grant execute on function public.add_staff(text, text) to authenticated;

-- ---------------------------------------------------------------- starting data
-- What the website says today. The school replaces it from the staff portal.
insert into public.departments (code, name) values ('HS', 'Health Sciences') on conflict do nothing;

insert into public.programmes (code, name, department_id, award, duration_years, summary, required_subjects, min_credits, other_requirements, sort_order)
select v.code, v.name, d.id, null, null, v.summary, v.subjects, 5, v.other, v.ord
from (values
  ('CHEW', 'Community Health Extension Workers', 'Primary health care in communities: health education, immunisation, maternal and child health.', array['English Language','Mathematics','Biology'], array['Original O''Level result at screening'], 1),
  ('PH',   'Public Health',                       'Disease prevention, environmental health and health records for communities.',                    array['English Language','Mathematics','Biology'], array['Original O''Level result at screening'], 2),
  ('PHT',  'Pharmacy Technician',                 'Dispensing, storage and safe handling of medicines under a pharmacist.',                           array['English Language','Mathematics','Biology','Chemistry'], array['Original O''Level result at screening'], 3),
  ('MLT',  'Medical Laboratory Technician',       'Collecting and testing samples in a medical laboratory.',                                         array['English Language','Mathematics','Biology','Chemistry'], array['Original O''Level result at screening'], 4)
) as v(code, name, summary, subjects, other, ord)
cross join (select id from public.departments where code = 'HS') d
on conflict (name) do nothing;

insert into public.academic_sessions (name, is_current) values ('2026/2027', true) on conflict do nothing;
insert into public.semesters (session_id, number, is_current)
select id, n, n = 1 from public.academic_sessions, generate_series(1,2) n where name = '2026/2027'
on conflict do nothing;

-- A common scale, to be confirmed by the school before any result uses it.
insert into public.grading_scale (min_score, max_score, grade, point, remark) values
  (75,100,'A',4.0,'Distinction'),(70,74,'AB',3.5,'Very good'),(65,69,'B',3.25,'Good'),(60,64,'BC',3.0,'Good'),
  (55,59,'C',2.75,'Credit'),(50,54,'CD',2.5,'Credit'),(45,49,'D',2.25,'Pass'),(40,44,'E',2.0,'Pass'),(0,39,'F',0,'Fail')
on conflict (grade) do nothing;

-- Today's fees, as the payment functions charge them.
insert into public.fee_items (name, category, amount, applies_to)
select * from (values ('Application form', 'Application', 7500::numeric, 'new'),
                      ('Acceptance fee',   'Acceptance', 10000::numeric, 'new'),
                      ('School fees',      'Tuition',    50000::numeric, 'all')) v
where not exists (select 1 from public.fee_items);

-- Old subjects become courses on their programme (level 1, first semester
-- until the registrar sets them).
insert into public.courses (programme_id, code, title, units, legacy_subject_id)
select p.id, upper(trim(s.course_code)), coalesce(nullif(trim(s.course_title),''), s.course_code), coalesce(s.unit, 2), s.id
from public.subjects s join public.programmes p on p.name = s.program
where coalesce(trim(s.course_code),'') <> ''
on conflict (programme_id, code) do nothing;

-- Old admin accounts become staff with the admin role for their programme.
insert into public.staff (user_id, full_name, email)
select a.id, coalesce(a.username, u.email, 'Staff'), u.email from public.admins a join auth.users u on u.id = a.id
on conflict (user_id) do nothing;
insert into public.staff_roles (user_id, role, programme_id)
select a.id, 'admin', p.id from public.admins a left join public.programmes p on p.name = a.assigned_course
on conflict do nothing;
