-- Phase 6b: clinical and community postings.
--   The postings coordinator keeps a list of facilities (hospitals, health
--   centres, pharmacies, laboratories, communities) and places students at
--   one, with a supervisor and dates, usually for a posting course. The
--   student uploads their logbook; the coordinator reviews it and records the
--   supervisor's score out of 100. On the course's result sheet the lecturer
--   can fill scores from postings, so the supervisor's score goes into the
--   result and through the usual approval chain.
--
-- Additive: new tables, one new setting, one more allowed value for
-- result_entries.exam_source, and one more read policy on the documents
-- bucket. Runs after 20270106090000_progression.sql.

insert into public.college_settings (key, value, label, help, sort_order) values
  ('posting_logbook_required', 'true', 'A posting score counts only once the logbook is approved',
   'School to confirm. true: the result sheet takes a posting score only after the coordinator approves the logbook.', 70)
on conflict (key) do nothing;

-- ---------------------------------------------------------------- helpers
-- Postings coordinator for this programme (one with no programme covers all).
create or replace function public.is_postings_coordinator_for(p_programme uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('admin') or exists (
    select 1 from public.staff_roles r join public.staff s on s.user_id = r.user_id
    where r.user_id = auth.uid() and s.active and r.role = 'postings_coordinator'
      and (r.programme_id is null or p_programme is null or r.programme_id = p_programme));
$$;

-- ---------------------------------------------------------------- tables
create table if not exists public.facilities (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  kind          text not null default 'hospital'
                check (kind in ('hospital', 'health_centre', 'pharmacy', 'laboratory', 'community', 'other')),
  address       text,
  lga           text,
  state         text,
  contact_name  text,
  contact_phone text,
  capacity      int check (capacity is null or capacity > 0),   -- students at one time; blank means no limit
  active        boolean not null default true,
  notes         text,
  created_at    timestamptz not null default now(),
  updated_by    uuid references auth.users(id),
  unique (name, lga)
);

create table if not exists public.postings (
  id                uuid primary key default gen_random_uuid(),
  admission_no      text not null references public.students(admission_no),
  programme_id      uuid references public.programmes(id),
  course_id         uuid references public.courses(id),
  semester_id       uuid references public.semesters(id),
  facility_id       uuid not null references public.facilities(id),
  kind              text not null default 'clinical' check (kind in ('clinical', 'community')),
  starts_on         date not null,
  ends_on           date not null,
  supervisor_name   text,
  supervisor_phone  text,
  status            text not null default 'planned' check (status in ('planned', 'active', 'completed', 'cancelled')),
  score             numeric check (score between 0 and 100),
  score_note        text,
  scored_by         uuid references auth.users(id),
  scored_at         timestamptz,
  logbook_path      text,
  logbook_at        timestamptz,
  logbook_status    text check (logbook_status in ('pending', 'approved', 'rejected')),
  logbook_note      text,
  logbook_by        uuid references auth.users(id),
  logbook_reviewed  timestamptz,
  cancel_note       text,
  created_by        uuid references auth.users(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  check (ends_on >= starts_on),
  check (course_id is null or semester_id is not null)
);
create unique index if not exists postings_one_per_course on public.postings (admission_no, course_id, semester_id)
  where status <> 'cancelled' and course_id is not null;
create index if not exists postings_facility on public.postings (facility_id, starts_on);
create index if not exists postings_student on public.postings (admission_no);
create index if not exists postings_course on public.postings (course_id, semester_id);

-- A posting score can now be the source of a result.
alter table public.result_entries drop constraint if exists result_entries_exam_source_check;
alter table public.result_entries add constraint result_entries_exam_source_check
  check (exam_source in ('manual', 'cbt', 'legacy', 'posting'));
alter table public.result_entries add column if not exists posting_id uuid references public.postings(id) on delete set null;

-- ---------------------------------------------------------------- facilities
create or replace function public.save_facility(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare fid uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not public.is_postings_coordinator_for(null) then raise exception 'Only the postings coordinator can change facilities.'; end if;
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Give the facility a name.'; end if;
  if fid is null then
    insert into public.facilities (name, kind, address, lga, state, contact_name, contact_phone, capacity, active, notes, updated_by)
    values (trim(p ->> 'name'), coalesce(nullif(p ->> 'kind', ''), 'hospital'), nullif(p ->> 'address', ''), nullif(p ->> 'lga', ''),
            nullif(p ->> 'state', ''), nullif(p ->> 'contact_name', ''), nullif(p ->> 'contact_phone', ''),
            nullif(p ->> 'capacity', '')::int, coalesce((p ->> 'active')::boolean, true), nullif(p ->> 'notes', ''), auth.uid())
    returning id into fid;
  else
    update public.facilities set name = trim(p ->> 'name'), kind = coalesce(nullif(p ->> 'kind', ''), kind),
           address = nullif(p ->> 'address', ''), lga = nullif(p ->> 'lga', ''), state = nullif(p ->> 'state', ''),
           contact_name = nullif(p ->> 'contact_name', ''), contact_phone = nullif(p ->> 'contact_phone', ''),
           capacity = nullif(p ->> 'capacity', '')::int, active = coalesce((p ->> 'active')::boolean, active),
           notes = nullif(p ->> 'notes', ''), updated_by = auth.uid()
     where id = fid;
    if not found then raise exception 'Facility not found.'; end if;
  end if;
  return fid;
end $$;

-- ---------------------------------------------------------------- placing
-- Place a student, or change a placement that hasn't been scored.
-- p: {id?, admission_no, facility_id, kind, course_id?, semester_id?, starts_on, ends_on, supervisor_name, supervisor_phone, status?}
create or replace function public.save_posting(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pid uuid := nullif(p ->> 'id', '')::uuid; adm text := p ->> 'admission_no'; st record; f record; prev record; c record;
        s_on date := (p ->> 'starts_on')::date; e_on date := (p ->> 'ends_on')::date;
        crs uuid := nullif(p ->> 'course_id', '')::uuid; sem uuid := nullif(p ->> 'semester_id', '')::uuid;
        busy int; warn text;
begin
  if pid is not null then
    select * into prev from public.postings where id = pid for update;
    if prev.id is null then raise exception 'Posting not found.'; end if;
    if prev.score is not null then raise exception 'This posting is scored, so it can''t be moved.'; end if;
    if prev.status = 'cancelled' then raise exception 'This posting is cancelled.'; end if;
    adm := prev.admission_no;  -- a placement stays with its student
  end if;
  select * into st from public.students where admission_no = adm;
  if st.admission_no is null then raise exception 'Student not found.'; end if;
  if not public.is_postings_coordinator_for(st.programme_id) then raise exception 'Only the postings coordinator can place students.'; end if;
  if st.status <> 'matriculated' then raise exception 'Only a matriculated student can be posted.'; end if;
  select * into f from public.facilities where id = (p ->> 'facility_id')::uuid;
  if f.id is null then raise exception 'Choose a facility.'; end if;
  if not f.active then raise exception '% is not taking students.', f.name; end if;
  if s_on is null or e_on is null then raise exception 'Give the start and end dates.'; end if;
  if e_on < s_on then raise exception 'The posting ends before it starts.'; end if;
  if crs is not null then
    select * into c from public.courses where id = crs;
    if c.id is null then raise exception 'Course not found.'; end if;
    if c.programme_id is distinct from st.programme_id then raise exception 'That course is not in the student''s programme.'; end if;
    sem := coalesce(sem, public.current_semester_id());
    if sem is null then raise exception 'Choose the semester the posting counts for.'; end if;
  end if;
  -- The student can't be in two places at once.
  if exists (select 1 from public.postings x where x.admission_no = st.admission_no and x.status <> 'cancelled'
             and x.id is distinct from pid and x.starts_on <= e_on and x.ends_on >= s_on) then
    raise exception 'The student already has a posting in those dates.';
  end if;
  if f.capacity is not null then
    select count(*) into busy from public.postings x where x.facility_id = f.id and x.status <> 'cancelled'
      and x.id is distinct from pid and x.starts_on <= e_on and x.ends_on >= s_on;
    if busy >= f.capacity then raise exception '% takes % student(s) at a time, and it is full for those dates.', f.name, f.capacity; end if;
  end if;

  if pid is null then
    insert into public.postings (admission_no, programme_id, course_id, semester_id, facility_id, kind, starts_on, ends_on,
                                 supervisor_name, supervisor_phone, status)
    values (st.admission_no, st.programme_id, crs, sem, f.id,
            coalesce(nullif(p ->> 'kind', ''), 'clinical'), s_on, e_on,
            nullif(trim(p ->> 'supervisor_name'), ''), nullif(trim(p ->> 'supervisor_phone'), ''),
            coalesce(nullif(p ->> 'status', ''), 'planned'))
    returning id into pid;
  else
    update public.postings set facility_id = f.id, course_id = crs, semester_id = sem, kind = coalesce(nullif(p ->> 'kind', ''), kind),
           starts_on = s_on, ends_on = e_on, supervisor_name = nullif(trim(p ->> 'supervisor_name'), ''),
           supervisor_phone = nullif(trim(p ->> 'supervisor_phone'), ''),
           status = coalesce(nullif(p ->> 'status', ''), status)
     where id = pid;
  end if;
  if exists (select 1 from public.postings where id = pid and status not in ('planned', 'active', 'completed')) then
    raise exception 'A posting is planned, active or completed. Use cancel to cancel it.';
  end if;
  return jsonb_build_object('id', pid);
end $$;

create or replace function public.cancel_posting(p_posting uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare x record;
begin
  select * into x from public.postings where id = p_posting for update;
  if x.id is null then raise exception 'Posting not found.'; end if;
  if not public.is_postings_coordinator_for(x.programme_id) then raise exception 'Only the postings coordinator can cancel a posting.'; end if;
  if x.score is not null then raise exception 'This posting is scored, so it can''t be cancelled.'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Say why the posting is cancelled.'; end if;
  update public.postings set status = 'cancelled', cancel_note = p_note where id = x.id;
end $$;

-- ---------------------------------------------------------------- logbook and score
-- The student uploads the logbook to their own folder first, then calls this.
create or replace function public.submit_logbook(p_posting uuid, p_path text)
returns void language plpgsql security definer set search_path = public as $$
declare x record;
begin
  select * into x from public.postings where id = p_posting for update;
  if x.id is null or x.admission_no is distinct from public.my_admission_no() then raise exception 'Posting not found.'; end if;
  if x.status = 'cancelled' then raise exception 'This posting is cancelled.'; end if;
  if x.logbook_status = 'approved' then raise exception 'Your logbook is already approved.'; end if;
  if p_path is null or p_path not like 'applications/' || auth.uid()::text || '/%' then
    raise exception 'Upload the logbook to your own folder first.';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'documents' and o.name = p_path) then
    raise exception 'The logbook file wasn''t found. Upload it again.';
  end if;
  update public.postings set logbook_path = p_path, logbook_at = now(), logbook_status = 'pending',
         logbook_note = null, logbook_by = null, logbook_reviewed = null where id = x.id;
end $$;

create or replace function public.review_logbook(p_posting uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare x record;
begin
  select * into x from public.postings where id = p_posting for update;
  if x.id is null then raise exception 'Posting not found.'; end if;
  if not public.is_postings_coordinator_for(x.programme_id) then raise exception 'Only the postings coordinator can review a logbook.'; end if;
  if x.logbook_path is null then raise exception 'No logbook has been uploaded.'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Say what the student needs to fix.'; end if;
  update public.postings set logbook_status = case when p_approve then 'approved' else 'rejected' end,
         logbook_note = nullif(trim(p_note), ''), logbook_by = auth.uid(), logbook_reviewed = now() where id = x.id;
end $$;

-- The coordinator records the supervisor's score out of 100. A score can be
-- corrected until the course's result sheet is sent on; after that, the
-- result sheet's amendment steps apply.
create or replace function public.record_posting_score(p_posting uuid, p_score numeric, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare x record;
begin
  select * into x from public.postings where id = p_posting for update;
  if x.id is null then raise exception 'Posting not found.'; end if;
  if not public.is_postings_coordinator_for(x.programme_id) then raise exception 'Only the postings coordinator can record a supervisor''s score.'; end if;
  if x.status = 'cancelled' then raise exception 'This posting is cancelled.'; end if;
  if p_score is null or p_score < 0 or p_score > 100 then raise exception 'The supervisor''s score is out of 100.'; end if;
  if exists (select 1 from public.result_entries e join public.result_sheets s on s.id = e.sheet_id
             where e.posting_id = x.id and s.status <> 'draft') then
    raise exception 'This score is on a result sheet that has been sent on. A change now needs a result amendment.';
  end if;
  update public.postings set score = p_score, score_note = nullif(trim(p_note), ''), scored_by = auth.uid(), scored_at = now(),
         status = 'completed' where id = x.id;
end $$;

-- On the course's result sheet: CA and exam from the posting score, scaled,
-- so the total equals the supervisor's score. Scores the lecturer typed in
-- for students with no posting are kept.
create or replace function public.fill_from_postings(p_sheet uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh record; filled int; waiting int;
        need_log boolean := coalesce((public.setting('posting_logbook_required') #>> '{}')::boolean, true);
begin
  select * into sh from public.result_sheets where id = p_sheet for update;
  if sh.id is null then raise exception 'Result sheet not found.'; end if;
  if sh.semester_id is null or not public.is_course_lecturer(sh.course_id, sh.semester_id) then
    raise exception 'Only the course''s lecturer can fill scores.';
  end if;
  if sh.status <> 'draft' then raise exception 'This result sheet has been sent on.'; end if;
  if not exists (select 1 from public.postings where course_id = sh.course_id and semester_id = sh.semester_id and status <> 'cancelled') then
    raise exception 'No postings are linked to this course this semester.';
  end if;
  update public.result_entries e
     set ca_score = round(x.score * sh.ca_max / 100, 1), exam_score = round(x.score * sh.exam_max / 100, 1),
         exam_source = 'posting', posting_id = x.id, cbt_result_id = null
    from public.postings x
   where e.sheet_id = sh.id and x.admission_no = e.admission_no and x.course_id = sh.course_id
     and x.semester_id = sh.semester_id and x.status <> 'cancelled' and x.score is not null
     and (not need_log or x.logbook_status = 'approved') and e.status = 'normal';
  get diagnostics filled = row_count;
  select count(*) into waiting from public.result_entries e join public.postings x
      on x.admission_no = e.admission_no and x.course_id = sh.course_id and x.semester_id = sh.semester_id and x.status <> 'cancelled'
   where e.sheet_id = sh.id and e.status = 'normal'
     and (x.score is null or (need_log and x.logbook_status is distinct from 'approved'));
  return jsonb_build_object('filled', filled, 'waiting', waiting);
end $$;

-- ---------------------------------------------------------------- lists
create or replace function public.postings_list(p_semester uuid default null, p_programme uuid default null, p_status text default null)
returns table (id uuid, admission_no text, matric_no text, name text, programme text, level int,
               facility_id uuid, facility text, kind text, course text, semester text, starts_on date, ends_on date,
               supervisor_name text, supervisor_phone text, status text, score numeric,
               logbook_status text, logbook_note text, has_logbook boolean, can_manage boolean)
language sql stable security definer set search_path = public as $$
  select x.id, x.admission_no, st.matric_no, trim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')),
         p.name, st.current_level, f.id, f.name, x.kind, c.code, public.semester_label(x.semester_id),
         x.starts_on, x.ends_on, x.supervisor_name, x.supervisor_phone, x.status, x.score,
         x.logbook_status, x.logbook_note, x.logbook_path is not null, public.is_postings_coordinator_for(x.programme_id)
  from public.postings x
  join public.students st on st.admission_no = x.admission_no
  join public.facilities f on f.id = x.facility_id
  left join public.programmes p on p.id = x.programme_id
  left join public.courses c on c.id = x.course_id
  where (p_semester is null or x.semester_id = p_semester or x.semester_id is null)
    and (p_programme is null or x.programme_id = p_programme)
    and (p_status is null or x.status = p_status)
    and (public.is_postings_coordinator_for(x.programme_id) or public.is_hod_for(x.programme_id)
         or public.has_role('registrar') or public.has_role('exams_officer')
         or (x.course_id is not null and public.is_course_lecturer(x.course_id, x.semester_id)))
  order by x.starts_on desc, st.admission_no;
$$;

-- A signed link to read a logbook, for the coordinator and staff who can see the posting.
create or replace function public.logbook_path(p_posting uuid)
returns text language sql stable security definer set search_path = public as $$
  select x.logbook_path from public.postings x
  where x.id = p_posting and (x.admission_no = public.my_admission_no() or public.is_postings_coordinator_for(x.programme_id)
        or public.is_hod_for(x.programme_id));
$$;

create or replace function public.my_postings()
returns table (id uuid, facility text, facility_kind text, address text, lga text, kind text, course text, semester text,
               starts_on date, ends_on date, supervisor_name text, supervisor_phone text, status text,
               logbook_status text, logbook_note text, has_logbook boolean, score_published numeric)
language sql stable security definer set search_path = public as $$
  select x.id, f.name, f.kind, f.address, f.lga, x.kind, c.code || ' ' || c.title, public.semester_label(x.semester_id),
         x.starts_on, x.ends_on, x.supervisor_name, x.supervisor_phone, x.status, x.logbook_status, x.logbook_note,
         x.logbook_path is not null,
         -- The score shows to the student only through a published result.
         (select e.total from public.result_entries e join public.result_sheets s on s.id = e.sheet_id
          where e.posting_id = x.id and s.status = 'published' limit 1)
  from public.postings x join public.facilities f on f.id = x.facility_id
  left join public.courses c on c.id = x.course_id
  where x.admission_no = public.my_admission_no() and x.status <> 'cancelled'
  order by x.starts_on desc;
$$;

-- ---------------------------------------------------------------- audit
do $$ declare t text; begin
  foreach t in array array['facilities','postings']
  loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- access
alter table public.facilities enable row level security;
alter table public.postings   enable row level security;

drop policy if exists "staff read" on public.facilities;
create policy "staff read" on public.facilities for select to authenticated using (public.is_staff());
drop policy if exists "staff or own read" on public.postings;
create policy "staff or own read" on public.postings for select to authenticated
  using (admission_no = public.my_admission_no() or public.is_postings_coordinator_for(programme_id)
         or public.is_hod_for(programme_id) or public.has_role('registrar') or public.has_role('exams_officer')
         or (course_id is not null and public.is_course_lecturer(course_id, semester_id)));

revoke all on public.facilities, public.postings from anon, authenticated;
grant select on public.facilities, public.postings to authenticated;
grant all on public.facilities, public.postings to service_role;

-- The coordinator (and HOD) can open a student's logbook file.
drop policy if exists "documents: postings staff read logbooks" on storage.objects;
create policy "documents: postings staff read logbooks" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and exists (
    select 1 from public.postings x where x.logbook_path = storage.objects.name
      and (public.is_postings_coordinator_for(x.programme_id) or public.is_hod_for(x.programme_id))));

revoke execute on function public.is_postings_coordinator_for(uuid), public.save_facility(jsonb), public.save_posting(jsonb),
  public.cancel_posting(uuid, text), public.submit_logbook(uuid, text), public.review_logbook(uuid, boolean, text),
  public.record_posting_score(uuid, numeric, text), public.fill_from_postings(uuid),
  public.postings_list(uuid, uuid, text), public.logbook_path(uuid), public.my_postings()
  from public, anon;
grant execute on function public.is_postings_coordinator_for(uuid), public.save_facility(jsonb), public.save_posting(jsonb),
  public.cancel_posting(uuid, text), public.submit_logbook(uuid, text), public.review_logbook(uuid, boolean, text),
  public.record_posting_score(uuid, numeric, text), public.fill_from_postings(uuid),
  public.postings_list(uuid, uuid, text), public.logbook_path(uuid), public.my_postings()
  to authenticated, service_role;
