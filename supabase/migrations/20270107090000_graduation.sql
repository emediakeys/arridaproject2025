-- Phase 7a: final clearance, graduation, certificates, alumni and board exams.
--   A final-year student whose promotion list says "completed" opens final
--   clearance. Each office (department, library, bursary, postings, registry)
--   signs off. The registrar drafts the graduation list for a programme: the
--   system works out each student's CGPA and final class and lists anything
--   that still stops them (a course to pass, money owed, an office not
--   signed). The registrar approves the list with the academic board's
--   decision and the graduation date. Then each graduate's status becomes
--   graduated and they get a certificate number and a code anyone can check.
--   Graduates keep their login, can update their contact details and can
--   join the alumni list.
--
-- Additive: new tables and settings, one more student status (graduated),
-- one more staff role (librarian), two new columns. Runs after
-- 20270106090100_postings.sql.

-- ---------------------------------------------------------------- rules
insert into public.college_settings (key, value, label, help, sort_order) values
  ('final_classes',
   '[{"min": 3.5, "name": "Distinction"}, {"min": 3.0, "name": "Upper Credit"}, {"min": 2.5, "name": "Lower Credit"}, {"min": 2.0, "name": "Pass"}]',
   'Final classes by CGPA',
   'School to confirm. Each class with the lowest CGPA for it. A student below the lowest class does not graduate.', 80),
  ('certificate_format', '"{CODE}/CERT/{PROG}/{YEAR}/{SEQ4}"', 'Certificate number format',
   'School to confirm. {CODE} college code, {PROG} programme code, {YEAR} graduation year, {SEQ4} or {SEQ3} the count for that programme and year.', 81),
  ('graduation_needs_no_balance', 'true', 'A student must owe nothing to graduate',
   'School to confirm. true: any balance on any bill stops graduation.', 82)
on conflict (key) do nothing;

-- ---------------------------------------------------------------- statuses and roles
alter table public.students drop constraint if exists students_status_check;
alter table public.students add constraint students_status_check check (status in
  ('started','applied','admitted','not_admitted','waiting_list','accepted','cleared','matriculated','offer_lapsed','withdrawn','graduated'));
alter table public.students add column if not exists graduated_at date;

alter table public.staff_roles drop constraint if exists staff_roles_role_check;
alter table public.staff_roles add constraint staff_roles_role_check check (role in
  ('admin','registrar','bursar','exams_officer','hod','level_adviser','lecturer','postings_coordinator','librarian'));

-- The professional board that registers a programme's graduates, if any.
alter table public.programmes add column if not exists board_body text;

-- ---------------------------------------------------------------- helpers
-- Has the academic board confirmed that this student finished their final year?
create or replace function public.final_year_done(p_adm text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.level_history h where h.admission_no = p_adm and h.decision = 'completed');
$$;

-- What the student owes on all their bills.
create or replace function public.student_owing(p_adm text)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(b.balance) filter (where b.balance > 0), 0) from public.bill_balances b where b.admission_no = p_adm;
$$;

create or replace function public.final_class_for(p_cgpa numeric)
returns text language sql stable security definer set search_path = public as $$
  select c ->> 'name' from jsonb_array_elements(coalesce(public.setting('final_classes'), '[]'::jsonb)) c
  where p_cgpa is not null and p_cgpa >= (c ->> 'min')::numeric
  order by (c ->> 'min')::numeric desc limit 1;
$$;

-- ---------------------------------------------------------------- clearance
create table if not exists public.clearance_offices (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique check (code ~ '^[A-Z]{2,8}$'),
  name             text not null,
  signer_role      text not null check (signer_role in ('hod','librarian','bursar','postings_coordinator','registrar','admin')),
  needs_no_balance boolean not null default false,   -- the office can sign only when the student owes nothing
  active           boolean not null default true,
  sort_order       int not null default 0
);
insert into public.clearance_offices (code, name, signer_role, needs_no_balance, sort_order) values
  ('DEPT', 'Department', 'hod', false, 10),
  ('LIB', 'Library', 'librarian', false, 20),
  ('BUR', 'Bursary', 'bursar', true, 30),
  ('POST', 'Postings', 'postings_coordinator', false, 40),
  ('REG', 'Registry', 'registrar', false, 50)
on conflict (code) do nothing;

create table if not exists public.clearance_items (
  id           uuid primary key default gen_random_uuid(),
  admission_no text not null references public.students(admission_no),
  office_id    uuid not null references public.clearance_offices(id),
  status       text not null default 'pending' check (status in ('pending', 'cleared', 'blocked')),
  note         text,
  signed_by    uuid references auth.users(id),
  signed_at    timestamptz,
  opened_at    timestamptz not null default now(),
  unique (admission_no, office_id)
);
create index if not exists clearance_items_office on public.clearance_items (office_id, status);

-- The student's programme, for access rules (staff may not read the students table itself).
create or replace function public.student_programme(p_adm text)
returns uuid language sql stable security definer set search_path = public as $$
  select programme_id from public.students where admission_no = p_adm;
$$;

create or replace function public.can_sign_clearance(p_office uuid, p_programme uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case o.signer_role
           when 'hod' then public.is_hod_for(p_programme)
           when 'postings_coordinator' then public.is_postings_coordinator_for(p_programme)
           else public.has_role(o.signer_role) end
  from public.clearance_offices o where o.id = p_office;
$$;

-- The student (or the registrar for them) opens final clearance once the
-- board has confirmed the final year.
create or replace function public.open_final_clearance(p_adm text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare adm text := coalesce(p_adm, public.my_admission_no()); st record; n int;
begin
  if adm is null then raise exception 'No student record for this account.'; end if;
  if adm is distinct from public.my_admission_no() and not public.has_role('registrar') then
    raise exception 'Only the registrar can open clearance for another student.';
  end if;
  select * into st from public.students where admission_no = adm;
  if st.admission_no is null then raise exception 'Student not found.'; end if;
  if st.status <> 'matriculated' then raise exception 'Final clearance is for current students.'; end if;
  if not public.final_year_done(adm) then
    raise exception 'Final clearance opens once the academic board confirms that you have finished your final year.';
  end if;
  insert into public.clearance_items (admission_no, office_id)
  select adm, o.id from public.clearance_offices o where o.active
  on conflict (admission_no, office_id) do nothing;
  get diagnostics n = row_count;
  return jsonb_build_object('opened', n);
end $$;

create or replace function public.sign_clearance(p_item uuid, p_clear boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare i record; owe numeric;
begin
  select ci.*, o.name office, o.needs_no_balance, s.programme_id, s.status st_status
    into i from public.clearance_items ci join public.clearance_offices o on o.id = ci.office_id
    join public.students s on s.admission_no = ci.admission_no where ci.id = p_item for update of ci;
  if i.id is null then raise exception 'Clearance item not found.'; end if;
  if not public.can_sign_clearance(i.office_id, i.programme_id) then raise exception 'Only the % office can sign this.', i.office; end if;
  if i.st_status <> 'matriculated' then raise exception 'This student is no longer a current student, so clearance is closed.'; end if;
  if not p_clear and coalesce(trim(p_note), '') = '' then raise exception 'Say what the student needs to settle.'; end if;
  if p_clear and i.needs_no_balance then
    owe := public.student_owing(i.admission_no);
    if owe > 0 then raise exception 'The student owes N%, so the % can''t clear them yet.', to_char(owe, 'FM999,999,999'), i.office; end if;
  end if;
  update public.clearance_items set status = case when p_clear then 'cleared' else 'blocked' end,
         note = nullif(trim(p_note), ''), signed_by = auth.uid(), signed_at = now() where id = i.id;
end $$;

-- Items the signed-in staff member can sign.
create or replace function public.clearance_queue(p_status text default 'pending')
returns table (id uuid, admission_no text, matric_no text, name text, programme text, office text, status text,
               note text, signed_at timestamptz, owing numeric, opened_at timestamptz)
language sql stable security definer set search_path = public as $$
  select ci.id, s.admission_no, s.matric_no, trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')),
         p.name, o.name, ci.status, ci.note, ci.signed_at,
         case when o.needs_no_balance then public.student_owing(s.admission_no) end, ci.opened_at
  from public.clearance_items ci
  join public.clearance_offices o on o.id = ci.office_id
  join public.students s on s.admission_no = ci.admission_no
  left join public.programmes p on p.id = s.programme_id
  where (p_status is null or ci.status = p_status)
    and public.can_sign_clearance(ci.office_id, s.programme_id)
  order by ci.opened_at, s.admission_no, o.sort_order;
$$;

create or replace function public.my_clearance()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare adm text := public.my_admission_no(); st record;
begin
  if adm is null then raise exception 'No student record for this account.'; end if;
  select * into st from public.students where admission_no = adm;
  return jsonb_build_object(
    'status', st.status,
    'final_year_done', public.final_year_done(adm),
    'can_open', st.status = 'matriculated' and public.final_year_done(adm),
    'items', coalesce((select jsonb_agg(jsonb_build_object('office', o.name, 'status', ci.status, 'note', ci.note, 'signed_at', ci.signed_at)
                         order by o.sort_order)
               from public.clearance_items ci join public.clearance_offices o on o.id = ci.office_id
               where ci.admission_no = adm), '[]'::jsonb));
end $$;

create or replace function public.save_clearance_office(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare oid uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can change clearance offices.'; end if;
  if oid is null then
    if coalesce(trim(p ->> 'name'), '') = '' or coalesce(p ->> 'code', '') = '' then raise exception 'Give the office a code and a name.'; end if;
    insert into public.clearance_offices (code, name, signer_role, needs_no_balance, active, sort_order)
    values (upper(trim(p ->> 'code')), trim(p ->> 'name'), coalesce(nullif(p ->> 'signer_role', ''), 'registrar'),
            coalesce((p ->> 'needs_no_balance')::boolean, false), true, coalesce((p ->> 'sort_order')::int, 60))
    returning id into oid;
  else
    update public.clearance_offices set name = coalesce(nullif(trim(p ->> 'name'), ''), name),
           signer_role = coalesce(nullif(p ->> 'signer_role', ''), signer_role),
           needs_no_balance = coalesce((p ->> 'needs_no_balance')::boolean, needs_no_balance),
           active = coalesce((p ->> 'active')::boolean, active)
     where id = oid;
    if not found then raise exception 'Office not found.'; end if;
  end if;
  return oid;
end $$;

-- ---------------------------------------------------------------- graduation lists
create table if not exists public.graduation_lists (
  id              uuid primary key default gen_random_uuid(),
  programme_id    uuid not null references public.programmes(id),
  session_id      uuid not null references public.academic_sessions(id),
  status          text not null default 'draft' check (status in ('draft', 'approved')),
  graduation_date date,
  board_ref       text,
  created_by      uuid references auth.users(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  approved_by     uuid references auth.users(id),
  approved_at     timestamptz,
  unique (programme_id, session_id)
);

create table if not exists public.graduation_entries (
  id           uuid primary key default gen_random_uuid(),
  list_id      uuid not null references public.graduation_lists(id),
  admission_no text not null references public.students(admission_no),
  cgpa         numeric(4,2),
  units        int,
  final_class  text,
  problems     text[] not null default '{}',
  include      boolean not null default false,
  note         text,
  decided_by   uuid references auth.users(id),
  checked_at   timestamptz not null default now(),
  unique (list_id, admission_no)
);
create index if not exists graduation_entries_student on public.graduation_entries (admission_no);

-- Everything that still stops a student graduating, with their CGPA and class.
create or replace function public.graduation_check(p_adm text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare st record; r record; probs text[] := '{}'; owe numeric; co int; open_items text; cls text; unscored int;
begin
  select * into st from public.students where admission_no = p_adm;
  if st.admission_no is null then return jsonb_build_object('problems', array['Student not found.']); end if;
  select cgpa, cum_units into r from public.semester_results where admission_no = p_adm
   order by public.semester_key(semester_id) desc limit 1;
  if st.status <> 'matriculated' then probs := probs || ('Status is ' || st.status || ', not a current student.'); end if;
  if not public.final_year_done(p_adm) then probs := probs || 'The board has not confirmed the final year as completed.'::text; end if;
  select count(*) into co from public.carry_overs(p_adm);
  if co > 0 then probs := probs || (co || ' course(s) still to pass.'); end if;
  select count(*) into unscored from public.postings x where x.admission_no = p_adm and x.status <> 'cancelled' and x.score is null;
  if unscored > 0 then probs := probs || (unscored || ' posting(s) without a score.'); end if;
  if coalesce((public.setting('graduation_needs_no_balance') #>> '{}')::boolean, true) then
    owe := public.student_owing(p_adm);
    if owe > 0 then probs := probs || ('Owes N' || to_char(owe, 'FM999,999,999') || '.'); end if;
  end if;
  if not exists (select 1 from public.clearance_items where admission_no = p_adm) then
    probs := probs || 'Final clearance has not been opened.'::text;
  else
    select string_agg(o.name, ', ' order by o.sort_order) into open_items
      from public.clearance_offices o
      where o.active and not exists (select 1 from public.clearance_items ci where ci.admission_no = p_adm and ci.office_id = o.id and ci.status = 'cleared');
    if open_items is not null then probs := probs || ('Not yet cleared by: ' || open_items || '.'); end if;
  end if;
  cls := public.final_class_for(r.cgpa);
  if r.cgpa is null then probs := probs || 'No published results.'::text;
  elsif cls is null then probs := probs || ('CGPA ' || r.cgpa || ' is below the lowest final class.'); end if;
  return jsonb_build_object('cgpa', r.cgpa, 'units', r.cum_units, 'final_class', cls, 'problems', to_jsonb(probs));
end $$;

create or replace function public.can_see_graduation(p_programme uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('registrar') or public.has_role('exams_officer') or public.is_hod_for(p_programme);
$$;

-- Makes the list, or checks it again. Students whose final year the board
-- confirmed as completed are on it; the registrar's exclusions are kept.
create or replace function public.draft_graduation_list(p_programme uuid, p_session uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare sess uuid := coalesce(p_session, public.current_session_id()); lid uuid; l record; a record; chk jsonb; probs text[];
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can draft a graduation list.'; end if;
  if sess is null then raise exception 'Choose a session.'; end if;
  if not exists (select 1 from public.programmes where id = p_programme) then raise exception 'Programme not found.'; end if;
  insert into public.graduation_lists (programme_id, session_id) values (p_programme, sess)
  on conflict (programme_id, session_id) do nothing;
  select * into l from public.graduation_lists where programme_id = p_programme and session_id = sess for update;
  if l.status <> 'draft' then raise exception 'This graduation list is already approved.'; end if;

  for a in
    select s.admission_no from public.students s
    where s.programme_id = p_programme and s.status = 'matriculated' and public.final_year_done(s.admission_no)
    union
    select e.admission_no from public.graduation_entries e where e.list_id = l.id
  loop
    chk := public.graduation_check(a.admission_no);
    probs := array(select jsonb_array_elements_text(chk -> 'problems'));
    insert into public.graduation_entries as g (list_id, admission_no, cgpa, units, final_class, problems, include, checked_at)
    values (l.id, a.admission_no, (chk ->> 'cgpa')::numeric, (chk ->> 'units')::int, chk ->> 'final_class', probs,
            cardinality(probs) = 0, now())
    on conflict (list_id, admission_no) do update set
      cgpa = excluded.cgpa, units = excluded.units, final_class = excluded.final_class, problems = excluded.problems,
      checked_at = now(),
      -- An exclusion the registrar made stays; anyone with a problem is left off.
      include = cardinality(excluded.problems) = 0 and (g.decided_by is null or g.include);
  end loop;
  return l.id;
end $$;

create or replace function public.set_graduation_entry(p_entry uuid, p_include boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare e record;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can change the graduation list.'; end if;
  select ge.*, gl.status list_status into e from public.graduation_entries ge join public.graduation_lists gl on gl.id = ge.list_id
   where ge.id = p_entry for update of ge;
  if e.id is null then raise exception 'Entry not found.'; end if;
  if e.list_status <> 'draft' then raise exception 'This graduation list is already approved.'; end if;
  if p_include and cardinality(e.problems) > 0 then
    raise exception 'This student can''t graduate yet: %', array_to_string(e.problems, ' ');
  end if;
  if not p_include and coalesce(trim(p_note), '') = '' then raise exception 'Say why the student is left off the list.'; end if;
  update public.graduation_entries set include = p_include, note = nullif(trim(p_note), ''), decided_by = auth.uid() where id = e.id;
end $$;

-- ---------------------------------------------------------------- certificates
create table if not exists public.certificate_sequences (
  programme_id uuid not null references public.programmes(id),
  grad_year    int not null,
  last_number  int not null default 0,
  primary key (programme_id, grad_year)
);

create table if not exists public.certificates (
  id              uuid primary key default gen_random_uuid(),
  admission_no    text not null references public.students(admission_no),
  list_id         uuid references public.graduation_lists(id),
  certificate_no  text not null unique,
  verify_code     text not null unique default 'C' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 11)),
  programme_id    uuid references public.programmes(id),
  award           text,
  final_class     text,
  cgpa            numeric(4,2),
  graduation_date date not null,
  issued_at       timestamptz not null default now(),
  collected_at    timestamptz,
  collected_by    uuid references auth.users(id),
  collected_note  text,
  status          text not null default 'valid' check (status in ('valid', 'revoked')),
  revoked_reason  text,
  revoked_by      uuid references auth.users(id),
  revoked_at      timestamptz
);
create unique index if not exists certificates_one_valid on public.certificates (admission_no) where status = 'valid';

-- The registrar approves the list with the board's decision. Graduates get
-- their status and a certificate number.
create or replace function public.approve_graduation_list(p_list uuid, p_board_ref text, p_graduation_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l record; e record; chk jsonb; prog record; yr int; seq int; fmt text; cno text; n int := 0;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can approve a graduation list.'; end if;
  select * into l from public.graduation_lists where id = p_list for update;
  if l.id is null then raise exception 'Graduation list not found.'; end if;
  if l.status <> 'draft' then raise exception 'This graduation list is already approved.'; end if;
  if coalesce(trim(p_board_ref), '') = '' then raise exception 'Record the board''s decision, for example the meeting date and minute number.'; end if;
  if p_graduation_date is null then raise exception 'Give the graduation date.'; end if;
  if not exists (select 1 from public.graduation_entries where list_id = l.id and include) then raise exception 'No student is on the list to graduate.'; end if;
  select * into prog from public.programmes where id = l.programme_id;
  yr := extract(year from p_graduation_date)::int;
  fmt := coalesce(public.setting('certificate_format') #>> '{}', '{CODE}/CERT/{PROG}/{YEAR}/{SEQ4}');

  for e in select * from public.graduation_entries where list_id = l.id and include order by admission_no for update loop
    chk := public.graduation_check(e.admission_no);
    if jsonb_array_length(chk -> 'problems') > 0 then
      raise exception 'Student % can no longer graduate (%). Check the list again first.', e.admission_no,
        (select string_agg(x, ' ') from jsonb_array_elements_text(chk -> 'problems') x);
    end if;
    insert into public.certificate_sequences (programme_id, grad_year, last_number) values (prog.id, yr, 1)
    on conflict (programme_id, grad_year) do update set last_number = public.certificate_sequences.last_number + 1
    returning last_number into seq;
    cno := replace(replace(replace(replace(replace(replace(fmt,
      '{CODE}', coalesce(public.setting('college_code') #>> '{}', 'ACHSTS')),
      '{PROG}', prog.code), '{YEAR}', yr::text), '{SEQ4}', lpad(seq::text, 4, '0')),
      '{SEQ3}', lpad(seq::text, 3, '0')), '{SEQ}', seq::text);
    insert into public.certificates (admission_no, list_id, certificate_no, programme_id, award, final_class, cgpa, graduation_date)
    values (e.admission_no, l.id, cno, prog.id, prog.award, chk ->> 'final_class', (chk ->> 'cgpa')::numeric, p_graduation_date);
    update public.graduation_entries set cgpa = (chk ->> 'cgpa')::numeric, final_class = chk ->> 'final_class', checked_at = now() where id = e.id;
    perform set_config('arrida.note', 'Graduated: ' || p_board_ref, true);
    update public.students set status = 'graduated', graduated_at = p_graduation_date where admission_no = e.admission_no;
    perform set_config('arrida.note', '', true);
    n := n + 1;
  end loop;
  update public.graduation_lists set status = 'approved', board_ref = p_board_ref, graduation_date = p_graduation_date,
         approved_by = auth.uid(), approved_at = now() where id = l.id;
  return jsonb_build_object('graduated', n);
end $$;

create or replace function public.record_certificate_collection(p_cert uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can record a collection.'; end if;
  select * into c from public.certificates where id = p_cert for update;
  if c.id is null then raise exception 'Certificate not found.'; end if;
  if c.status <> 'valid' then raise exception 'This certificate is revoked.'; end if;
  if c.collected_at is not null then raise exception 'This certificate was collected on %.', to_char(c.collected_at at time zone 'Africa/Lagos', 'DD Mon YYYY'); end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Note who collected it and the ID they showed.'; end if;
  update public.certificates set collected_at = now(), collected_by = auth.uid(), collected_note = trim(p_note) where id = c.id;
end $$;

create or replace function public.revoke_certificate(p_cert uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can revoke a certificate.'; end if;
  if length(coalesce(trim(p_reason), '')) < 5 then raise exception 'Write the reason, with the board''s decision.'; end if;
  update public.certificates set status = 'revoked', revoked_reason = trim(p_reason), revoked_by = auth.uid(), revoked_at = now()
   where id = p_cert and status = 'valid';
  if not found then raise exception 'No valid certificate with that id.'; end if;
end $$;

-- Public check by the code under the certificate's QR code.
create or replace function public.verify_certificate(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('found', true, 'certificate_no', c.certificate_no,
             'name', trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')),
             'programme', p.name, 'award', c.award, 'final_class', c.final_class,
             'graduation_date', c.graduation_date, 'status', c.status)
    from public.certificates c join public.students s on s.admission_no = c.admission_no
    left join public.programmes p on p.id = c.programme_id
    where c.verify_code = upper(trim(p_code))), jsonb_build_object('found', false));
$$;

-- ---------------------------------------------------------------- guards
create or replace function public.graduation_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'graduation_lists' then
    if tg_op = 'DELETE' and old.status = 'approved' then raise exception 'An approved graduation list is never deleted.'; end if;
    if tg_op = 'UPDATE' and old.status = 'approved' then raise exception 'An approved graduation list can''t be changed.'; end if;
  elsif tg_table_name = 'graduation_entries' then
    if exists (select 1 from public.graduation_lists where id = coalesce(new.list_id, old.list_id) and status = 'approved') then
      raise exception 'An approved graduation list can''t be changed.';
    end if;
  elsif tg_table_name = 'certificates' then
    if tg_op = 'DELETE' then raise exception 'A certificate is never deleted. Revoke it instead.'; end if;
    if new.certificate_no is distinct from old.certificate_no or new.verify_code is distinct from old.verify_code
       or new.admission_no is distinct from old.admission_no or new.final_class is distinct from old.final_class
       or new.cgpa is distinct from old.cgpa or new.graduation_date is distinct from old.graduation_date
       or (old.status = 'revoked') then
      raise exception 'A certificate''s details can''t be changed.';
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists guard on public.graduation_lists;
create trigger guard before update or delete on public.graduation_lists for each row execute function public.graduation_guard();
drop trigger if exists guard on public.graduation_entries;
create trigger guard before insert or update or delete on public.graduation_entries for each row execute function public.graduation_guard();
drop trigger if exists guard on public.certificates;
create trigger guard before update or delete on public.certificates for each row execute function public.graduation_guard();

-- A cleared office can't be undone once the student has graduated.
create or replace function public.clearance_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (select 1 from public.students where admission_no = coalesce(new.admission_no, old.admission_no) and status = 'graduated') then
    raise exception 'The student has graduated, so clearance can''t change.';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists guard on public.clearance_items;
create trigger guard before update or delete on public.clearance_items for each row execute function public.clearance_guard();

-- ---------------------------------------------------------------- lists for pages
create or replace function public.graduation_overview(p_session uuid default null)
returns table (programme_id uuid, programme text, finalists int, list_id uuid, status text, on_list int,
               graduation_date date, approved_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.name,
         (select count(*) from public.students s where s.programme_id = p.id and s.status = 'matriculated' and public.final_year_done(s.admission_no))::int,
         l.id, l.status, (select count(*) from public.graduation_entries e where e.list_id = l.id and e.include)::int,
         l.graduation_date, l.approved_at
  from public.programmes p
  left join public.graduation_lists l on l.programme_id = p.id and l.session_id = coalesce(p_session, public.current_session_id())
  where public.can_see_graduation(p.id) and p.active
  order by p.sort_order, p.name;
$$;

create or replace function public.graduation_list(p_list uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l record;
begin
  select gl.*, p.name programme, a.name session into l from public.graduation_lists gl join public.programmes p on p.id = gl.programme_id
    join public.academic_sessions a on a.id = gl.session_id where gl.id = p_list;
  if l.id is null or not public.can_see_graduation(l.programme_id) then raise exception 'Graduation list not found.'; end if;
  return jsonb_build_object('id', l.id, 'programme', l.programme, 'session', l.session, 'status', l.status,
    'graduation_date', l.graduation_date, 'board_ref', l.board_ref, 'approved_at', l.approved_at,
    'can_edit', l.status = 'draft' and public.has_role('registrar'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'admission_no', e.admission_no, 'matric_no', s.matric_no,
        'name', trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')), 'cgpa', e.cgpa, 'units', e.units,
        'final_class', e.final_class, 'problems', to_jsonb(e.problems), 'include', e.include, 'note', e.note,
        'certificate_no', c.certificate_no) order by e.include desc, e.cgpa desc nulls last, s.last_name)
      from public.graduation_entries e join public.students s on s.admission_no = e.admission_no
      left join public.certificates c on c.list_id = e.list_id and c.admission_no = e.admission_no
      where e.list_id = l.id), '[]'::jsonb));
end $$;

create or replace function public.certificates_list(p_programme uuid default null, p_search text default null)
returns table (id uuid, admission_no text, matric_no text, name text, programme text, award text, certificate_no text, verify_code text,
               final_class text, cgpa numeric, graduation_date date, collected_at timestamptz, collected_note text,
               status text, revoked_reason text)
language sql stable security definer set search_path = public as $$
  select c.id, c.admission_no, s.matric_no, trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')), p.name, c.award,
         c.certificate_no, c.verify_code, c.final_class, c.cgpa, c.graduation_date, c.collected_at, c.collected_note,
         c.status, c.revoked_reason
  from public.certificates c join public.students s on s.admission_no = c.admission_no
  left join public.programmes p on p.id = c.programme_id
  where public.has_role('registrar')
    and (p_programme is null or c.programme_id = p_programme)
    and (p_search is null or s.admission_no ilike '%' || p_search || '%' or s.matric_no ilike '%' || p_search || '%'
         or c.certificate_no ilike '%' || p_search || '%' or (s.first_name || ' ' || s.last_name) ilike '%' || p_search || '%')
  order by c.graduation_date desc, c.certificate_no;
$$;

create or replace function public.my_certificate()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('certificate_no', c.certificate_no, 'verify_code', c.verify_code, 'programme', p.name,
             'award', c.award, 'final_class', c.final_class, 'cgpa', c.cgpa, 'graduation_date', c.graduation_date,
             'collected_at', c.collected_at, 'status', c.status,
             'name', trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')), 'matric_no', s.matric_no)
    from public.certificates c join public.students s on s.admission_no = c.admission_no
    left join public.programmes p on p.id = c.programme_id
    where c.admission_no = public.my_admission_no() and c.status = 'valid'), 'null'::jsonb);
$$;

-- ---------------------------------------------------------------- alumni
create table if not exists public.alumni_contacts (
  admission_no text primary key references public.students(admission_no),
  phone        text,
  email        text,
  address      text,
  occupation   text,
  employer     text,
  opt_in       boolean not null default false,   -- on the alumni list the college keeps
  updated_at   timestamptz not null default now()
);

create or replace function public.save_my_alumni_details(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare adm text := public.my_admission_no();
begin
  if adm is null then raise exception 'No student record for this account.'; end if;
  if not exists (select 1 from public.students where admission_no = adm and status = 'graduated') then
    raise exception 'Alumni details are for graduates.';
  end if;
  if coalesce(p ->> 'email', '') <> '' and (p ->> 'email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Check the email address.'; end if;
  insert into public.alumni_contacts as a (admission_no, phone, email, address, occupation, employer, opt_in, updated_at)
  values (adm, nullif(trim(p ->> 'phone'), ''), nullif(trim(p ->> 'email'), ''), nullif(trim(p ->> 'address'), ''),
          nullif(trim(p ->> 'occupation'), ''), nullif(trim(p ->> 'employer'), ''), coalesce((p ->> 'opt_in')::boolean, false), now())
  on conflict (admission_no) do update set phone = excluded.phone, email = excluded.email, address = excluded.address,
    occupation = excluded.occupation, employer = excluded.employer, opt_in = excluded.opt_in, updated_at = now();
end $$;

create or replace function public.my_alumni_details()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select to_jsonb(a) - 'admission_no' from public.alumni_contacts a where a.admission_no = public.my_admission_no()), 'null'::jsonb);
$$;

-- Graduates for the registry. Contact details show only for those who joined the alumni list.
create or replace function public.alumni_list(p_programme uuid default null, p_year int default null)
returns table (admission_no text, matric_no text, name text, programme text, graduation_date date, final_class text,
               opt_in boolean, phone text, email text, occupation text, employer text, address text)
language sql stable security definer set search_path = public as $$
  select s.admission_no, s.matric_no, trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')), p.name,
         s.graduated_at, c.final_class, coalesce(a.opt_in, false),
         case when a.opt_in then a.phone end, case when a.opt_in then a.email end,
         case when a.opt_in then a.occupation end, case when a.opt_in then a.employer end, case when a.opt_in then a.address end
  from public.students s
  left join public.programmes p on p.id = s.programme_id
  left join public.certificates c on c.admission_no = s.admission_no and c.status = 'valid'
  left join public.alumni_contacts a on a.admission_no = s.admission_no
  where s.status = 'graduated' and public.has_role('registrar')
    and (p_programme is null or s.programme_id = p_programme)
    and (p_year is null or extract(year from s.graduated_at) = p_year)
  order by s.graduated_at desc, s.last_name;
$$;

-- ---------------------------------------------------------------- board exams
create table if not exists public.board_exam_entries (
  id           uuid primary key default gen_random_uuid(),
  admission_no text not null references public.students(admission_no),
  body         text not null,             -- for example CHPRBN, PCN, MLSCN
  reg_no       text,
  exam_date    date,
  result       text not null default 'registered' check (result in ('registered', 'passed', 'failed', 'absent')),
  note         text,
  updated_by   uuid references auth.users(id),
  updated_at   timestamptz not null default now()
);
create index if not exists board_exam_entries_student on public.board_exam_entries (admission_no);

create or replace function public.save_board_exam(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare bid uuid := nullif(p ->> 'id', '')::uuid; adm text := p ->> 'admission_no';
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can record board exams.'; end if;
  if bid is null then
    if not exists (select 1 from public.students where admission_no = adm and status in ('matriculated', 'graduated')) then
      raise exception 'Student not found among current students and graduates.';
    end if;
    if coalesce(trim(p ->> 'body'), '') = '' then raise exception 'Name the board, for example CHPRBN.'; end if;
    insert into public.board_exam_entries (admission_no, body, reg_no, exam_date, result, note, updated_by)
    values (adm, upper(trim(p ->> 'body')), nullif(trim(p ->> 'reg_no'), ''), nullif(p ->> 'exam_date', '')::date,
            coalesce(nullif(p ->> 'result', ''), 'registered'), nullif(trim(p ->> 'note'), ''), auth.uid())
    returning id into bid;
  else
    update public.board_exam_entries set reg_no = nullif(trim(p ->> 'reg_no'), ''), exam_date = nullif(p ->> 'exam_date', '')::date,
           result = coalesce(nullif(p ->> 'result', ''), result), note = nullif(trim(p ->> 'note'), ''),
           updated_by = auth.uid(), updated_at = now()
     where id = bid;
    if not found then raise exception 'Entry not found.'; end if;
  end if;
  return bid;
end $$;

create or replace function public.board_exams_list(p_programme uuid default null)
returns table (id uuid, admission_no text, matric_no text, name text, programme text, body text, reg_no text,
               exam_date date, result text, note text)
language sql stable security definer set search_path = public as $$
  select b.id, s.admission_no, s.matric_no, trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')), p.name,
         b.body, b.reg_no, b.exam_date, b.result, b.note
  from public.board_exam_entries b join public.students s on s.admission_no = b.admission_no
  left join public.programmes p on p.id = s.programme_id
  where (public.has_role('registrar') or public.is_hod_for(s.programme_id))
    and (p_programme is null or s.programme_id = p_programme)
  order by b.exam_date desc nulls first, s.last_name;
$$;

create or replace function public.my_board_exams()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('body', b.body, 'reg_no', b.reg_no, 'exam_date', b.exam_date, 'result', b.result)
                    order by b.exam_date desc nulls first), '[]'::jsonb)
  from public.board_exam_entries b where b.admission_no = public.my_admission_no();
$$;

-- ---------------------------------------------------------------- audit
do $$ declare t text; begin
  foreach t in array array['clearance_offices','clearance_items','graduation_lists','graduation_entries','certificates','alumni_contacts','board_exam_entries']
  loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- access
alter table public.clearance_offices     enable row level security;
alter table public.clearance_items       enable row level security;
alter table public.graduation_lists      enable row level security;
alter table public.graduation_entries    enable row level security;
alter table public.certificate_sequences enable row level security;
alter table public.certificates          enable row level security;
alter table public.alumni_contacts       enable row level security;
alter table public.board_exam_entries    enable row level security;

drop policy if exists "signed-in read" on public.clearance_offices;
create policy "signed-in read" on public.clearance_offices for select to authenticated using (true);
drop policy if exists "own or signer read" on public.clearance_items;
create policy "own or signer read" on public.clearance_items for select to authenticated
  using (admission_no = public.my_admission_no() or public.has_role('registrar')
         or public.can_sign_clearance(office_id, public.student_programme(admission_no)));
drop policy if exists "graduation staff read" on public.graduation_lists;
create policy "graduation staff read" on public.graduation_lists for select to authenticated using (public.can_see_graduation(programme_id));
drop policy if exists "graduation staff read" on public.graduation_entries;
create policy "graduation staff read" on public.graduation_entries for select to authenticated
  using (exists (select 1 from public.graduation_lists l where l.id = list_id and public.can_see_graduation(l.programme_id)));
drop policy if exists "own or registrar read" on public.certificates;
create policy "own or registrar read" on public.certificates for select to authenticated
  using (admission_no = public.my_admission_no() or public.has_role('registrar'));
drop policy if exists "own or registrar read" on public.alumni_contacts;
create policy "own or registrar read" on public.alumni_contacts for select to authenticated
  using (admission_no = public.my_admission_no() or (opt_in and public.has_role('registrar')));
drop policy if exists "own or registrar read" on public.board_exam_entries;
create policy "own or registrar read" on public.board_exam_entries for select to authenticated
  using (admission_no = public.my_admission_no() or public.has_role('registrar'));

revoke all on public.clearance_offices, public.clearance_items, public.graduation_lists, public.graduation_entries,
  public.certificate_sequences, public.certificates, public.alumni_contacts, public.board_exam_entries from anon, authenticated;
grant select on public.clearance_offices, public.clearance_items, public.graduation_lists, public.graduation_entries,
  public.certificates, public.alumni_contacts, public.board_exam_entries to authenticated;
grant all on public.clearance_offices, public.clearance_items, public.graduation_lists, public.graduation_entries,
  public.certificate_sequences, public.certificates, public.alumni_contacts, public.board_exam_entries to service_role;

-- Internal helpers: only other functions call these.
revoke execute on function public.graduation_check(text), public.student_owing(text), public.graduation_guard(), public.clearance_guard()
  from public, anon, authenticated;
grant execute on function public.graduation_check(text), public.student_owing(text) to service_role;

revoke execute on function public.student_programme(text), public.final_year_done(text), public.final_class_for(numeric), public.can_sign_clearance(uuid, uuid),
  public.open_final_clearance(text), public.sign_clearance(uuid, boolean, text), public.clearance_queue(text), public.my_clearance(),
  public.save_clearance_office(jsonb), public.can_see_graduation(uuid), public.draft_graduation_list(uuid, uuid),
  public.set_graduation_entry(uuid, boolean, text), public.approve_graduation_list(uuid, text, date),
  public.record_certificate_collection(uuid, text), public.revoke_certificate(uuid, text),
  public.graduation_overview(uuid), public.graduation_list(uuid), public.certificates_list(uuid, text), public.my_certificate(),
  public.save_my_alumni_details(jsonb), public.my_alumni_details(), public.alumni_list(uuid, int),
  public.save_board_exam(jsonb), public.board_exams_list(uuid), public.my_board_exams()
  from public, anon;
grant execute on function public.student_programme(text), public.final_year_done(text), public.final_class_for(numeric), public.can_sign_clearance(uuid, uuid),
  public.open_final_clearance(text), public.sign_clearance(uuid, boolean, text), public.clearance_queue(text), public.my_clearance(),
  public.save_clearance_office(jsonb), public.can_see_graduation(uuid), public.draft_graduation_list(uuid, uuid),
  public.set_graduation_entry(uuid, boolean, text), public.approve_graduation_list(uuid, text, date),
  public.record_certificate_collection(uuid, text), public.revoke_certificate(uuid, text),
  public.graduation_overview(uuid), public.graduation_list(uuid), public.certificates_list(uuid, text), public.my_certificate(),
  public.save_my_alumni_details(jsonb), public.my_alumni_details(), public.alumni_list(uuid, int),
  public.save_board_exam(jsonb), public.board_exams_list(uuid), public.my_board_exams()
  to authenticated, service_role;
grant execute on function public.verify_certificate(text) to anon, authenticated, service_role;
