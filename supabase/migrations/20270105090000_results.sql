-- Phase 5: results.
--   Result sheets per course and semester. The lecturer enters CA and exam
--   scores, or the CBT score fills the exam column. The sheet then goes
--   lecturer -> head of department -> exams officer -> academic board ->
--   registrar, who publishes. Each step can send it back with a note.
--   Published scores are locked: a change is an amendment with a reason and
--   two approvals, and the old and new scores are both kept.
--   Publishing works out GPA, CGPA, standing and carry-overs.
--
-- Additive: new tables, one new column on exams, new settings. The old
-- scores and results tables are not changed. Runs after
-- 20270104090000_teaching.sql.

-- ---------------------------------------------------------------- settings
insert into public.college_settings (key, value, label, help, sort_order) values
  ('ca_max', '40', 'Most marks for continuous assessment (CA)',
   'School to confirm. CA and exam add up to 100. Applies to result sheets opened after a change.', 50),
  ('exam_max', '60', 'Most marks for the exam',
   'School to confirm. CA and exam add up to 100. A CBT score is scaled to this.', 51),
  ('probation_cgpa', '2.00', 'CGPA below which a student is on probation',
   'School to confirm. Worked out each time results are published.', 52),
  ('withdraw_cgpa', '1.00', 'CGPA below which a student is advised to withdraw',
   'School to confirm. A student on probation who is still below the probation CGPA the next semester is also advised to withdraw.', 53)
on conflict (key) do nothing;

-- A portal exam can name its semester, so the CBT score goes on the right sheet.
alter table public.exams add column if not exists semester_id uuid references public.semesters(id);

-- ---------------------------------------------------------------- helpers
-- Head of department for this programme (a HOD with no programme covers all).
create or replace function public.is_hod_for(p_programme uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('admin') or exists (
    select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
    where r.user_id = auth.uid() and s.active and r.role = 'hod'
      and (r.programme_id is null or r.programme_id = p_programme));
$$;

-- The lecturer assigned to a course this semester (admin passes every check).
-- Only they enter and submit its scores, so the HOD who approves a sheet is
-- never also the one who filled it in.
create or replace function public.is_course_lecturer(p_course uuid, p_semester uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('admin') or exists (
    select 1 from public.lecturer_courses lc join public.staff s on s.user_id = lc.user_id
    where lc.course_id = p_course and lc.semester_id = p_semester and lc.user_id = auth.uid() and s.active);
$$;

-- Phase 4 let any HOD act for any course. Keep a HOD to their own programme.
create or replace function public.can_teach(p_course uuid, p_semester uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_hod_for((select programme_id from public.courses where id = p_course)) or exists (
    select 1 from public.lecturer_courses lc join public.staff s on s.user_id = lc.user_id
    where lc.course_id = p_course and lc.semester_id = p_semester and lc.user_id = auth.uid() and s.active);
$$;

-- Who can see a course's result sheet: its lecturer, the HOD, the exams
-- officer and the registrar (admin passes every check).
create or replace function public.can_view_results(p_course uuid, p_semester uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select (p_semester is not null and public.is_course_lecturer(p_course, p_semester))
      or public.has_role('exams_officer') or public.has_role('registrar')
      or public.is_hod_for((select programme_id from public.courses where id = p_course));
$$;

-- Sort key for semesters: session name, then semester number.
create or replace function public.semester_key(p_semester uuid)
returns text language sql stable security definer set search_path = public as $$
  select a.name || '-' || s.number from public.semesters s join public.academic_sessions a on a.id = s.session_id where s.id = p_semester;
$$;

-- Grade for a total, from the grading scale. The total is rounded to a whole
-- mark first, so 74.5 counts as 75. A total between two bands takes the lower.
create or replace function public.grade_for(p_total numeric)
returns table (grade text, point numeric, remark text)
language sql stable security definer set search_path = public as $$
  select g.grade, g.point, g.remark from public.grading_scale g
  where g.min_score <= round(p_total) order by g.min_score desc limit 1;
$$;

-- Problems with the grading scale, for the setup page: overlaps and marks
-- that no band covers.
create or replace function public.grading_scale_problems()
returns table (problem text)
language sql stable security definer set search_path = public as $$
  select a.grade || ' and ' || b.grade || ' overlap'
  from public.grading_scale a join public.grading_scale b on a.id < b.id
   and a.min_score <= b.max_score and b.min_score <= a.max_score
  union all
  select 'No grade covers ' || m || ' marks'
  from generate_series(0, 100) m
  where not exists (select 1 from public.grading_scale g where m between g.min_score and g.max_score);
$$;

-- ---------------------------------------------------------------- tables
create table if not exists public.result_sheets (
  id            uuid primary key default gen_random_uuid(),
  course_id     uuid not null references public.courses(id),
  semester_id   uuid references public.semesters(id),
  is_legacy     boolean not null default false,   -- scores copied from the old scores table
  status        text not null default 'draft'
                check (status in ('draft', 'submitted', 'hod_approved', 'checked', 'board_approved', 'published')),
  ca_max        numeric not null default 40,
  exam_max      numeric not null default 60,
  return_note   text,
  returned_by   uuid references auth.users(id),
  returned_at   timestamptz,
  submitted_by  uuid references auth.users(id),
  submitted_at  timestamptz,
  hod_by        uuid references auth.users(id),
  hod_at        timestamptz,
  checked_by    uuid references auth.users(id),
  checked_at    timestamptz,
  board_ref     text,                              -- the academic board's decision, e.g. meeting and minute
  board_by      uuid references auth.users(id),
  board_at      timestamptz,
  published_by  uuid references auth.users(id),
  published_at  timestamptz,
  created_by    uuid references auth.users(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  check (is_legacy or semester_id is not null),
  check (ca_max >= 0 and exam_max >= 0 and (is_legacy or ca_max + exam_max = 100))
);
create unique index if not exists result_sheets_one on public.result_sheets (course_id, semester_id) where not is_legacy;
create unique index if not exists result_sheets_legacy on public.result_sheets (course_id) where is_legacy;
create index if not exists result_sheets_sem on public.result_sheets (semester_id, status);

create table if not exists public.result_sheet_steps (
  id          bigserial primary key,
  sheet_id    uuid not null references public.result_sheets(id) on delete cascade,
  action      text not null,
  from_status text,
  to_status   text,
  by_user     uuid references auth.users(id) default auth.uid(),
  at          timestamptz not null default now(),
  note        text
);
create index if not exists result_sheet_steps_sheet on public.result_sheet_steps (sheet_id);

create table if not exists public.result_entries (
  id              uuid primary key default gen_random_uuid(),
  sheet_id        uuid not null references public.result_sheets(id) on delete cascade,
  admission_no    text not null references public.students(admission_no),
  ca_score        numeric check (ca_score >= 0),
  exam_score      numeric check (exam_score >= 0),
  total           numeric generated always as (
                    case when ca_score is null and exam_score is null then null
                         else coalesce(ca_score, 0) + coalesce(exam_score, 0) end) stored,
  status          text not null default 'normal' check (status in ('normal', 'absent', 'withheld')),
  exam_source     text not null default 'manual' check (exam_source in ('manual', 'cbt', 'legacy')),
  cbt_result_id   bigint references public.results(id) on delete set null,
  grade           text,
  point           numeric,
  remark          text,
  legacy_score_id bigint,
  legacy_grade    text,                            -- the grade the old table showed
  updated_by      uuid references auth.users(id),
  updated_at      timestamptz not null default now(),
  unique (sheet_id, admission_no)
);
create index if not exists result_entries_student on public.result_entries (admission_no);

create table if not exists public.result_amendments (
  id            uuid primary key default gen_random_uuid(),
  entry_id      uuid not null references public.result_entries(id),
  sheet_id      uuid not null references public.result_sheets(id),
  admission_no  text not null references public.students(admission_no),
  old_ca        numeric, old_exam numeric, old_total numeric, old_grade text, old_status text,
  new_ca        numeric, new_exam numeric, new_status text not null default 'normal'
                check (new_status in ('normal', 'absent', 'withheld')),
  new_total     numeric, new_grade text,           -- filled when applied
  reason        text not null,
  status        text not null default 'pending' check (status in ('pending', 'first_approved', 'applied', 'rejected')),
  requested_by  uuid references auth.users(id) default auth.uid(),
  requested_at  timestamptz not null default now(),
  first_by      uuid references auth.users(id), first_at timestamptz, first_note text,
  second_by     uuid references auth.users(id), second_at timestamptz, second_note text,
  rejected_by   uuid references auth.users(id), rejected_at timestamptz, reject_note text
);
create unique index if not exists result_amendments_open on public.result_amendments (entry_id) where status in ('pending', 'first_approved');
create index if not exists result_amendments_status on public.result_amendments (status);

create table if not exists public.semester_results (
  admission_no  text not null references public.students(admission_no),
  semester_id   uuid not null references public.semesters(id),
  units_taken   int not null default 0,
  units_passed  int not null default 0,
  units_failed  int not null default 0,
  points        numeric not null default 0,
  gpa           numeric(4,2),
  cum_units     int not null default 0,
  cum_points    numeric not null default 0,
  cgpa          numeric(4,2),
  standing      text not null default 'good' check (standing in ('good', 'probation', 'withdraw')),
  computed_at   timestamptz not null default now(),
  primary key (admission_no, semester_id)
);

-- ---------------------------------------------------------------- locks
-- Entries are graded from the scale on every write, and can only change
-- while their sheet is a draft. Publishing and approved amendments open the
-- lock for one sheet inside their own transaction.
create or replace function public.result_entry_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare sh record; g record;
begin
  select * into sh from public.result_sheets where id = coalesce(new.sheet_id, old.sheet_id);
  if sh.status <> 'draft' and coalesce(current_setting('arrida.results_unlock', true), '') <> sh.id::text then
    raise exception 'This result sheet is % and locked. A change needs an amendment.', replace(sh.status, '_', ' ');
  end if;
  if tg_op = 'DELETE' then
    if sh.status <> 'draft' then raise exception 'Published results are never deleted.'; end if;
    return old;
  end if;
  if new.ca_score > sh.ca_max then raise exception 'CA is out of %, and % was entered.', sh.ca_max, new.ca_score; end if;
  if new.exam_score > sh.exam_max then raise exception 'The exam is out of %, and % was entered.', sh.exam_max, new.exam_score; end if;
  if new.status = 'withheld' then
    new.grade := null; new.point := null; new.remark := 'Withheld';
  elsif new.status = 'absent' then
    select * into g from public.grade_for(0);
    new.grade := g.grade; new.point := 0; new.remark := 'Absent';
  elsif new.total is null and new.ca_score is null and new.exam_score is null then
    new.grade := null; new.point := null; new.remark := null;
  else
    select * into g from public.grade_for(coalesce(new.ca_score, 0) + coalesce(new.exam_score, 0));
    new.grade := g.grade; new.point := g.point; new.remark := g.remark;
  end if;
  new.updated_at := now();
  if tg_op = 'UPDATE' then new.updated_by := coalesce(auth.uid(), new.updated_by); end if;
  return new;
end $$;
drop trigger if exists guard on public.result_entries;
create trigger guard before insert or update or delete on public.result_entries
  for each row execute function public.result_entry_guard();

create or replace function public.result_sheet_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'published' then raise exception 'Published result sheets are never deleted.'; end if;
    return old;
  end if;
  if old.status = 'published' and (new.status <> 'published' or new.course_id <> old.course_id
      or new.semester_id is distinct from old.semester_id or new.ca_max <> old.ca_max or new.exam_max <> old.exam_max) then
    raise exception 'A published result sheet can''t be reopened or changed.';
  end if;
  if new.status = 'draft' and old.status = 'draft' and (new.ca_max <> old.ca_max or new.exam_max <> old.exam_max)
     and exists (select 1 from public.result_entries where sheet_id = new.id and (ca_score is not null or exam_score is not null)) then
    raise exception 'Scores are already entered, so the CA and exam maximums can''t change.';
  end if;
  return new;
end $$;
drop trigger if exists guard on public.result_sheets;
create trigger guard before update or delete on public.result_sheets
  for each row execute function public.result_sheet_guard();

-- ---------------------------------------------------------------- GPA
-- Works out every semester's GPA, CGPA and standing for one student from
-- published sheets, in semester order. Withheld results are left out; an
-- absence counts as a fail. Earlier results copied from the old scores
-- table have no semester and are not counted.
create or replace function public.recompute_semester_results(p_adm text)
returns void language plpgsql security definer set search_path = public as $$
declare s record; cu int := 0; cp numeric := 0; prev text := 'good'; st text; cg numeric;
        prob numeric := coalesce((public.setting('probation_cgpa') #>> '{}')::numeric, 2);
        wd numeric := coalesce((public.setting('withdraw_cgpa') #>> '{}')::numeric, 1);
begin
  for s in
    select sh.semester_id,
           coalesce(sum(c.units) filter (where e.status <> 'withheld' and e.point is not null), 0)::int taken,
           coalesce(sum(c.units) filter (where e.status = 'normal' and e.point > 0), 0)::int passed,
           coalesce(sum(c.units * e.point) filter (where e.status <> 'withheld' and e.point is not null), 0) pts
    from public.result_entries e
    join public.result_sheets sh on sh.id = e.sheet_id and sh.status = 'published' and not sh.is_legacy
    join public.courses c on c.id = sh.course_id
    where e.admission_no = p_adm
    group by sh.semester_id
    order by public.semester_key(sh.semester_id)
  loop
    cu := cu + s.taken; cp := cp + s.pts;
    cg := case when cu > 0 then round(cp / cu, 2) end;
    st := case when cg is null then 'good'
               when cg < wd then 'withdraw'
               when cg < prob and prev in ('probation', 'withdraw') then 'withdraw'
               when cg < prob then 'probation'
               else 'good' end;
    insert into public.semester_results (admission_no, semester_id, units_taken, units_passed, units_failed, points, gpa,
                                         cum_units, cum_points, cgpa, standing, computed_at)
    values (p_adm, s.semester_id, s.taken, s.passed, s.taken - s.passed, s.pts,
            case when s.taken > 0 then round(s.pts / s.taken, 2) end, cu, cp, cg, st, now())
    on conflict (admission_no, semester_id) do update set
      units_taken = excluded.units_taken, units_passed = excluded.units_passed, units_failed = excluded.units_failed,
      points = excluded.points, gpa = excluded.gpa, cum_units = excluded.cum_units, cum_points = excluded.cum_points,
      cgpa = excluded.cgpa, standing = excluded.standing, computed_at = now();
    prev := st;
  end loop;
end $$;

-- Copies a published entry's outcome to the course registration, which is
-- what carry_overs() reads: a failed or missed course is carried over until passed.
create or replace function public.set_result_outcome(p_entry uuid)
returns void language sql security definer set search_path = public as $$
  update public.course_registrations cr
     set outcome = case e.status when 'withheld' then 'withheld' when 'absent' then 'absent'
                                 else case when e.point > 0 then 'passed' else 'failed' end end
  from public.result_entries e join public.result_sheets sh on sh.id = e.sheet_id
  where e.id = p_entry and sh.semester_id is not null
    and cr.admission_no = e.admission_no and cr.course_id = sh.course_id and cr.semester_id = sh.semester_id;
$$;

-- ---------------------------------------------------------------- sheets
-- Adds students with an approved course form for the course to a draft sheet.
create or replace function public.sync_result_roster(p_sheet uuid)
returns int language plpgsql security definer set search_path = public as $$
declare sh record; n int;
begin
  select * into sh from public.result_sheets where id = p_sheet;
  if sh.status <> 'draft' or sh.is_legacy then return 0; end if;
  insert into public.result_entries (sheet_id, admission_no)
  select sh.id, cr.admission_no
  from public.course_registrations cr
  join public.semester_registrations r on r.id = cr.registration_id and r.status = 'approved'
  where cr.course_id = sh.course_id and cr.semester_id = sh.semester_id
  on conflict (sheet_id, admission_no) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Lecturer (or exams officer) opens the sheet for a course this semester.
create or replace function public.open_result_sheet(p_course uuid, p_semester uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare sem uuid := coalesce(p_semester, public.current_semester_id()); sid uuid;
        ca numeric := coalesce((public.setting('ca_max') #>> '{}')::numeric, 40);
        ex numeric := coalesce((public.setting('exam_max') #>> '{}')::numeric, 60);
begin
  if sem is null then raise exception 'No current semester is set.'; end if;
  if not (public.is_course_lecturer(p_course, sem) or public.has_role('exams_officer')) then
    raise exception 'Only a lecturer assigned to this course can open its result sheet.';
  end if;
  if ca + ex <> 100 then raise exception 'The CA and exam maximums in College setup add up to %, not 100.', ca + ex; end if;
  select id into sid from public.result_sheets where course_id = p_course and semester_id = sem and not is_legacy;
  if sid is null then
    insert into public.result_sheets (course_id, semester_id, ca_max, exam_max) values (p_course, sem, ca, ex) returning id into sid;
    insert into public.result_sheet_steps (sheet_id, action, to_status) values (sid, 'open', 'draft');
  end if;
  perform public.sync_result_roster(sid);
  return sid;
end $$;

-- Everything the sheet page shows.
create or replace function public.result_sheet(p_sheet uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh record;
begin
  select s.*, c.code, c.title, c.units, c.programme_id, p.name programme
    into sh from public.result_sheets s join public.courses c on c.id = s.course_id
    join public.programmes p on p.id = c.programme_id where s.id = p_sheet;
  if sh.id is null then raise exception 'Result sheet not found.'; end if;
  if not public.can_view_results(sh.course_id, sh.semester_id) then raise exception 'You can''t see this result sheet.'; end if;
  if sh.status = 'draft' then perform public.sync_result_roster(sh.id); end if;
  return jsonb_build_object(
    'id', sh.id, 'status', sh.status, 'is_legacy', sh.is_legacy, 'code', sh.code, 'title', sh.title, 'units', sh.units,
    'programme', sh.programme, 'semester', coalesce(public.semester_label(sh.semester_id), 'Earlier results'),
    'ca_max', sh.ca_max, 'exam_max', sh.exam_max, 'return_note', sh.return_note, 'board_ref', sh.board_ref,
    'published_at', sh.published_at,
    'can_edit', sh.status = 'draft' and sh.semester_id is not null and public.is_course_lecturer(sh.course_id, sh.semester_id),
    'can_act', case sh.status
       when 'draft' then sh.semester_id is not null and public.is_course_lecturer(sh.course_id, sh.semester_id)
       when 'submitted' then public.is_hod_for(sh.programme_id)
       when 'hod_approved' then public.has_role('exams_officer')
       when 'checked' then public.has_role('exams_officer') or public.has_role('registrar')
       when 'board_approved' then public.has_role('registrar')
       else false end,
    'can_amend', sh.status = 'published' and ((sh.semester_id is not null and public.is_course_lecturer(sh.course_id, sh.semester_id))
                 or public.has_role('exams_officer') or public.is_hod_for(sh.programme_id)),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'admission_no', e.admission_no, 'matric_no', st.matric_no,
          'name', trim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')),
          'ca', e.ca_score, 'exam', e.exam_score, 'total', e.total, 'status', e.status, 'source', e.exam_source,
          'grade', e.grade, 'point', e.point, 'remark', e.remark,
          'amendment', (select a.status from public.result_amendments a where a.entry_id = e.id and a.status in ('pending', 'first_approved')))
        order by coalesce(st.matric_no, st.admission_no))
       from public.result_entries e join public.students st on st.admission_no = e.admission_no where e.sheet_id = sh.id), '[]'::jsonb),
    'steps', coalesce((select jsonb_agg(jsonb_build_object('action', x.action, 'to', x.to_status, 'at', x.at, 'note', x.note,
          'by', (select full_name from public.staff where user_id = x.by_user)) order by x.at, x.id)
       from public.result_sheet_steps x where x.sheet_id = sh.id), '[]'::jsonb));
end $$;

-- Lecturer saves scores: [{"adm": "...", "ca": 25, "exam": 40, "status": "normal|absent|withheld"}].
-- Leaving out "ca" or "exam" keeps what is there; null clears it.
create or replace function public.save_result_scores(p_sheet uuid, p_scores jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare sh record; x jsonb; n int := 0;
begin
  select * into sh from public.result_sheets where id = p_sheet for update;
  if sh.id is null then raise exception 'Result sheet not found.'; end if;
  if sh.semester_id is null or not public.is_course_lecturer(sh.course_id, sh.semester_id) then
    raise exception 'Only the course''s lecturer can enter scores.';
  end if;
  if sh.status <> 'draft' then raise exception 'This result sheet has been sent on. It can be changed once it is returned to you.'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_scores, '[]'::jsonb)) loop
    if coalesce(x ->> 'status', 'normal') not in ('normal', 'absent', 'withheld') then
      raise exception 'A result is normal, absent or withheld.';
    end if;
    if (x ? 'ca' and jsonb_typeof(x -> 'ca') not in ('number', 'null'))
       or (x ? 'exam' and jsonb_typeof(x -> 'exam') not in ('number', 'null')) then
      raise exception 'Scores must be numbers.';
    end if;
    update public.result_entries e set
      ca_score   = case when x ? 'ca' then (x ->> 'ca')::numeric else e.ca_score end,
      exam_score = case when x ? 'exam' then (x ->> 'exam')::numeric else e.exam_score end,
      exam_source = case when x ? 'exam' and (x ->> 'exam')::numeric is distinct from e.exam_score then 'manual' else e.exam_source end,
      cbt_result_id = case when x ? 'exam' and (x ->> 'exam')::numeric is distinct from e.exam_score then null else e.cbt_result_id end,
      status     = coalesce(x ->> 'status', e.status)
    where e.sheet_id = sh.id and e.admission_no = x ->> 'adm';
    if not found then raise exception 'Student % is not on this result sheet.', x ->> 'adm'; end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Fill the exam column from the course's CBT (portal exams linked to the
-- course), scaled to the exam maximum. Scores the lecturer typed are kept.
create or replace function public.fill_exam_from_cbt(p_sheet uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh record; filled int; missing int;
begin
  select * into sh from public.result_sheets where id = p_sheet for update;
  if sh.id is null then raise exception 'Result sheet not found.'; end if;
  if sh.semester_id is null or not public.is_course_lecturer(sh.course_id, sh.semester_id) then
    raise exception 'Only the course''s lecturer can fill scores.';
  end if;
  if sh.status <> 'draft' then raise exception 'This result sheet has been sent on.'; end if;
  if not exists (select 1 from public.exams where course_id = sh.course_id) then
    raise exception 'No CBT exam is linked to this course.';
  end if;
  with cbt as (
    select distinct on (r.admission_no) r.admission_no, r.id, r.score, r.total
    from public.results r join public.exams x on x.id = r.exam_id
    where x.course_id = sh.course_id and (x.semester_id is null or x.semester_id = sh.semester_id) and r.total > 0
    order by r.admission_no, r.date desc, r.id desc)
  update public.result_entries e
     set exam_score = round(cbt.score / cbt.total * sh.exam_max, 1), exam_source = 'cbt', cbt_result_id = cbt.id
    from cbt
   where e.sheet_id = sh.id and e.admission_no = cbt.admission_no and e.status = 'normal'
     and (e.exam_score is null or e.exam_source = 'cbt');
  get diagnostics filled = row_count;
  select count(*) into missing from public.result_entries e
   where e.sheet_id = sh.id and e.status = 'normal' and e.exam_score is null;
  return jsonb_build_object('filled', filled, 'missing', missing);
end $$;

-- Move a sheet along the approval chain, or send it back.
--   submit       draft          -> submitted       the course's lecturer
--   hod_approve  submitted      -> hod_approved    head of department
--   check        hod_approved   -> checked         exams officer
--   board        checked        -> board_approved  exams officer or registrar, with the board's decision
--   publish      board_approved -> published       registrar
--   return       any of the above but draft -> draft, by whoever acts at that stage, with a note
create or replace function public.advance_result_sheet(p_sheet uuid, p_action text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh record; prog uuid; nxt text; ok boolean; e record; incomplete int;
begin
  select * into sh from public.result_sheets where id = p_sheet for update;
  if sh.id is null then raise exception 'Result sheet not found.'; end if;
  if sh.is_legacy then raise exception 'Earlier results copied from the old system are already published.'; end if;
  select programme_id into prog from public.courses where id = sh.course_id;

  ok := case sh.status
    when 'draft' then public.is_course_lecturer(sh.course_id, sh.semester_id)
    when 'submitted' then public.is_hod_for(prog)
    when 'hod_approved' then public.has_role('exams_officer')
    when 'checked' then public.has_role('exams_officer') or public.has_role('registrar')
    when 'board_approved' then public.has_role('registrar')
    else false end;

  if p_action = 'return' then
    if sh.status in ('draft', 'published') then raise exception 'This result sheet can''t be returned.'; end if;
    if not ok then raise exception 'Only the person at this step can send the sheet back.'; end if;
    if coalesce(trim(p_note), '') = '' then raise exception 'Say what needs to change.'; end if;
    update public.result_sheets set status = 'draft', return_note = p_note, returned_by = auth.uid(), returned_at = now() where id = sh.id;
    insert into public.result_sheet_steps (sheet_id, action, from_status, to_status, note) values (sh.id, 'return', sh.status, 'draft', p_note);
    return public.result_sheet(sh.id);
  end if;

  nxt := case p_action
    when 'submit' then case when sh.status = 'draft' then 'submitted' end
    when 'hod_approve' then case when sh.status = 'submitted' then 'hod_approved' end
    when 'check' then case when sh.status = 'hod_approved' then 'checked' end
    when 'board' then case when sh.status = 'checked' then 'board_approved' end
    when 'publish' then case when sh.status = 'board_approved' then 'published' end end;
  if nxt is null then
    raise exception 'This result sheet is % and can''t be %.', replace(sh.status, '_', ' '),
      case p_action when 'submit' then 'submitted' when 'hod_approve' then 'approved by the HOD' when 'check' then 'checked'
                    when 'board' then 'marked as approved by the board' when 'publish' then 'published' else p_action end;
  end if;
  if not ok then
    raise exception '%', case sh.status
      when 'draft' then 'Only the course''s lecturer can submit this sheet.'
      when 'submitted' then 'Only the head of department can approve this sheet.'
      when 'hod_approved' then 'Only the exams officer can check this sheet.'
      when 'checked' then 'Only the exams officer or registrar can record the board''s decision.'
      else 'Only the registrar can publish results.' end;
  end if;

  if p_action = 'submit' then
    perform public.sync_result_roster(sh.id);
    if not exists (select 1 from public.result_entries where sheet_id = sh.id) then
      raise exception 'No students are on this sheet yet.';
    end if;
    select count(*) into incomplete from public.result_entries
     where sheet_id = sh.id and status = 'normal' and (ca_score is null or exam_score is null);
    if incomplete > 0 then
      raise exception '% student(s) have no CA or exam score. Enter a score, or mark them absent or withheld.', incomplete;
    end if;
    update public.result_sheets set status = nxt, submitted_by = auth.uid(), submitted_at = now(), return_note = null where id = sh.id;
  elsif p_action = 'hod_approve' then
    update public.result_sheets set status = nxt, hod_by = auth.uid(), hod_at = now() where id = sh.id;
  elsif p_action = 'check' then
    update public.result_sheets set status = nxt, checked_by = auth.uid(), checked_at = now() where id = sh.id;
  elsif p_action = 'board' then
    if coalesce(trim(p_note), '') = '' then raise exception 'Record the board''s decision, for example the meeting date and minute number.'; end if;
    update public.result_sheets set status = nxt, board_ref = p_note, board_by = auth.uid(), board_at = now() where id = sh.id;
  elsif p_action = 'publish' then
    -- Grade every entry once more from today's scale, then lock.
    perform set_config('arrida.results_unlock', sh.id::text, true);
    update public.result_entries set updated_at = now() where sheet_id = sh.id;
    perform set_config('arrida.results_unlock', '', true);
    update public.result_sheets set status = nxt, published_by = auth.uid(), published_at = now() where id = sh.id;
    for e in select id, admission_no from public.result_entries where sheet_id = sh.id loop
      perform public.set_result_outcome(e.id);
      perform public.recompute_semester_results(e.admission_no);
    end loop;
  end if;
  insert into public.result_sheet_steps (sheet_id, action, from_status, to_status, note) values (sh.id, p_action, sh.status, nxt, p_note);
  return public.result_sheet(sh.id);
end $$;

-- Staff list of sheets they can see, with what waits on them.
create or replace function public.result_sheets_queue(p_semester uuid default null, p_status text default null)
returns table (id uuid, course_id uuid, code text, title text, programme text, level int, status text,
               students int, entered int, waiting_on_me boolean, return_note text, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, c.id, c.code, c.title, p.name, c.level, s.status,
         (select count(*)::int from public.result_entries e where e.sheet_id = s.id),
         (select count(*)::int from public.result_entries e where e.sheet_id = s.id
            and (e.status <> 'normal' or (e.ca_score is not null and e.exam_score is not null))),
         case s.status
           when 'draft' then public.is_course_lecturer(s.course_id, s.semester_id)
           when 'submitted' then public.is_hod_for(c.programme_id)
           when 'hod_approved' then public.has_role('exams_officer')
           when 'checked' then public.has_role('exams_officer') or public.has_role('registrar')
           when 'board_approved' then public.has_role('registrar') else false end,
         s.return_note,
         greatest(s.created_at, s.submitted_at, s.hod_at, s.checked_at, s.board_at, s.published_at, s.returned_at)
  from public.result_sheets s
  join public.courses c on c.id = s.course_id
  join public.programmes p on p.id = c.programme_id
  where not s.is_legacy and s.semester_id = coalesce(p_semester, public.current_semester_id())
    and (p_status is null or s.status = p_status)
    and public.can_view_results(s.course_id, s.semester_id)
  order by p.name, c.level, c.code;
$$;

-- ---------------------------------------------------------------- amendments
-- Ask to change a published score. Needs a reason; the old score is kept.
create or replace function public.request_result_amendment(p_entry uuid, p_ca numeric, p_exam numeric,
                                                           p_status text default 'normal', p_reason text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare e record; sh record; prog uuid; aid uuid;
begin
  select * into e from public.result_entries where id = p_entry;
  if e.id is null then raise exception 'Result not found.'; end if;
  select * into sh from public.result_sheets where id = e.sheet_id;
  select programme_id into prog from public.courses where id = sh.course_id;
  if not ((sh.semester_id is not null and public.is_course_lecturer(sh.course_id, sh.semester_id))
          or public.has_role('exams_officer') or public.is_hod_for(prog)) then
    raise exception 'Only the course''s lecturer, the HOD or the exams officer can ask for an amendment.';
  end if;
  if sh.status <> 'published' then raise exception 'This result isn''t published yet, so it can be corrected on the sheet.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the amendment.'; end if;
  if coalesce(p_status, 'normal') not in ('normal', 'absent', 'withheld') then raise exception 'A result is normal, absent or withheld.'; end if;
  if p_ca < 0 or p_ca > sh.ca_max then raise exception 'CA is out of %.', sh.ca_max; end if;
  if p_exam < 0 or p_exam > sh.exam_max then raise exception 'The exam is out of %.', sh.exam_max; end if;
  if coalesce(p_status, 'normal') = 'normal' and (p_ca is null or p_exam is null) then raise exception 'Give both the CA and exam scores.'; end if;
  if p_ca is not distinct from e.ca_score and p_exam is not distinct from e.exam_score and coalesce(p_status, 'normal') = e.status then
    raise exception 'That is the score already published.';
  end if;
  if exists (select 1 from public.result_amendments where entry_id = e.id and status in ('pending', 'first_approved')) then
    raise exception 'An amendment for this result is already waiting.';
  end if;
  insert into public.result_amendments (entry_id, sheet_id, admission_no, old_ca, old_exam, old_total, old_grade, old_status,
                                        new_ca, new_exam, new_status, reason)
  values (e.id, sh.id, e.admission_no, e.ca_score, e.exam_score, e.total, e.grade, e.status,
          p_ca, p_exam, coalesce(p_status, 'normal'), p_reason)
  returning id into aid;
  return aid;
end $$;

-- Two approvals, by two different people, neither of them the one who asked:
-- first the HOD or exams officer, then the registrar, who applies it.
-- Either can reject with a note.
create or replace function public.review_result_amendment(p_amendment uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a record; sh record; prog uuid; e record;
begin
  select * into a from public.result_amendments where id = p_amendment for update;
  if a.id is null then raise exception 'Amendment not found.'; end if;
  if a.status not in ('pending', 'first_approved') then raise exception 'This amendment is already %.', a.status; end if;
  select * into sh from public.result_sheets where id = a.sheet_id;
  select programme_id into prog from public.courses where id = sh.course_id;
  if a.requested_by = auth.uid() then raise exception 'Someone other than the person who asked must approve an amendment.'; end if;

  if a.status = 'pending' then
    if not (public.is_hod_for(prog) or public.has_role('exams_officer')) then
      raise exception 'The first approval is by the HOD or the exams officer.';
    end if;
  else
    if not public.has_role('registrar') then raise exception 'The second approval is by the registrar.'; end if;
    if a.first_by = auth.uid() then raise exception 'The second approval must be by a different person from the first.'; end if;
  end if;

  if not p_approve then
    if coalesce(trim(p_note), '') = '' then raise exception 'Say why the amendment is rejected.'; end if;
    update public.result_amendments set status = 'rejected', rejected_by = auth.uid(), rejected_at = now(), reject_note = p_note where id = a.id;
  elsif a.status = 'pending' then
    update public.result_amendments set status = 'first_approved', first_by = auth.uid(), first_at = now(), first_note = p_note where id = a.id;
  else
    perform set_config('arrida.results_unlock', sh.id::text, true);
    update public.result_entries set ca_score = a.new_ca, exam_score = a.new_exam, status = a.new_status,
           exam_source = case when sh.is_legacy then exam_source else 'manual' end, cbt_result_id = null
     where id = a.entry_id returning * into e;
    perform set_config('arrida.results_unlock', '', true);
    update public.result_amendments set status = 'applied', second_by = auth.uid(), second_at = now(), second_note = p_note,
           new_total = e.total, new_grade = e.grade where id = a.id;
    perform public.set_result_outcome(a.entry_id);
    perform public.recompute_semester_results(a.admission_no);
  end if;
  return (select to_jsonb(x) from public.result_amendments x where x.id = a.id);
end $$;

create or replace function public.result_amendments_queue(p_status text default null)
returns table (id uuid, admission_no text, matric_no text, name text, code text, semester text,
               old_ca numeric, old_exam numeric, old_total numeric, old_grade text, old_status text,
               new_ca numeric, new_exam numeric, new_status text, new_total numeric, new_grade text,
               reason text, status text, requested_by text, requested_at timestamptz,
               first_by text, reject_note text, waiting_on_me boolean)
language sql stable security definer set search_path = public as $$
  select a.id, a.admission_no, st.matric_no, trim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')),
         c.code, coalesce(public.semester_label(sh.semester_id), 'Earlier results'),
         a.old_ca, a.old_exam, a.old_total, a.old_grade, a.old_status, a.new_ca, a.new_exam, a.new_status, a.new_total, a.new_grade,
         a.reason, a.status, (select full_name from public.staff where user_id = a.requested_by), a.requested_at,
         (select full_name from public.staff where user_id = a.first_by), a.reject_note,
         a.requested_by is distinct from auth.uid() and case a.status
           when 'pending' then public.is_hod_for(c.programme_id) or public.has_role('exams_officer')
           when 'first_approved' then public.has_role('registrar') and a.first_by is distinct from auth.uid()
           else false end
  from public.result_amendments a
  join public.result_sheets sh on sh.id = a.sheet_id
  join public.courses c on c.id = sh.course_id
  join public.students st on st.admission_no = a.admission_no
  where (p_status is null or a.status = p_status)
    and (public.can_view_results(sh.course_id, sh.semester_id) or a.requested_by = auth.uid())
  order by a.requested_at desc;
$$;

-- ---------------------------------------------------------------- student view
-- Published results only, by semester, with GPA, CGPA, standing and carry-overs.
create or replace function public.results_for(p_adm text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'student', (select jsonb_build_object('admission_no', s.admission_no, 'matric_no', s.matric_no,
        'name', trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')),
        'programme', (select name from public.programmes where id = s.programme_id), 'level', s.current_level)
      from public.students s where s.admission_no = p_adm),
    'semesters', coalesce((select jsonb_agg(jsonb_build_object(
        'semester', public.semester_label(r.semester_id), 'gpa', r.gpa, 'cgpa', r.cgpa, 'standing', r.standing,
        'units_taken', r.units_taken, 'units_passed', r.units_passed, 'units_failed', r.units_failed,
        'courses', (select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'title', c.title, 'units', c.units,
              'ca', e.ca_score, 'exam', e.exam_score, 'total', e.total, 'grade', e.grade, 'point', e.point, 'remark', e.remark)
              order by c.code), '[]'::jsonb)
           from public.result_entries e join public.result_sheets sh on sh.id = e.sheet_id and sh.status = 'published'
           join public.courses c on c.id = sh.course_id
           where e.admission_no = p_adm and sh.semester_id = r.semester_id and not sh.is_legacy))
        order by public.semester_key(r.semester_id))
      from public.semester_results r where r.admission_no = p_adm), '[]'::jsonb),
    'earlier', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'title', c.title, 'units', c.units,
          'ca', e.ca_score, 'exam', e.exam_score, 'total', e.total, 'grade', e.grade, 'remark', e.remark) order by c.code)
       from public.result_entries e join public.result_sheets sh on sh.id = e.sheet_id and sh.is_legacy and sh.status = 'published'
       join public.courses c on c.id = sh.course_id where e.admission_no = p_adm), '[]'::jsonb),
    'carry_overs', coalesce((select jsonb_agg(jsonb_build_object('code', co.code, 'title', co.title, 'units', co.units) order by co.code)
       from public.carry_overs(p_adm) co), '[]'::jsonb),
    'scale', (select jsonb_agg(jsonb_build_object('grade', g.grade, 'min', g.min_score, 'max', g.max_score, 'point', g.point, 'remark', g.remark)
       order by g.min_score desc) from public.grading_scale g));
$$;

create or replace function public.my_results()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare adm text := public.my_admission_no();
begin
  if adm is null then raise exception 'Only a student has results.'; end if;
  return public.results_for(adm);
end $$;

create or replace function public.student_results(p_adm text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare prog uuid;
begin
  select programme_id into prog from public.students where admission_no = p_adm;
  if not found then raise exception 'Student not found.'; end if;
  if p_adm is distinct from public.my_admission_no() and not (public.can_advise(prog) or public.is_hod_for(prog)
     or public.has_role('exams_officer') or public.has_role('registrar')) then
    raise exception 'You can''t see this student''s results.';
  end if;
  return public.results_for(p_adm);
end $$;

-- ---------------------------------------------------------------- audit
do $$ declare t text; begin
  foreach t in array array['result_sheets','result_entries','result_amendments','semester_results']
  loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- access
alter table public.result_sheets      enable row level security;
alter table public.result_sheet_steps enable row level security;
alter table public.result_entries     enable row level security;
alter table public.result_amendments  enable row level security;
alter table public.semester_results   enable row level security;

-- Is this sheet published? Used by the student's read policy, which can't see sheets.
create or replace function public.result_sheet_published(p_sheet uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.result_sheets where id = p_sheet and status = 'published');
$$;

drop policy if exists "staff on the chain read" on public.result_sheets;
create policy "staff on the chain read" on public.result_sheets for select to authenticated
  using (public.can_view_results(course_id, semester_id));
drop policy if exists "staff on the chain read" on public.result_sheet_steps;
create policy "staff on the chain read" on public.result_sheet_steps for select to authenticated
  using (exists (select 1 from public.result_sheets s where s.id = sheet_id and public.can_view_results(s.course_id, s.semester_id)));
drop policy if exists "staff or own published" on public.result_entries;
create policy "staff or own published" on public.result_entries for select to authenticated
  using ((admission_no = public.my_admission_no() and public.result_sheet_published(sheet_id))
         or exists (select 1 from public.result_sheets s where s.id = sheet_id
                    and public.can_view_results(s.course_id, s.semester_id)));
drop policy if exists "staff on the chain read" on public.result_amendments;
create policy "staff on the chain read" on public.result_amendments for select to authenticated
  using (requested_by = auth.uid() or exists (select 1 from public.result_sheets s where s.id = sheet_id
                 and public.can_view_results(s.course_id, s.semester_id)));
drop policy if exists "own or staff read" on public.semester_results;
create policy "own or staff read" on public.semester_results for select to authenticated
  using (admission_no = public.my_admission_no() or public.has_role('exams_officer') or public.has_role('registrar')
         or exists (select 1 from public.students s where s.admission_no = semester_results.admission_no
                    and (public.can_advise(s.programme_id) or public.is_hod_for(s.programme_id))));

-- Results change only through the functions above.
revoke all on public.result_sheets, public.result_sheet_steps, public.result_entries,
  public.result_amendments, public.semester_results from anon, authenticated;
grant select on public.result_sheets, public.result_sheet_steps, public.result_entries,
  public.result_amendments, public.semester_results to authenticated;
grant all on public.result_sheets, public.result_sheet_steps, public.result_entries,
  public.result_amendments, public.semester_results to service_role;
grant usage, select on sequence public.result_sheet_steps_id_seq to service_role;

revoke execute on function public.recompute_semester_results(text), public.set_result_outcome(uuid),
  public.sync_result_roster(uuid), public.results_for(text), public.result_entry_guard(), public.result_sheet_guard()
  from public, anon, authenticated;
revoke execute on function public.is_course_lecturer(uuid, uuid), public.result_sheet_published(uuid), public.is_hod_for(uuid), public.can_view_results(uuid, uuid), public.semester_key(uuid),
  public.grade_for(numeric), public.grading_scale_problems(), public.open_result_sheet(uuid, uuid), public.result_sheet(uuid),
  public.save_result_scores(uuid, jsonb), public.fill_exam_from_cbt(uuid), public.advance_result_sheet(uuid, text, text),
  public.result_sheets_queue(uuid, text), public.request_result_amendment(uuid, numeric, numeric, text, text),
  public.review_result_amendment(uuid, boolean, text), public.result_amendments_queue(text), public.my_results(),
  public.student_results(text)
  from public, anon;
grant execute on function public.is_course_lecturer(uuid, uuid), public.result_sheet_published(uuid), public.is_hod_for(uuid), public.can_view_results(uuid, uuid), public.semester_key(uuid),
  public.grade_for(numeric), public.grading_scale_problems(), public.open_result_sheet(uuid, uuid), public.result_sheet(uuid),
  public.save_result_scores(uuid, jsonb), public.fill_exam_from_cbt(uuid), public.advance_result_sheet(uuid, text, text),
  public.result_sheets_queue(uuid, text), public.request_result_amendment(uuid, numeric, numeric, text, text),
  public.review_result_amendment(uuid, boolean, text), public.result_amendments_queue(text), public.my_results(),
  public.student_results(text)
  to authenticated, service_role;
grant execute on function public.recompute_semester_results(text), public.set_result_outcome(uuid),
  public.sync_result_roster(uuid), public.results_for(text) to service_role;
