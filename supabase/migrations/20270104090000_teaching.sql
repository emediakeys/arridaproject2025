-- Phase 4: teaching.
--   Course registration each semester, with carry-overs, a unit limit, the
--   school-fee rule and level adviser approval. Lecture and exam timetables
--   with clash warnings. Attendance by course and class meeting, with a
--   minimum-attendance rule for sitting a course's exam.
--
-- Additive: new tables, new columns on attendance and exams, new settings.
-- The 6 old attendance marks stay as they are, with no course. Nothing is
-- deleted. Runs after 20270103090000_fees.sql.

-- ---------------------------------------------------------------- settings
insert into public.college_settings (key, value, label, help, sort_order) values
  ('registration_min_units', '0', 'Fewest units a student can register in a semester',
   'School to confirm. 0 means no minimum. Carry-overs count.', 40),
  ('registration_max_units', '30', 'Most units a student can register in a semester',
   'School to confirm. Carry-overs count. A level adviser can go over it when adding a course, with a reason.', 41),
  ('min_attendance_percent', '75', 'Attendance needed to sit a course''s exam (%)',
   'School to confirm. 0 turns the rule off. Only applies to exams linked to a course. Excused absences are left out of the count.', 42),
  ('attendance_edit_days', '7', 'Days a lecturer can correct a register',
   'After this the head of department makes corrections.', 43)
on conflict (key) do nothing;

-- ---------------------------------------------------------------- helpers
-- Can the signed-in person advise students of this programme?
-- A level adviser with no programme advises every programme.
create or replace function public.can_advise(p_programme uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('registrar') or exists (
    select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
    where r.user_id = auth.uid() and s.active and r.role in ('level_adviser', 'hod')
      and (r.programme_id is null or r.programme_id = p_programme));
$$;

-- Does the signed-in person teach this course this semester (or head it)?
create or replace function public.can_teach(p_course uuid, p_semester uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('hod') or exists (
    select 1 from public.lecturer_courses lc join public.staff s on s.user_id = lc.user_id
    where lc.course_id = p_course and lc.semester_id = p_semester and lc.user_id = auth.uid() and s.active);
$$;

create or replace function public.current_semester_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.semesters where is_current limit 1;
$$;

create or replace function public.semester_label(p_semester uuid)
returns text language sql stable security definer set search_path = public as $$
  select a.name || ' ' || case s.number when 1 then 'first' when 2 then 'second' else 'third' end || ' semester'
  from public.semesters s join public.academic_sessions a on a.id = s.session_id where s.id = p_semester;
$$;

-- ---------------------------------------------------------------- registration
create table if not exists public.semester_registrations (
  id            uuid primary key default gen_random_uuid(),
  admission_no  text not null references public.students(admission_no) on delete cascade,
  semester_id   uuid not null references public.semesters(id) on delete cascade,
  programme_id  uuid not null references public.programmes(id),
  level         int  not null check (level between 1 and 6),
  status        text not null default 'submitted' check (status in ('submitted', 'returned', 'approved')),
  total_units   int  not null default 0,
  submitted_at  timestamptz not null default now(),
  reviewed_by   uuid references auth.users(id),
  reviewed_at   timestamptz,
  adviser_note  text,
  unique (admission_no, semester_id)
);
create index if not exists semester_registrations_queue on public.semester_registrations (semester_id, programme_id, status);

create table if not exists public.course_registrations (
  id              uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.semester_registrations(id) on delete cascade,
  admission_no    text not null references public.students(admission_no) on delete cascade,
  semester_id     uuid not null references public.semesters(id) on delete cascade,
  course_id       uuid not null references public.courses(id),
  kind            text not null default 'normal' check (kind in ('normal', 'carry_over', 'added')),
  reason          text,
  added_by        uuid references auth.users(id),
  -- Filled by results (phase 5). A failed course stays a carry-over until passed.
  outcome         text check (outcome in ('passed', 'failed', 'absent', 'withheld')),
  created_at      timestamptz not null default now(),
  unique (admission_no, semester_id, course_id)
);
create index if not exists course_registrations_course on public.course_registrations (course_id, semester_id);
create index if not exists course_registrations_reg on public.course_registrations (registration_id);

-- Courses a student failed or missed and has not passed since.
create or replace function public.carry_overs(p_adm text)
returns table (course_id uuid, code text, title text, units int, semester_no int, last_outcome text)
language sql stable security definer set search_path = public as $$
  select distinct on (c.id) c.id, c.code, c.title, c.units, c.semester_no, cr.outcome
  from public.course_registrations cr join public.courses c on c.id = cr.course_id
  where cr.admission_no = p_adm and cr.outcome in ('failed', 'absent')
    and not exists (select 1 from public.course_registrations p
                    where p.admission_no = p_adm and p.course_id = cr.course_id and p.outcome = 'passed')
  order by c.id, cr.created_at desc;
$$;

-- Is the registration window open for this semester? Staff aren't held to it.
create or replace function public.registration_window(p_semester uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s record;
begin
  select * into s from public.semesters where id = p_semester;
  if s is null then return jsonb_build_object('open', false, 'reason', 'Semester not found.'); end if;
  if s.registration_opens is null or s.registration_closes is null then
    return jsonb_build_object('open', false, 'reason', 'Course registration for this semester has not been opened yet.');
  elsif current_date < s.registration_opens then
    return jsonb_build_object('open', false, 'opens', s.registration_opens, 'closes', s.registration_closes,
      'reason', 'Course registration opens on ' || to_char(s.registration_opens, 'FMDD Mon YYYY') || '.');
  elsif current_date > s.registration_closes then
    return jsonb_build_object('open', false, 'opens', s.registration_opens, 'closes', s.registration_closes,
      'reason', 'Course registration closed on ' || to_char(s.registration_closes, 'FMDD Mon YYYY') || '. See your level adviser.');
  end if;
  return jsonb_build_object('open', true, 'opens', s.registration_opens, 'closes', s.registration_closes);
end $$;

-- Everything the registration page needs, for the student (or their adviser).
create or replace function public.registration_options(p_adm text default null, p_semester uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare adm text := coalesce(p_adm, public.my_admission_no()); st record; sem record; reg record;
        lvl int; fees jsonb; win jsonb; blocks text[] := '{}';
begin
  select * into st from public.students where admission_no = adm;
  if st is null then raise exception 'Student not found.'; end if;
  if adm is distinct from public.my_admission_no() and not public.can_advise(st.programme_id) then
    raise exception 'You can only see your own registration.';
  end if;
  select * into sem from public.semesters where id = coalesce(p_semester, public.current_semester_id());
  if sem is null then raise exception 'No current semester is set.'; end if;
  select * into reg from public.semester_registrations where admission_no = adm and semester_id = sem.id;
  lvl := coalesce(reg.level, st.current_level, 1);

  if st.status <> 'matriculated' then blocks := blocks || 'Course registration opens after you are matriculated.'::text; end if;
  if st.programme_id is null then blocks := blocks || 'Your record has no programme yet. See the registrar.'::text; end if;
  win := public.registration_window(sem.id);
  if not (win ->> 'open')::boolean then blocks := blocks || (win ->> 'reason'); end if;
  fees := public.fees_allow(adm, 'course_registration');
  if not (fees ->> 'allowed')::boolean then blocks := blocks || (fees ->> 'reason'); end if;

  return jsonb_build_object(
    'student', jsonb_build_object('admission_no', st.admission_no, 'matric_no', st.matric_no,
       'name', trim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')), 'level', lvl,
       'programme', (select name from public.programmes where id = st.programme_id), 'status', st.status),
    'semester', jsonb_build_object('id', sem.id, 'label', public.semester_label(sem.id), 'number', sem.number),
    'window', win, 'fees', fees, 'blocks', to_jsonb(blocks),
    'min_units', coalesce((public.setting('registration_min_units') #>> '{}')::int, 0),
    'max_units', coalesce((public.setting('registration_max_units') #>> '{}')::int, 30),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'title', c.title,
                  'units', c.units, 'core', c.is_core) order by c.is_core desc, c.code)
                from public.courses c where c.programme_id = st.programme_id and c.level = lvl
                  and c.semester_no = sem.number and c.active), '[]'::jsonb),
    'carry_overs', coalesce((select jsonb_agg(jsonb_build_object('id', co.course_id, 'code', co.code, 'title', co.title,
                  'units', co.units, 'this_semester', co.semester_no = sem.number) order by co.code)
                from public.carry_overs(adm) co), '[]'::jsonb),
    'registration', case when reg.id is null then null else jsonb_build_object(
       'id', reg.id, 'status', reg.status, 'total_units', reg.total_units, 'submitted_at', reg.submitted_at,
       'reviewed_at', reg.reviewed_at, 'adviser_note', reg.adviser_note,
       'reviewed_by', (select full_name from public.staff where user_id = reg.reviewed_by),
       'courses', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'title', c.title,
                   'units', c.units, 'kind', cr.kind, 'reason', cr.reason) order by c.code), '[]'::jsonb)
                   from public.course_registrations cr join public.courses c on c.id = cr.course_id
                   where cr.registration_id = reg.id)) end);
end $$;

create or replace function public.recount_registration(p_reg uuid)
returns int language sql security definer set search_path = public as $$
  update public.semester_registrations r set total_units = coalesce((
      select sum(c.units) from public.course_registrations cr join public.courses c on c.id = cr.course_id
      where cr.registration_id = r.id), 0)
  where r.id = p_reg returning total_units;
$$;

-- The student picks courses and sends them to the level adviser.
-- Core courses and carry-overs offered this semester are always included.
create or replace function public.submit_registration(p_courses uuid[], p_semester uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare adm text := public.my_admission_no(); opts jsonb; st record; sem uuid; reg record; lvl int;
        want uuid[]; bad int; tot int; mn int; mx int; rid uuid;
begin
  if adm is null then raise exception 'Only a student can register courses.'; end if;
  select * into st from public.students where admission_no = adm;
  sem := coalesce(p_semester, public.current_semester_id());
  opts := public.registration_options(adm, sem);
  if jsonb_array_length(opts -> 'blocks') > 0 then raise exception '%', opts -> 'blocks' ->> 0; end if;
  select * into reg from public.semester_registrations where admission_no = adm and semester_id = sem for update;
  if reg.status = 'approved' then raise exception 'Your course form is approved and locked. See your level adviser for changes.'; end if;
  if reg.status = 'submitted' then raise exception 'Your courses are waiting for your level adviser. They can return them to you for changes.'; end if;
  lvl := (opts -> 'student' ->> 'level')::int;

  -- What may be picked: this level's courses for the semester, plus carry-overs offered now.
  want := array(select distinct x from unnest(coalesce(p_courses, '{}') ||
            array(select (c ->> 'id')::uuid from jsonb_array_elements(opts -> 'courses') c where (c ->> 'core')::boolean) ||
            array(select (c ->> 'id')::uuid from jsonb_array_elements(opts -> 'carry_overs') c where (c ->> 'this_semester')::boolean)) x);
  select count(*) into bad from unnest(want) x
   where x not in (select (c ->> 'id')::uuid from jsonb_array_elements(opts -> 'courses') c)
     and x not in (select (c ->> 'id')::uuid from jsonb_array_elements(opts -> 'carry_overs') c where (c ->> 'this_semester')::boolean);
  if bad > 0 then raise exception 'One of those courses is not offered to you this semester. Your level adviser can add it.'; end if;
  if coalesce(array_length(want, 1), 0) = 0 then raise exception 'Pick at least one course.'; end if;

  select coalesce(sum(c.units), 0) into tot from public.courses c where c.id = any(want);
  mn := (opts ->> 'min_units')::int; mx := (opts ->> 'max_units')::int;
  if tot > mx then raise exception 'That is % units. The most you can register is %.', tot, mx; end if;
  if tot < mn then raise exception 'That is % units. You need at least %.', tot, mn; end if;

  if reg.id is null then
    insert into public.semester_registrations (admission_no, semester_id, programme_id, level)
    values (adm, sem, st.programme_id, lvl) returning id into rid;
  else
    rid := reg.id;
    update public.semester_registrations set status = 'submitted', submitted_at = now() where id = rid;
    delete from public.course_registrations where registration_id = rid and kind <> 'added';
  end if;
  insert into public.course_registrations (registration_id, admission_no, semester_id, course_id, kind)
  select rid, adm, sem, x,
         case when x in (select (c ->> 'id')::uuid from jsonb_array_elements(opts -> 'carry_overs') c) then 'carry_over' else 'normal' end
  from unnest(want) x
  on conflict (admission_no, semester_id, course_id) do nothing;
  perform public.recount_registration(rid);
  return public.registration_options(adm, sem);
end $$;

-- Adviser adds a course outside the student's list (or over the unit limit),
-- with a reason. Only while the form is not yet approved.
create or replace function public.adviser_add_course(p_reg uuid, p_course uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from public.semester_registrations where id = p_reg for update;
  if r is null then raise exception 'Registration not found.'; end if;
  if not public.can_advise(r.programme_id) then raise exception 'Only the level adviser can add courses.'; end if;
  if r.status = 'approved' then raise exception 'This course form is approved. Unlock it first.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for adding the course.'; end if;
  if not exists (select 1 from public.courses where id = p_course and active) then raise exception 'Course not found.'; end if;
  insert into public.course_registrations (registration_id, admission_no, semester_id, course_id, kind, reason, added_by)
  values (p_reg, r.admission_no, r.semester_id, p_course, 'added', p_reason, auth.uid())
  on conflict (admission_no, semester_id, course_id) do update set kind = 'added', reason = excluded.reason, added_by = excluded.added_by;
  perform public.recount_registration(p_reg);
  return public.registration_options(r.admission_no, r.semester_id);
end $$;

create or replace function public.adviser_drop_course(p_reg uuid, p_course uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from public.semester_registrations where id = p_reg for update;
  if r is null then raise exception 'Registration not found.'; end if;
  if not public.can_advise(r.programme_id) then raise exception 'Only the level adviser can drop courses.'; end if;
  if r.status = 'approved' then raise exception 'This course form is approved. Unlock it first.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for dropping the course.'; end if;
  perform set_config('arrida.note', p_reason, true);
  delete from public.course_registrations where registration_id = p_reg and course_id = p_course;
  perform public.recount_registration(p_reg);
  return public.registration_options(r.admission_no, r.semester_id);
end $$;

-- Approve (locks the form) or return it to the student with a note.
create or replace function public.review_registration(p_reg uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from public.semester_registrations where id = p_reg for update;
  if r is null then raise exception 'Registration not found.'; end if;
  if not public.can_advise(r.programme_id) then raise exception 'Only the level adviser can approve course forms.'; end if;
  if r.status <> 'submitted' then raise exception 'This course form is not waiting for review.'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Say what the student should change.'; end if;
  if not exists (select 1 from public.course_registrations where registration_id = p_reg) then
    raise exception 'This course form has no courses.';
  end if;
  update public.semester_registrations
     set status = case when p_approve then 'approved' else 'returned' end,
         reviewed_by = auth.uid(), reviewed_at = now(), adviser_note = p_note
   where id = p_reg;
  return public.registration_options(r.admission_no, r.semester_id);
end $$;

-- The registrar can reopen an approved form for a correction.
create or replace function public.unlock_registration(p_reg uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can unlock an approved course form.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for unlocking.'; end if;
  update public.semester_registrations set status = 'returned', adviser_note = 'Unlocked: ' || p_reason,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_reg and status = 'approved';
  if not found then raise exception 'That course form is not approved.'; end if;
end $$;

-- The adviser's list: forms for the programmes they advise.
create or replace function public.registration_queue(p_semester uuid default null, p_status text default 'submitted')
returns table (id uuid, admission_no text, matric_no text, name text, programme text, level int, status text,
               total_units int, courses int, carry_overs int, submitted_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.admission_no, s.matric_no, trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')),
         p.name, r.level, r.status, r.total_units,
         (select count(*)::int from public.course_registrations c where c.registration_id = r.id),
         (select count(*)::int from public.course_registrations c where c.registration_id = r.id and c.kind = 'carry_over'),
         r.submitted_at
  from public.semester_registrations r
  join public.students s on s.admission_no = r.admission_no
  join public.programmes p on p.id = r.programme_id
  where r.semester_id = coalesce(p_semester, public.current_semester_id())
    and (p_status is null or r.status = p_status)
    and public.can_advise(r.programme_id)
  order by p.name, r.level, r.submitted_at;
$$;

-- What the printed course form shows. Only an approved form prints.
create or replace function public.course_form(p_reg uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; o jsonb;
begin
  select * into r from public.semester_registrations where id = p_reg;
  if r is null then raise exception 'Registration not found.'; end if;
  if r.admission_no is distinct from public.my_admission_no() and not public.can_advise(r.programme_id) then
    raise exception 'You can only print your own course form.';
  end if;
  if r.status <> 'approved' then raise exception 'The course form prints once your level adviser approves it.'; end if;
  o := public.registration_options(r.admission_no, r.semester_id);
  return o || jsonb_build_object('verify_code', (select verify_code from public.students where admission_no = r.admission_no),
                                 'passport_url', (select passport_url from public.students where admission_no = r.admission_no));
end $$;

-- ---------------------------------------------------------------- timetables
create table if not exists public.timetable_slots (
  id          uuid primary key default gen_random_uuid(),
  semester_id uuid not null references public.semesters(id) on delete cascade,
  course_id   uuid not null references public.courses(id) on delete cascade,
  day_of_week int  not null check (day_of_week between 1 and 7),   -- 1 Monday
  starts_at   time not null,
  ends_at     time not null,
  venue       text not null,
  lecturer_id uuid references public.staff(user_id) on delete set null,
  note        text,
  created_by  uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists timetable_slots_sem on public.timetable_slots (semester_id, day_of_week);

create table if not exists public.exam_timetable (
  id             uuid primary key default gen_random_uuid(),
  semester_id    uuid not null references public.semesters(id) on delete cascade,
  course_id      uuid not null references public.courses(id) on delete cascade,
  exam_date      date not null,
  starts_at      time not null,
  ends_at        time not null,
  venue          text not null,
  invigilator_id uuid references public.staff(user_id) on delete set null,
  note           text,
  created_by     uuid references auth.users(id) default auth.uid(),
  created_at     timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (semester_id, course_id)
);
create index if not exists exam_timetable_sem on public.exam_timetable (semester_id, exam_date);

-- Clash warnings. Nothing is blocked: the officer sees each clash and decides.
-- kind: lecturer, venue, class (same programme and level), students (exams only:
-- students registered for both courses).
create or replace function public.timetable_clashes(p_semester uuid default null)
returns table (timetable text, kind text, first_id uuid, second_id uuid, detail text)
language sql stable security definer set search_path = public as $$
  with sem as (select coalesce(p_semester, public.current_semester_id()) id),
  t as (select s.*, c.code, c.programme_id, c.level, lower(trim(s.venue)) v
        from public.timetable_slots s join public.courses c on c.id = s.course_id where s.semester_id = (select id from sem)),
  e as (select x.*, c.code, c.programme_id, c.level, lower(trim(x.venue)) v
        from public.exam_timetable x join public.courses c on c.id = x.course_id where x.semester_id = (select id from sem)),
  tp as (select a.*, b.id b_id, b.code b_code, b.lecturer_id b_lect, b.v b_v, b.programme_id b_prog, b.level b_level
         from t a join t b on a.id < b.id and a.day_of_week = b.day_of_week
          and a.starts_at < b.ends_at and b.starts_at < a.ends_at),
  ep as (select a.*, b.id b_id, b.code b_code, b.invigilator_id b_inv, b.v b_v, b.programme_id b_prog, b.level b_level, b.course_id b_course
         from e a join e b on a.id < b.id and a.exam_date = b.exam_date
          and a.starts_at < b.ends_at and b.starts_at < a.ends_at)
  select 'lectures', 'lecturer', id, b_id, code || ' and ' || b_code || ' have the same lecturer at the same time'
    from tp where lecturer_id is not null and lecturer_id = b_lect
  union all
  select 'lectures', 'venue', id, b_id, code || ' and ' || b_code || ' are in ' || trim(venue) || ' at the same time' from tp where v = b_v
  union all
  select 'lectures', 'class', id, b_id, code || ' and ' || b_code || ' are for the same class at the same time'
    from tp where programme_id = b_prog and level = b_level
  union all
  select 'exams', 'invigilator', id, b_id, code || ' and ' || b_code || ' have the same invigilator at the same time'
    from ep where invigilator_id is not null and invigilator_id = b_inv
  union all
  select 'exams', 'venue', id, b_id, code || ' and ' || b_code || ' are in ' || trim(venue) || ' at the same time' from ep where v = b_v
  union all
  select 'exams', 'class', id, b_id, code || ' and ' || b_code || ' are for the same class at the same time'
    from ep where programme_id = b_prog and level = b_level
  union all
  select 'exams', 'students', id, b_id, n || ' student(s) registered for both ' || code || ' and ' || b_code
    from (select ep.*, (select count(*) from public.course_registrations r1 join public.course_registrations r2
                         on r2.admission_no = r1.admission_no and r2.semester_id = r1.semester_id
                        where r1.course_id = ep.course_id and r2.course_id = ep.b_course
                          and r1.semester_id = ep.semester_id) n from ep) z
    where n > 0 and not (programme_id = b_prog and level = b_level);
$$;

-- The signed-in person's week and exams: a student's registered courses
-- (or their class's courses before registering), a lecturer's own slots.
create or replace function public.my_timetable(p_semester uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare sem uuid := coalesce(p_semester, public.current_semester_id()); adm text := public.my_admission_no();
        st record; ids uuid[];
begin
  if adm is not null then
    select * into st from public.students where admission_no = adm;
    ids := array(select course_id from public.course_registrations where admission_no = adm and semester_id = sem);
    if coalesce(array_length(ids, 1), 0) = 0 then
      ids := array(select c.id from public.courses c join public.semesters s on s.id = sem
                   where c.programme_id = st.programme_id and c.level = coalesce(st.current_level, 1)
                     and c.semester_no = s.number and c.active);
    end if;
  else
    ids := array(select course_id from public.lecturer_courses where user_id = auth.uid() and semester_id = sem
                 union select course_id from public.timetable_slots where lecturer_id = auth.uid() and semester_id = sem
                 union select course_id from public.exam_timetable where invigilator_id = auth.uid() and semester_id = sem);
  end if;
  return jsonb_build_object('semester', public.semester_label(sem),
    'lectures', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'day', t.day_of_week, 'starts', to_char(t.starts_at, 'HH24:MI'),
          'ends', to_char(t.ends_at, 'HH24:MI'), 'venue', t.venue, 'code', c.code, 'title', c.title,
          'lecturer', (select full_name from public.staff where user_id = t.lecturer_id)) order by t.day_of_week, t.starts_at)
       from public.timetable_slots t join public.courses c on c.id = t.course_id
       where t.semester_id = sem and t.course_id = any(ids)), '[]'::jsonb),
    'exams', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'date', x.exam_date, 'starts', to_char(x.starts_at, 'HH24:MI'),
          'ends', to_char(x.ends_at, 'HH24:MI'), 'venue', x.venue, 'code', c.code, 'title', c.title) order by x.exam_date, x.starts_at)
       from public.exam_timetable x join public.courses c on c.id = x.course_id
       where x.semester_id = sem and x.course_id = any(ids)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- attendance
create table if not exists public.class_meetings (
  id          uuid primary key default gen_random_uuid(),
  course_id   uuid not null references public.courses(id) on delete cascade,
  semester_id uuid not null references public.semesters(id) on delete cascade,
  held_on     date not null default current_date,
  starts_at   time not null default '08:00',
  topic       text,
  opened_by   uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (course_id, semester_id, held_on, starts_at)
);
create index if not exists class_meetings_course on public.class_meetings (course_id, semester_id);

alter table public.attendance add column if not exists course_id  uuid references public.courses(id);
alter table public.attendance add column if not exists meeting_id uuid references public.class_meetings(id) on delete cascade;
alter table public.attendance add column if not exists marked_at  timestamptz;
create unique index if not exists attendance_one_mark on public.attendance (meeting_id, admission_no) where meeting_id is not null;
create index if not exists attendance_course on public.attendance (course_id, admission_no) where course_id is not null;

-- Portal exams can be tied to a course; then attendance counts for sitting it.
alter table public.exams add column if not exists course_id uuid references public.courses(id);

-- Lecturer opens a class meeting (one per course, day and start time).
create or replace function public.open_meeting(p_course uuid, p_held_on date default current_date,
                                               p_starts_at time default '08:00', p_topic text default null,
                                               p_semester uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare sem uuid := coalesce(p_semester, public.current_semester_id()); mid uuid;
begin
  if not public.can_teach(p_course, sem) then raise exception 'Only a lecturer assigned to this course can take its register.'; end if;
  if p_held_on > current_date then raise exception 'A class can''t be marked before the day it holds.'; end if;
  insert into public.class_meetings (course_id, semester_id, held_on, starts_at, topic)
  values (p_course, sem, p_held_on, p_starts_at, p_topic)
  on conflict (course_id, semester_id, held_on, starts_at) do update set topic = coalesce(excluded.topic, public.class_meetings.topic)
  returning id into mid;
  return mid;
end $$;

-- The register: students registered for the course this semester, and their mark.
create or replace function public.meeting_register(p_meeting uuid)
returns table (admission_no text, matric_no text, name text, status text)
language plpgsql stable security definer set search_path = public as $$
declare m record;
begin
  select * into m from public.class_meetings where id = p_meeting;
  if m is null then raise exception 'Class not found.'; end if;
  if not public.can_teach(m.course_id, m.semester_id) then raise exception 'Only the course''s lecturer can see this register.'; end if;
  return query
    select s.admission_no, s.matric_no, trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')), a.status
    from public.course_registrations cr
    join public.semester_registrations r on r.id = cr.registration_id and r.status = 'approved'
    join public.students s on s.admission_no = cr.admission_no
    left join public.attendance a on a.meeting_id = m.id and a.admission_no = s.admission_no
    where cr.course_id = m.course_id and cr.semester_id = m.semester_id
    order by coalesce(s.matric_no, s.admission_no);
end $$;

-- Save marks: [{"adm": "...", "status": "Present|Late|Absent|Excused"}].
-- Only students on the register; corrections after attendance_edit_days go to the HOD.
create or replace function public.mark_attendance(p_meeting uuid, p_marks jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare m record; days int; n int;
begin
  select * into m from public.class_meetings where id = p_meeting;
  if m is null then raise exception 'Class not found.'; end if;
  if not public.can_teach(m.course_id, m.semester_id) then raise exception 'Only the course''s lecturer can take this register.'; end if;
  days := coalesce((public.setting('attendance_edit_days') #>> '{}')::int, 7);
  if current_date - m.held_on > days and not public.has_role('hod') then
    raise exception 'This register is more than % days old. Ask the head of department to correct it.', days;
  end if;
  if exists (select 1 from jsonb_array_elements(p_marks) x where x ->> 'status' not in ('Present', 'Late', 'Absent', 'Excused')) then
    raise exception 'Marks are Present, Late, Absent or Excused.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_marks) x where not exists (
      select 1 from public.course_registrations cr join public.semester_registrations r on r.id = cr.registration_id and r.status = 'approved'
      where cr.admission_no = x ->> 'adm' and cr.course_id = m.course_id and cr.semester_id = m.semester_id)) then
    raise exception 'One of those students is not registered for this course.';
  end if;
  insert into public.attendance (date, admission_no, status, marked_by, course_id, meeting_id, marked_at)
  select m.held_on, x ->> 'adm', x ->> 'status', auth.uid(), m.course_id, m.id, now()
  from jsonb_array_elements(p_marks) x
  on conflict (meeting_id, admission_no) where meeting_id is not null
  do update set status = excluded.status, marked_by = excluded.marked_by, marked_at = excluded.marked_at;
  get diagnostics n = row_count;
  return n;
end $$;

-- Attendance per course for a student. Present and Late count as attended;
-- Excused is left out. A class counts once its register is taken; a student
-- with no mark in a taken register counts as absent.
create or replace function public.attendance_figures(p_adm text, p_semester uuid)
returns table (course_id uuid, code text, title text, held int, attended int, excused int, percent numeric)
language sql stable security definer set search_path = public as $$
  select c.id, c.code, c.title, count(m.id)::int,
         count(*) filter (where a.status in ('Present', 'Late'))::int,
         count(*) filter (where a.status = 'Excused')::int,
         case when count(m.id) - count(*) filter (where a.status = 'Excused') = 0 then null
              else round(100.0 * count(*) filter (where a.status in ('Present', 'Late'))
                         / (count(m.id) - count(*) filter (where a.status = 'Excused')), 1) end
  from public.course_registrations cr
  join public.courses c on c.id = cr.course_id
  left join public.class_meetings m on m.course_id = cr.course_id and m.semester_id = cr.semester_id
        and exists (select 1 from public.attendance t where t.meeting_id = m.id)   -- register taken
  left join public.attendance a on a.meeting_id = m.id and a.admission_no = cr.admission_no
  where cr.admission_no = p_adm and cr.semester_id = p_semester
  group by c.id, c.code, c.title;
$$;

create or replace function public.my_attendance(p_semester uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare adm text := public.my_admission_no(); sem uuid := coalesce(p_semester, public.current_semester_id());
        mn int := coalesce((public.setting('min_attendance_percent') #>> '{}')::int, 0);
begin
  if adm is null then raise exception 'Only a student has an attendance record.'; end if;
  return jsonb_build_object('semester', public.semester_label(sem), 'minimum', mn,
    'courses', coalesce((select jsonb_agg(jsonb_build_object('code', f.code, 'title', f.title, 'held', f.held,
         'attended', f.attended, 'excused', f.excused, 'percent', f.percent,
         'short', mn > 0 and f.percent is not null and f.percent < mn) order by f.code)
       from public.attendance_figures(adm, sem) f), '[]'::jsonb));
end $$;

-- For the lecturer: every registered student's figure for one course.
create or replace function public.course_attendance(p_course uuid, p_semester uuid default null)
returns table (admission_no text, matric_no text, name text, held int, attended int, excused int, percent numeric, short boolean)
language plpgsql stable security definer set search_path = public as $$
declare sem uuid := coalesce(p_semester, public.current_semester_id());
        mn int := coalesce((public.setting('min_attendance_percent') #>> '{}')::int, 0);
begin
  if not public.can_teach(p_course, sem) then raise exception 'Only the course''s lecturer can see its attendance.'; end if;
  return query
    select s.admission_no, s.matric_no, trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')),
           f.held, f.attended, f.excused, f.percent, mn > 0 and f.percent is not null and f.percent < mn
    from public.course_registrations cr
    join public.students s on s.admission_no = cr.admission_no
    cross join lateral public.attendance_figures(cr.admission_no, sem) f
    where cr.course_id = p_course and cr.semester_id = sem and f.course_id = p_course
    order by coalesce(s.matric_no, s.admission_no);
end $$;

-- Can this student sit the exam for this course? Registered (approved form) and
-- at or above the minimum attendance. With no classes held yet, attendance passes.
create or replace function public.attendance_allows_exam(p_adm text, p_course uuid, p_semester uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare sem uuid := coalesce(p_semester, public.current_semester_id()); f record; c record;
        mn int := coalesce((public.setting('min_attendance_percent') #>> '{}')::int, 0);
begin
  select code into c from public.courses where id = p_course;
  if not exists (select 1 from public.course_registrations cr
                 join public.semester_registrations r on r.id = cr.registration_id and r.status = 'approved'
                 where cr.admission_no = p_adm and cr.course_id = p_course and cr.semester_id = sem) then
    return jsonb_build_object('allowed', false, 'reason', 'You are not registered for ' || c.code || ' on an approved course form.');
  end if;
  if mn = 0 then return jsonb_build_object('allowed', true); end if;
  select * into f from public.attendance_figures(p_adm, sem) where course_id = p_course;
  if f.percent is not null and f.percent < mn then
    return jsonb_build_object('allowed', false, 'percent', f.percent,
      'reason', 'Your attendance in ' || c.code || ' is ' || f.percent || '%. You need ' || mn || '% to sit the exam. See your lecturer or head of department.');
  end if;
  return jsonb_build_object('allowed', true, 'percent', f.percent);
end $$;

-- Portal exams: the fee rule as before, and for an exam tied to a course,
-- registration and the attendance rule. Exams with no course behave as now.
create or replace function public.get_exam_questions(p_exam uuid)
returns table (id bigint, question text, option_a text, option_b text, option_c text, option_d text)
language plpgsql volatile security definer set search_path = public as $$
declare ok jsonb; ex record;
begin
  if not public.is_admin() then
    if not exists (
        select 1 from public.exams e join public.students s on s.course_applied = e.course
        where e.id = p_exam and e.status = 'Open' and s.user_id = auth.uid()) then
      raise exception 'This exam is not open for you.';
    end if;
    ok := public.fees_allow(public.my_admission_no(), 'exams');
    if not (ok ->> 'allowed')::boolean then raise exception '%', ok ->> 'reason'; end if;
    select * into ex from public.exams where exams.id = p_exam;
    if ex.course_id is not null then
      ok := public.attendance_allows_exam(public.my_admission_no(), ex.course_id);
      if not (ok ->> 'allowed')::boolean then raise exception '%', ok ->> 'reason'; end if;
    end if;
  end if;
  return query
    select q.id, q.question, q.option_a, q.option_b, q.option_c, q.option_d
    from public.questions q where q.exam_id = p_exam order by q.id;
end $$;

-- ---------------------------------------------------------------- audit
do $$ declare t text; begin
  foreach t in array array['semester_registrations','course_registrations','timetable_slots','exam_timetable','class_meetings']
  loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- access
alter table public.semester_registrations enable row level security;
alter table public.course_registrations   enable row level security;
alter table public.timetable_slots        enable row level security;
alter table public.exam_timetable         enable row level security;
alter table public.class_meetings         enable row level security;

drop policy if exists "own or adviser reads" on public.semester_registrations;
create policy "own or adviser reads" on public.semester_registrations for select to authenticated
  using (admission_no = public.my_admission_no() or public.can_advise(programme_id) or public.has_role('exams_officer'));
drop policy if exists "own, adviser or lecturer reads" on public.course_registrations;
create policy "own, adviser or lecturer reads" on public.course_registrations for select to authenticated
  using (admission_no = public.my_admission_no() or public.can_teach(course_id, semester_id) or public.has_role('exams_officer')
         or exists (select 1 from public.semester_registrations r where r.id = registration_id and public.can_advise(r.programme_id)));

drop policy if exists "signed-in reads" on public.timetable_slots;
create policy "signed-in reads" on public.timetable_slots for select to authenticated using (true);
drop policy if exists "hod or exams officer edits" on public.timetable_slots;
create policy "hod or exams officer edits" on public.timetable_slots for all to authenticated
  using (public.has_role('hod') or public.has_role('exams_officer'))
  with check (public.has_role('hod') or public.has_role('exams_officer'));

drop policy if exists "signed-in reads" on public.exam_timetable;
create policy "signed-in reads" on public.exam_timetable for select to authenticated using (true);
drop policy if exists "exams officer edits" on public.exam_timetable;
create policy "exams officer edits" on public.exam_timetable for all to authenticated
  using (public.has_role('exams_officer')) with check (public.has_role('exams_officer'));

drop policy if exists "lecturer reads" on public.class_meetings;
create policy "lecturer reads" on public.class_meetings for select to authenticated
  using (public.can_teach(course_id, semester_id) or exists (
    select 1 from public.course_registrations cr where cr.course_id = class_meetings.course_id
      and cr.semester_id = class_meetings.semester_id and cr.admission_no = public.my_admission_no()));

drop policy if exists "lecturer reads course marks" on public.attendance;
create policy "lecturer reads course marks" on public.attendance for select to authenticated
  using (course_id is not null and exists (select 1 from public.class_meetings m where m.id = meeting_id
                                           and public.can_teach(m.course_id, m.semester_id)));

-- Registrations and marks change only through the functions above.
revoke all on public.semester_registrations, public.course_registrations, public.class_meetings from anon, authenticated;
grant select on public.semester_registrations, public.course_registrations, public.class_meetings to authenticated;
revoke all on public.timetable_slots, public.exam_timetable from anon;
grant select, insert, update, delete on public.timetable_slots, public.exam_timetable to authenticated;
grant all on public.semester_registrations, public.course_registrations, public.class_meetings,
  public.timetable_slots, public.exam_timetable to service_role;

revoke execute on function public.recount_registration(uuid), public.attendance_figures(text, uuid),
  public.carry_overs(text) from public, anon, authenticated;
revoke execute on function public.can_advise(uuid), public.can_teach(uuid, uuid), public.current_semester_id(),
  public.semester_label(uuid), public.registration_window(uuid), public.registration_options(text, uuid),
  public.submit_registration(uuid[], uuid), public.adviser_add_course(uuid, uuid, text),
  public.adviser_drop_course(uuid, uuid, text), public.review_registration(uuid, boolean, text),
  public.unlock_registration(uuid, text), public.registration_queue(uuid, text), public.course_form(uuid),
  public.timetable_clashes(uuid), public.my_timetable(uuid), public.open_meeting(uuid, date, time, text, uuid),
  public.meeting_register(uuid), public.mark_attendance(uuid, jsonb), public.my_attendance(uuid),
  public.course_attendance(uuid, uuid), public.attendance_allows_exam(text, uuid, uuid), public.get_exam_questions(uuid)
  from public, anon;
grant execute on function public.can_advise(uuid), public.can_teach(uuid, uuid), public.current_semester_id(),
  public.semester_label(uuid), public.registration_window(uuid), public.registration_options(text, uuid),
  public.submit_registration(uuid[], uuid), public.adviser_add_course(uuid, uuid, text),
  public.adviser_drop_course(uuid, uuid, text), public.review_registration(uuid, boolean, text),
  public.unlock_registration(uuid, text), public.registration_queue(uuid, text), public.course_form(uuid),
  public.timetable_clashes(uuid), public.my_timetable(uuid), public.open_meeting(uuid, date, time, text, uuid),
  public.meeting_register(uuid), public.mark_attendance(uuid, jsonb), public.my_attendance(uuid),
  public.course_attendance(uuid, uuid), public.attendance_allows_exam(text, uuid, uuid), public.get_exam_questions(uuid)
  to authenticated, service_role;
grant execute on function public.recount_registration(uuid), public.attendance_figures(text, uuid),
  public.carry_overs(text) to service_role;
