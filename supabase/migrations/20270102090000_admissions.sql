-- Phase 2 of the college system plan: admissions.
--
-- Applicant record gets a status that moves through set stages; O'Level
-- results by subject; an automatic entry check against each programme's
-- rules; screening scores; admission lists that applicants only see once
-- published; offers with a deadline; document review and clearance; matric
-- numbers in the school's format; a public check for letters and ID cards.
--
-- Additive: new tables, and new columns on students. No row or column is
-- deleted. Needs phase 1 (college_foundations). If the safety migrations
-- (lock_down_access, exam_marking_on_server) are applied too, apply them
-- BEFORE this one, because lock_down_access clears old policies on students
-- and on stored documents.
--
-- School decisions (matric format, letter wording, acceptance deadline,
-- required documents) are editable settings, seeded with placeholders.

-- ---------------------------------------------------------------- settings
create table if not exists public.college_settings (
  key        text primary key,
  value      jsonb not null,
  label      text not null,
  help       text,
  sort_order int not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

create or replace function public.setting(k text)
returns jsonb language sql stable security definer set search_path = public as $$
  select value from public.college_settings where key = k;
$$;
grant execute on function public.setting(text) to anon, authenticated, service_role;

insert into public.college_settings (key, value, label, help, sort_order) values
  ('college_code', '"ACHSTS"', 'College short code', 'Used in matric numbers as {CODE}.', 1),
  ('matric_format', '"{CODE}/{PROG}/{YEAR}/{SEQ3}"', 'Matric number format',
   'School to confirm. {CODE} college code, {PROG} programme code, {YEAR} entry year (2027), {YY} short year (27), {SEQ} count, {SEQ3} count with 3 digits (014), {SEQ4} with 4 digits.', 2),
  ('acceptance_days', '21', 'Days to pay the acceptance fee',
   'School to confirm. Counted from the day the admission list is published. After that the offer can lapse.', 3),
  ('letter_title', '"Offer of provisional admission"', 'Admission letter title', null, 4),
  ('letter_body', to_jsonb('We are pleased to offer you provisional admission into the {programme} programme of ARRIDA College of Health Science Technology, Suleja, for the {session} academic session.' || chr(10) || chr(10) ||
     'To accept this offer, pay the acceptance fee of {acceptance_fee} through your student portal by {deadline}. If it is not paid by then, the offer may lapse.' || chr(10) || chr(10) ||
     'This offer is subject to the screening of your original credentials. Bring the originals of every document you uploaded on the day of physical clearance.' || chr(10) || chr(10) ||
     'Congratulations on your admission.'::text),
   'Admission letter wording',
   'School to confirm. You can use {name}, {programme}, {session}, {deadline}, {acceptance_fee} and {admission_no}.', 5),
  ('letter_signatory', '"[Registrar''s name]"', 'Name signing the letter', 'School to confirm.', 6),
  ('letter_signatory_title', '"Registrar"', 'Title of the person signing', null, 7),
  ('required_documents', '["passport","birth_certificate","olevel_result","lga_letter","medical_report"]',
   'Documents needed for clearance',
   'School to confirm. Choose from passport, birth_certificate, olevel_result, lga_letter, medical_report, jamb_result, guarantor_form.', 8),
  ('matric_requires_school_fees', 'true', 'School fees paid before a matric number', 'School to confirm.', 9)
on conflict (key) do nothing;

create or replace function public.stamp_setting() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists college_settings_stamp on public.college_settings;
create trigger college_settings_stamp before update on public.college_settings
  for each row execute function public.stamp_setting();
drop trigger if exists audit on public.college_settings;
create trigger audit after insert or update or delete on public.college_settings
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------- the applicant record
alter table public.students add column if not exists status text not null default 'started';
alter table public.students add column if not exists programme_id uuid references public.programmes(id);
alter table public.students add column if not exists entry_session_id uuid references public.academic_sessions(id);
alter table public.students add column if not exists current_level int;
alter table public.students add column if not exists matric_no text;
alter table public.students add column if not exists verify_code text
  default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
alter table public.students add column if not exists jamb_no text;
alter table public.students add column if not exists offer_expires_at timestamptz;
alter table public.students add column if not exists admitted_at timestamptz;
alter table public.students add column if not exists accepted_at timestamptz;
alter table public.students add column if not exists cleared_at timestamptz;
alter table public.students add column if not exists matriculated_at timestamptz;

do $$ begin
  alter table public.students add constraint students_status_check check (status in
    ('started','applied','admitted','not_admitted','waiting_list','accepted','cleared','matriculated','offer_lapsed','withdrawn'));
exception when duplicate_object then null; end $$;
create unique index if not exists students_matric_no_key on public.students (matric_no) where matric_no is not null;
create unique index if not exists students_verify_code_key on public.students (verify_code);
create index if not exists students_status_idx on public.students (status, programme_id);

-- Which admission record belongs to the signed-in person.
create or replace function public.my_admission_no()
returns text language sql stable security definer set search_path = public as $$
  select s.admission_no from public.students s where s.user_id = auth.uid() limit 1;
$$;
grant execute on function public.my_admission_no() to anon, authenticated, service_role;

create or replace function public.programme_id_for(p_name text)
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.programmes where name = p_name limit 1;
$$;
revoke execute on function public.programme_id_for(text) from public;
grant execute on function public.programme_id_for(text) to anon, authenticated, service_role;

-- A student can't change their own stage, programme, matric number or dates.
-- Only the server's own functions (and the registrar) can.
create or replace function public.guard_admission_fields()
returns trigger language plpgsql set search_path = public as $$
begin
  -- Programme follows the application's programme name.
  if new.programme_id is null and new.course_applied is not null then
    new.programme_id := public.programme_id_for(new.course_applied);
  end if;

  if current_user not in ('anon', 'authenticated') or public.has_role('registrar') then
    null;  -- server functions, migrations and the registrar may set these
  elsif tg_op = 'INSERT' then
    new.status           := 'started';  -- only the payment functions mark a fee paid
    new.matric_no        := null;
    new.entry_session_id := null;
    new.current_level    := null;
    new.offer_expires_at := null;
    new.admitted_at      := null;
    new.accepted_at      := null;
    new.cleared_at       := null;
    new.matriculated_at  := null;
    new.verify_code      := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  else
    new.status           := old.status;
    new.programme_id     := old.programme_id;
    new.matric_no        := old.matric_no;
    new.verify_code      := old.verify_code;
    new.entry_session_id := old.entry_session_id;
    new.current_level    := old.current_level;
    new.offer_expires_at := old.offer_expires_at;
    new.admitted_at      := old.admitted_at;
    new.accepted_at      := old.accepted_at;
    new.cleared_at       := old.cleared_at;
    new.matriculated_at  := old.matriculated_at;
    if old.status not in ('started', 'applied') then new.jamb_no := old.jamb_no; end if;
  end if;

  -- Stage moves that follow from payments. Only when the payment change
  -- itself is allowed (payment functions, admins), so a student who tries to
  -- mark their own fee paid doesn't move a stage either.
  if tg_op = 'UPDATE' and (current_user not in ('anon', 'authenticated')
                           or coalesce(auth.role(), '') = 'service_role' or public.is_admin()) then
    if new.status = 'started' and new.payment_status = 'PAID' then new.status := 'applied'; end if;
    if new.status = 'admitted' and coalesce(new.has_paid_acceptance, false) and not coalesce(old.has_paid_acceptance, false) then
      new.status := 'accepted'; new.accepted_at := now();
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_admission_fields on public.students;
create trigger guard_admission_fields before insert or update on public.students
  for each row execute function public.guard_admission_fields();

-- ---------------------------------------------------------------- stage history
create table if not exists public.status_history (
  id           bigint generated always as identity primary key,
  admission_no text not null references public.students(admission_no) on update cascade,
  from_status  text,
  to_status    text not null,
  changed_by   uuid,
  changed_at   timestamptz not null default now(),
  note         text
);
create index if not exists status_history_adm_idx on public.status_history (admission_no, changed_at);

create or replace function public.log_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.status_history (admission_no, from_status, to_status, changed_by, note)
    values (new.admission_no, case when tg_op = 'UPDATE' then old.status end, new.status, auth.uid(),
            nullif(current_setting('arrida.note', true), ''));
  end if;
  return new;
end $$;
drop trigger if exists log_status on public.students;
create trigger log_status after insert or update on public.students
  for each row execute function public.log_status();

-- A successful acceptance payment marks the fee paid, whichever way it
-- arrived (page, Paystack notice or bursar).
create or replace function public.payment_marks_student() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Success' and new.fee_type = 'Acceptance' and new.admission_no is not null then
    perform set_config('arrida.note', 'Acceptance fee paid (' || new.reference || ')', true);
    update public.students set has_paid_acceptance = true
     where admission_no = new.admission_no and not coalesce(has_paid_acceptance, false);
  elsif new.status = 'Success' and new.fee_type = 'Tuition' and new.admission_no is not null then
    update public.students set has_paid_tuition = true
     where admission_no = new.admission_no and not coalesce(has_paid_tuition, false);
  end if;
  return new;
end $$;
drop trigger if exists payment_marks_student on public.payments;
create trigger payment_marks_student after insert or update of status on public.payments
  for each row execute function public.payment_marks_student();

-- ---------------------------------------------------------------- O'Level results
create table if not exists public.olevel_results (
  id           uuid primary key default gen_random_uuid(),
  admission_no text not null references public.students(admission_no) on update cascade on delete cascade,
  exam_type    text not null check (exam_type in ('WAEC','NECO','NABTEB','GCE')),
  exam_year    int  not null check (exam_year between 1980 and 2100),
  exam_number  text not null check (length(exam_number) between 4 and 30),
  subject      text not null check (length(subject) between 2 and 60),
  grade        text not null check (grade in ('A1','B2','B3','C4','C5','C6','D7','E8','F9','AR','ABS')),
  created_at   timestamptz not null default now(),
  unique (admission_no, exam_type, exam_year, exam_number, subject)
);
create index if not exists olevel_results_adm_idx on public.olevel_results (admission_no);

-- Does this applicant meet the programme's entry rules?
create or replace function public.entry_check(p_adm text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  s record; p record;
  credits int; sittings int; missing text[];
  credit_grades text[] := array['A1','B2','B3','C4','C5','C6'];
begin
  select * into s from public.students where admission_no = p_adm;
  if s is null then return null; end if;
  if not (public.has_role('registrar') or s.user_id = auth.uid()) then
    raise exception 'Not allowed.';
  end if;
  select * into p from public.programmes where id = coalesce(s.programme_id,
    (select id from public.programmes where name = s.course_applied));
  if p is null then return jsonb_build_object('meets', false, 'reason', 'No programme chosen'); end if;

  select count(distinct lower(trim(subject))) into credits
    from public.olevel_results where admission_no = p_adm and grade = any(credit_grades);
  select count(distinct (exam_type, exam_year, exam_number)) into sittings
    from public.olevel_results where admission_no = p_adm;
  select coalesce(array_agg(r), '{}') into missing from unnest(p.required_subjects) r
   where not exists (select 1 from public.olevel_results o
                      where o.admission_no = p_adm and o.grade = any(credit_grades)
                        and lower(trim(o.subject)) = lower(trim(r)));

  return jsonb_build_object(
    'programme', p.name,
    'has_results', sittings > 0,
    'credits', credits, 'min_credits', p.min_credits,
    'sittings', sittings, 'max_sittings', p.max_sittings,
    'missing_subjects', to_jsonb(missing),
    'jamb_missing', p.jamb_required and coalesce(trim(s.jamb_no), '') = '',
    'meets', sittings > 0 and credits >= p.min_credits and sittings <= p.max_sittings
             and cardinality(missing) = 0 and not (p.jamb_required and coalesce(trim(s.jamb_no), '') = ''));
end $$;
revoke execute on function public.entry_check(text) from public, anon;
grant execute on function public.entry_check(text) to authenticated, service_role;

-- ---------------------------------------------------------------- screening and decisions
create table if not exists public.screening_scores (
  id           uuid primary key default gen_random_uuid(),
  admission_no text not null references public.students(admission_no) on update cascade on delete cascade,
  kind         text not null check (kind in ('cbt','interview','other')),
  score        numeric not null check (score >= 0),
  max_score    numeric not null default 100 check (max_score > 0),
  note         text,
  entered_by   uuid default auth.uid(),
  entered_at   timestamptz not null default now(),
  check (score <= max_score),
  unique (admission_no, kind)
);

create table if not exists public.admission_lists (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  session_id   uuid not null references public.academic_sessions(id),
  published_at timestamptz,
  published_by uuid,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now()
);

-- One decision per applicant on each list. Someone on the waiting list of
-- the first list can be offered admission on a later one.
create table if not exists public.admission_decisions (
  id           uuid primary key default gen_random_uuid(),
  admission_no text not null references public.students(admission_no) on update cascade on delete cascade,
  list_id      uuid not null references public.admission_lists(id),
  decision     text not null check (decision in ('admitted','not_admitted','waiting_list')),
  note         text,
  decided_by   uuid,
  decided_at   timestamptz not null default now(),
  unique (admission_no, list_id)
);

-- Once a list is published its decisions are fixed. A change goes on a new list.
create or replace function public.guard_decision() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') and exists (select 1 from public.admission_lists where id = old.list_id and published_at is not null) then
    raise exception 'That list is already published. Put the change on a new list.';
  end if;
  if tg_op in ('INSERT','UPDATE') then
    if exists (select 1 from public.admission_lists where id = new.list_id and published_at is not null) then
      raise exception 'That list is already published. Put the change on a new list.';
    end if;
    new.decided_by := auth.uid(); new.decided_at := now();
    return new;
  end if;
  return old;
end $$;
drop trigger if exists guard_decision on public.admission_decisions;
create trigger guard_decision before insert or update or delete on public.admission_decisions
  for each row execute function public.guard_decision();

drop trigger if exists audit on public.admission_decisions;
create trigger audit after insert or update or delete on public.admission_decisions
  for each row execute function public.audit_row();
drop trigger if exists audit on public.admission_lists;
create trigger audit after insert or update or delete on public.admission_lists
  for each row execute function public.audit_row();

-- Publish a list: applicants on it see their result, and admitted ones get
-- an offer with a deadline.
create or replace function public.publish_admission_list(p_list uuid)
returns int language plpgsql security definer set search_path = public as $$
declare l record; n int; days int;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can publish a list.'; end if;
  select * into l from public.admission_lists where id = p_list for update;
  if l is null then raise exception 'List not found.'; end if;
  if l.published_at is not null then raise exception 'That list is already published.'; end if;
  days := coalesce((public.setting('acceptance_days'))::text::int, 21);
  perform set_config('arrida.note', 'Admission list: ' || l.name, true);

  update public.students s set
    status = case when d.decision = 'admitted' and coalesce(s.has_paid_acceptance, false) then 'accepted' else d.decision end,
    entry_session_id = case when d.decision = 'admitted' then l.session_id else s.entry_session_id end,
    admitted_at      = case when d.decision = 'admitted' then now() else s.admitted_at end,
    accepted_at      = case when d.decision = 'admitted' and coalesce(s.has_paid_acceptance, false) then now() else s.accepted_at end,
    offer_expires_at = case when d.decision = 'admitted' then (current_date + days + 1)::timestamptz - interval '1 second' else s.offer_expires_at end
  from public.admission_decisions d
  where d.list_id = p_list and d.admission_no = s.admission_no
    and s.status in ('applied','waiting_list','not_admitted','offer_lapsed');
  get diagnostics n = row_count;

  update public.admission_lists set published_at = now(), published_by = auth.uid() where id = p_list;
  return n;
end $$;

-- Offers past their deadline lapse; the registrar can give more time.
create or replace function public.lapse_expired_offers()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can do this.'; end if;
  perform set_config('arrida.note', 'Acceptance deadline passed', true);
  update public.students set status = 'offer_lapsed'
   where status = 'admitted' and offer_expires_at < now() and not coalesce(has_paid_acceptance, false);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.extend_offer(p_adm text, p_until date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can do this.'; end if;
  if p_until < current_date then raise exception 'Choose a date from today on.'; end if;
  perform set_config('arrida.note', 'Offer extended to ' || p_until, true);
  update public.students
     set offer_expires_at = (p_until + 1)::timestamptz - interval '1 second',
         status = case when status = 'offer_lapsed' then 'admitted' else status end
   where admission_no = p_adm and status in ('admitted','offer_lapsed');
  if not found then raise exception 'Only an admitted applicant''s offer can be extended.'; end if;
end $$;

-- ---------------------------------------------------------------- documents and clearance
create table if not exists public.student_documents (
  id           uuid primary key default gen_random_uuid(),
  admission_no text not null references public.students(admission_no) on update cascade on delete cascade,
  kind         text not null check (kind in ('passport','birth_certificate','olevel_result','lga_letter','medical_report','jamb_result','guarantor_form','other')),
  file_path    text not null,
  status       text not null default 'pending' check (status in ('pending','approved','rejected')),
  note         text,
  uploaded_at  timestamptz not null default now(),
  reviewed_by  uuid,
  reviewed_at  timestamptz
);
create index if not exists student_documents_adm_idx on public.student_documents (admission_no, kind, uploaded_at desc);

create or replace function public.guard_document() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('anon','authenticated') or public.has_role('registrar') then return new; end if;
  -- A student's own upload always starts as waiting for review, in their folder.
  new.status := 'pending'; new.note := null; new.reviewed_by := null; new.reviewed_at := null;
  if new.file_path not like 'applications/' || auth.uid()::text || '/%' then
    raise exception 'Upload the file to your own folder first.';
  end if;
  return new;
end $$;
drop trigger if exists guard_document on public.student_documents;
create trigger guard_document before insert on public.student_documents
  for each row execute function public.guard_document();

create or replace function public.review_document(p_id uuid, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can review documents.'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Say why the document was not accepted, so the student can fix it.'; end if;
  update public.student_documents
     set status = case when p_approve then 'approved' else 'rejected' end,
         note = nullif(trim(p_note), ''), reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_id;
  if not found then raise exception 'Document not found.'; end if;
end $$;

-- The latest upload of each kind is the one that counts.
create or replace view public.current_documents with (security_invoker = true) as
select distinct on (admission_no, kind) *
from public.student_documents
order by admission_no, kind, uploaded_at desc;

create or replace function public.clear_student(p_adm text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s record; missing text[];
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can clear a student.'; end if;
  select * into s from public.students where admission_no = p_adm for update;
  if s is null then raise exception 'Student not found.'; end if;
  if s.status <> 'accepted' then raise exception 'Only a student who has accepted the offer can be cleared.'; end if;
  select coalesce(array_agg(k), '{}') into missing
    from jsonb_array_elements_text(coalesce(public.setting('required_documents'), '[]')) k
   where not exists (select 1 from public.current_documents d where d.admission_no = p_adm and d.kind = k and d.status = 'approved');
  if cardinality(missing) > 0 then
    raise exception 'These documents still need approval: %', array_to_string(missing, ', ');
  end if;
  perform set_config('arrida.note', coalesce(nullif(trim(p_note), ''), 'Documents cleared'), true);
  update public.students set status = 'cleared', cleared_at = now() where admission_no = p_adm;
end $$;

-- ---------------------------------------------------------------- matric numbers
create table if not exists public.matric_sequences (
  programme_id uuid not null references public.programmes(id),
  entry_year   int  not null,
  last_number  int  not null default 0,
  primary key (programme_id, entry_year)
);

create or replace function public.issue_matric(p_adm text)
returns text language plpgsql security definer set search_path = public as $$
declare s record; p record; yr int; seq int; fmt text; out_no text;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can issue matric numbers.'; end if;
  select * into s from public.students where admission_no = p_adm for update;
  if s is null then raise exception 'Student not found.'; end if;
  if s.matric_no is not null then return s.matric_no; end if;
  if s.status <> 'cleared' then raise exception 'The student needs clearance first.'; end if;
  if coalesce((public.setting('matric_requires_school_fees'))::text::boolean, true) and not coalesce(s.has_paid_tuition, false) then
    raise exception 'School fees are not paid yet.';
  end if;
  select * into p from public.programmes where id = s.programme_id;
  if p is null then raise exception 'The student has no programme.'; end if;
  yr := coalesce((select substr(name, 1, 4)::int from public.academic_sessions where id = s.entry_session_id),
                 extract(year from now())::int);

  insert into public.matric_sequences (programme_id, entry_year, last_number) values (p.id, yr, 1)
  on conflict (programme_id, entry_year) do update set last_number = public.matric_sequences.last_number + 1
  returning last_number into seq;

  fmt := coalesce(public.setting('matric_format') #>> '{}', '{CODE}/{PROG}/{YEAR}/{SEQ3}');
  out_no := replace(replace(replace(replace(replace(replace(replace(fmt,
    '{CODE}', coalesce(public.setting('college_code') #>> '{}', 'ACHSTS')),
    '{PROG}', p.code), '{YEAR}', yr::text), '{YY}', lpad((yr % 100)::text, 2, '0')),
    '{SEQ4}', lpad(seq::text, 4, '0')), '{SEQ3}', lpad(seq::text, 3, '0')), '{SEQ}', seq::text);

  perform set_config('arrida.note', 'Matric number ' || out_no, true);
  update public.students set matric_no = out_no, status = 'matriculated', matriculated_at = now(),
         current_level = coalesce(current_level, 1)
   where admission_no = p_adm;
  return out_no;
end $$;

-- ---------------------------------------------------------------- the registrar's list
create or replace function public.applicant_overview(p_programme uuid default null, p_status text default null)
returns table (admission_no text, full_name text, email text, phone text, programme text, programme_id uuid,
               status text, applied_at timestamptz, offer_expires_at timestamptz, matric_no text,
               has_paid_acceptance boolean, has_paid_tuition boolean, check_result jsonb, screening jsonb,
               decision text, list_name text, list_published boolean, documents jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can see the applicant list.'; end if;
  return query
  select s.admission_no, trim(coalesce(s.first_name,'') || ' ' || coalesce(s.last_name,'')), s.email, s.phone,
         p.name, s.programme_id, s.status, s.created_at, s.offer_expires_at, s.matric_no,
         coalesce(s.has_paid_acceptance,false), coalesce(s.has_paid_tuition,false),
         public.entry_check(s.admission_no),
         (select jsonb_object_agg(sc.kind, jsonb_build_object('score', sc.score, 'max', sc.max_score))
            from public.screening_scores sc where sc.admission_no = s.admission_no),
         d.decision, l.name, l.published_at is not null,
         (select jsonb_agg(jsonb_build_object('id', cd.id, 'kind', cd.kind, 'status', cd.status, 'path', cd.file_path, 'note', cd.note))
            from public.current_documents cd where cd.admission_no = s.admission_no)
  from public.students s
  left join public.programmes p on p.id = s.programme_id
  left join lateral (select x.* from public.admission_decisions x join public.admission_lists y on y.id = x.list_id
                      where x.admission_no = s.admission_no order by y.created_at desc limit 1) d on true
  left join public.admission_lists l on l.id = d.list_id
  where (p_programme is null or s.programme_id = p_programme)
    and (p_status is null or s.status = p_status)
    and s.status <> 'started'
  order by s.created_at desc;
end $$;

-- ---------------------------------------------------------------- public check
-- Anyone can check a letter or ID card by its code. Shows only the name,
-- programme, session and stage; nothing else about the person.
create or replace function public.verify_student(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when s.admission_no is null then jsonb_build_object('found', false)
  else jsonb_build_object(
    'found', true,
    'name', trim(coalesce(s.first_name,'') || ' ' || coalesce(s.last_name,'')),
    'programme', p.name,
    'session', a.name,
    'status', s.status,
    'matric_no', case when s.status = 'matriculated' then s.matric_no end)
  end
  from (select 1) one
  left join public.students s on s.verify_code = upper(trim(p_code))
       and s.status in ('admitted','accepted','cleared','matriculated')
  left join public.programmes p on p.id = s.programme_id
  left join public.academic_sessions a on a.id = s.entry_session_id;
$$;
grant execute on function public.verify_student(text) to anon, authenticated;

-- ---------------------------------------------------------------- access
alter table public.college_settings    enable row level security;
alter table public.status_history      enable row level security;
alter table public.olevel_results      enable row level security;
alter table public.screening_scores    enable row level security;
alter table public.admission_lists     enable row level security;
alter table public.admission_decisions enable row level security;
alter table public.student_documents   enable row level security;
alter table public.matric_sequences    enable row level security;

drop policy if exists "anyone reads settings" on public.college_settings;
create policy "anyone reads settings" on public.college_settings for select using (true);
drop policy if exists "registrar edits settings" on public.college_settings;
create policy "registrar edits settings" on public.college_settings for update using (has_role('registrar')) with check (has_role('registrar'));

drop policy if exists "own or registrar reads history" on public.status_history;
create policy "own or registrar reads history" on public.status_history for select
  using (admission_no = my_admission_no() or has_role('registrar'));

drop policy if exists "own or registrar reads results" on public.olevel_results;
create policy "own or registrar reads results" on public.olevel_results for select
  using (admission_no = my_admission_no() or has_role('registrar'));
drop policy if exists "applicant enters own results" on public.olevel_results;
create policy "applicant enters own results" on public.olevel_results for all
  using (exists (select 1 from public.students s where s.admission_no = olevel_results.admission_no
                  and s.user_id = auth.uid() and s.status in ('started','applied')))
  with check (exists (select 1 from public.students s where s.admission_no = olevel_results.admission_no
                  and s.user_id = auth.uid() and s.status in ('started','applied')));
drop policy if exists "registrar manages results" on public.olevel_results;
create policy "registrar manages results" on public.olevel_results for all using (has_role('registrar')) with check (has_role('registrar'));

drop policy if exists "registrar manages screening" on public.screening_scores;
create policy "registrar manages screening" on public.screening_scores for all using (has_role('registrar')) with check (has_role('registrar'));
drop policy if exists "registrar manages lists" on public.admission_lists;
create policy "registrar manages lists" on public.admission_lists for all using (has_role('registrar')) with check (has_role('registrar'));
drop policy if exists "registrar manages decisions" on public.admission_decisions;
create policy "registrar manages decisions" on public.admission_decisions for all using (has_role('registrar')) with check (has_role('registrar'));

drop policy if exists "own or registrar reads documents" on public.student_documents;
create policy "own or registrar reads documents" on public.student_documents for select
  using (admission_no = my_admission_no() or has_role('registrar'));
drop policy if exists "student uploads own documents" on public.student_documents;
create policy "student uploads own documents" on public.student_documents for insert
  with check (admission_no = my_admission_no() or has_role('registrar'));

-- Staff with the registrar role read applicant records and files (the old
-- admin accounts already can).
drop policy if exists "registrar reads students" on public.students;
create policy "registrar reads students" on public.students for select to authenticated using (has_role('registrar'));
drop policy if exists "registrar reads profiles" on public.student_profiles;
create policy "registrar reads profiles" on public.student_profiles for select to authenticated using (has_role('registrar'));
drop policy if exists "documents: registrar reads" on storage.objects;
create policy "documents: registrar reads" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.has_role('registrar'));

grant select on public.college_settings to anon;
grant select, update on public.college_settings to authenticated;
grant select on public.status_history to authenticated;
grant select, insert, update, delete on public.olevel_results, public.screening_scores,
  public.admission_lists, public.admission_decisions to authenticated;
grant select, insert on public.student_documents to authenticated;
grant select on public.current_documents to authenticated;
revoke all on public.status_history, public.olevel_results, public.screening_scores, public.admission_lists,
  public.admission_decisions, public.student_documents, public.matric_sequences, public.current_documents from anon;
revoke all on public.matric_sequences from authenticated;

revoke execute on function public.publish_admission_list(uuid), public.lapse_expired_offers(), public.extend_offer(text, date),
  public.review_document(uuid, boolean, text), public.clear_student(text, text), public.issue_matric(text),
  public.applicant_overview(uuid, text) from public, anon;
grant execute on function public.publish_admission_list(uuid), public.lapse_expired_offers(), public.extend_offer(text, date),
  public.review_document(uuid, boolean, text), public.clear_student(text, text), public.issue_matric(text),
  public.applicant_overview(uuid, text) to authenticated;
revoke execute on function public.guard_admission_fields(), public.log_status(), public.payment_marks_student(),
  public.guard_decision(), public.guard_document(), public.stamp_setting() from public, anon, authenticated;

-- ---------------------------------------------------------------- today's records
-- Programme from the name on the application; stage from what was paid.
-- Applicants already shown a letter (acceptance paid) count as accepted.
update public.students s set programme_id = p.id
  from public.programmes p where s.programme_id is null and p.name = s.course_applied;

do $$ begin
  perform set_config('arrida.note', 'Stage set from existing payments', true);
  update public.students set status = case
      when coalesce(has_paid_acceptance, false) then 'accepted'
      when payment_status = 'PAID' then 'applied'
      else 'started' end
   where status = 'started';
end $$;

-- Files already uploaded become documents waiting for review.
insert into public.student_documents (admission_no, kind, file_path, uploaded_at)
select s.admission_no, d.kind, regexp_replace(split_part(d.url, '?', 1), '^.*/documents/', ''), coalesce(s.created_at, now())
from public.students s
cross join lateral (values ('passport', s.passport_url), ('birth_certificate', s.birth_cert_url), ('olevel_result', s.olevel_url)) d(kind, url)
where coalesce(d.url, '') <> ''
  and not exists (select 1 from public.student_documents x where x.admission_no = s.admission_no and x.kind = d.kind);
