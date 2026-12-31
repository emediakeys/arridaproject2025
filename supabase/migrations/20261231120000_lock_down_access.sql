-- ARRIDA College: lock down who can read and write what.
--
-- Written Dec 31, 2026. Applied to the live database Dec 31, 2026 (Hanif said yes).
-- Nothing here deletes a row. One column moves (students.password, a plaintext
-- copy that the site never uses) into a private table first, so its values are
-- kept. Every other change is a policy, a privilege, a new column or a new table.
--
-- Run inside one transaction (the Supabase SQL editor and `supabase db push`
-- both do). If any statement fails, nothing changes.

begin;

-- ---------------------------------------------------------------------------
-- 1. Helpers
-- ---------------------------------------------------------------------------

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.admins a where a.id = auth.uid());
$$;

create or replace function public.my_admission_no()
returns text
language sql stable security definer
set search_path = public
as $$
  select s.admission_no from public.students s where s.user_id = auth.uid() limit 1;
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.my_admission_no() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;
grant execute on function public.my_admission_no() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Move the plaintext password column out of reach (values kept)
-- ---------------------------------------------------------------------------
-- students.password defaults to '123456' and was readable by anyone on the
-- internet. Sign-in uses Supabase Auth, so no page reads this column.

create table if not exists private.legacy_student_passwords (
  admission_no text primary key,
  password     text,
  moved_at     timestamptz not null default now()
);

insert into private.legacy_student_passwords (admission_no, password)
select admission_no, password from public.students
on conflict (admission_no) do nothing;

alter table public.students drop column if exists password;

-- ---------------------------------------------------------------------------
-- 3. Clear every old policy on the app's tables, then add the new ones
-- ---------------------------------------------------------------------------
-- The old policies included "Public Access ..." rules that let anyone read,
-- change or delete students, payments and profiles.

do $$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in (
      'academic_weeks','admins','announcements','assignments','attendance',
      'comments','exams','likes','payments','questions','results','scores',
      'student_profiles','students','subjects')
  loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

alter table public.academic_weeks   enable row level security;
alter table public.admins           enable row level security;
alter table public.announcements    enable row level security;
alter table public.assignments      enable row level security;
alter table public.attendance       enable row level security;
alter table public.comments         enable row level security;
alter table public.exams            enable row level security;
alter table public.likes            enable row level security;
alter table public.payments         enable row level security;
alter table public.questions        enable row level security;
alter table public.results          enable row level security;
alter table public.scores           enable row level security;
alter table public.student_profiles enable row level security;
alter table public.students         enable row level security;
alter table public.subjects         enable row level security;

-- admins: a signed-in admin can read their own row (the admin portal checks this).
create policy "admin reads own row" on public.admins
  for select to authenticated using (id = auth.uid());

-- students -------------------------------------------------------------------
create policy "student or admin reads" on public.students
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy "student creates own row" on public.students
  for insert to authenticated with check (user_id = auth.uid());
create policy "student or admin updates" on public.students
  for update to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
create policy "admin deletes" on public.students
  for delete to authenticated using (public.is_admin());

-- A student can never mark themselves as paid. Only the payment functions
-- (service role) and admins can change these fields.
create or replace function public.guard_student_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') = 'service_role' or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.payment_status      := 'UNPAID';
    new.payment_ref         := null;
    new.has_paid_acceptance := false;
    new.has_paid_tuition    := false;
  else
    new.payment_status      := old.payment_status;
    new.payment_ref         := old.payment_ref;
    new.has_paid_acceptance := old.has_paid_acceptance;
    new.has_paid_tuition    := old.has_paid_tuition;
    new.admission_no        := old.admission_no;
    new.user_id             := old.user_id;
    new.email               := old.email;
    new.course_applied      := old.course_applied;
  end if;
  return new;
end $$;

drop trigger if exists guard_student_fields on public.students;
create trigger guard_student_fields
  before insert or update on public.students
  for each row execute function public.guard_student_fields();

-- student_profiles ---------------------------------------------------------
create policy "student or admin reads" on public.student_profiles
  for select to authenticated
  using (admission_no = public.my_admission_no() or public.is_admin());
create policy "student or admin writes" on public.student_profiles
  for insert to authenticated
  with check (admission_no = public.my_admission_no() or public.is_admin());
create policy "student or admin updates" on public.student_profiles
  for update to authenticated
  using (admission_no = public.my_admission_no() or public.is_admin())
  with check (admission_no = public.my_admission_no() or public.is_admin());
create policy "admin deletes" on public.student_profiles
  for delete to authenticated using (public.is_admin());

-- payments: read only. Rows are written by the paystack-verify and
-- submit-application functions with the service role.
create policy "student or admin reads" on public.payments
  for select to authenticated
  using (admission_no = public.my_admission_no() or public.is_admin());

-- results: read only for students. Marking happens in submit_paper() and
-- submit_exam() (next migration), never in the browser.
create policy "student or admin reads" on public.results
  for select to authenticated
  using (user_id = auth.uid() or admission_no = public.my_admission_no() or public.is_admin());
create policy "admin manages" on public.results
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- scores: students read their own and can register a course (empty scores).
create policy "student or admin reads" on public.scores
  for select to authenticated
  using (admission_no = public.my_admission_no() or public.is_admin());
create policy "student registers a course" on public.scores
  for insert to authenticated
  with check (
    admission_no = public.my_admission_no()
    and coalesce(ca_score, 0) = 0 and coalesce(exam_score, 0) = 0 and grade is null
  );
create policy "admin manages" on public.scores
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- attendance
create policy "student or admin reads" on public.attendance
  for select to authenticated
  using (admission_no = public.my_admission_no() or public.is_admin());
create policy "admin manages" on public.attendance
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- exams, subjects, assignments, academic_weeks: signed-in users read, admins write.
create policy "signed-in reads" on public.exams for select to authenticated using (true);
create policy "admin manages" on public.exams
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "signed-in reads" on public.subjects for select to authenticated using (true);
create policy "admin manages" on public.subjects
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "signed-in reads" on public.assignments for select to authenticated using (true);
create policy "admin manages" on public.assignments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "signed-in reads" on public.academic_weeks for select to authenticated using (true);
create policy "admin manages" on public.academic_weeks
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- questions: admins only. Students get questions without answers from
-- get_exam_questions() (next migration).
create policy "admin manages" on public.questions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- announcements: public news is open to everyone (the home page news feed).
create policy "anyone reads public news" on public.announcements
  for select to anon, authenticated using (visibility = 'public');
create policy "signed-in reads all news" on public.announcements
  for select to authenticated using (true);
create policy "admin manages" on public.announcements
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- comments and likes: tie new rows to the person who made them.
alter table public.comments add column if not exists author_id uuid default auth.uid();
alter table public.likes    add column if not exists author_id uuid default auth.uid();

create policy "signed-in reads" on public.comments for select to authenticated using (true);
create policy "own comment" on public.comments
  for insert to authenticated with check (author_id = auth.uid());
create policy "own or admin deletes" on public.comments
  for delete to authenticated using (author_id = auth.uid() or public.is_admin());

create policy "signed-in reads" on public.likes for select to authenticated using (true);
create policy "own like" on public.likes
  for insert to authenticated with check (author_id = auth.uid());
create policy "own or admin removes" on public.likes
  for delete to authenticated
  using (author_id = auth.uid()
         or user_identifier = public.my_admission_no()
         or public.is_admin());

-- Table privileges: the anon role (anyone on the internet) keeps only what the
-- public pages need.
revoke insert, update, delete on all tables in schema public from anon;

-- ---------------------------------------------------------------------------
-- 4. Contact form messages (new table)
-- ---------------------------------------------------------------------------
create table if not exists public.contact_messages (
  id         bigint generated always as identity primary key,
  name       text not null check (char_length(name) between 2 and 120),
  email      text check (email is null or char_length(email) <= 200),
  phone      text check (phone is null or char_length(phone) <= 30),
  subject    text check (subject is null or char_length(subject) <= 160),
  message    text not null check (char_length(message) between 5 and 4000),
  created_at timestamptz not null default now(),
  handled    boolean not null default false
);
alter table public.contact_messages enable row level security;
grant insert (name, email, phone, subject, message) on public.contact_messages to anon, authenticated;
grant select, update, delete on public.contact_messages to authenticated;
create policy "anyone sends a message" on public.contact_messages
  for insert to anon, authenticated with check (true);
create policy "admin reads and handles" on public.contact_messages
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- 5. Documents bucket: private, with signed links
-- ---------------------------------------------------------------------------
-- Passports, birth certificates and O'Level results were public files. The
-- bucket becomes private; the site shows them through short-lived signed links.
-- No file is moved or deleted. New uploads go under applications/<user id>/.

update storage.buckets
   set public = false,
       file_size_limit = 1048576,
       allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf']
 where id = 'documents';

do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and (coalesce(qual, '') ilike '%documents%' or coalesce(with_check, '') ilike '%documents%')
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
end $$;

create policy "documents: upload own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'documents'
    and name like 'applications/' || auth.uid()::text || '/%'
  );

create policy "documents: read own or admin" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents' and (
      public.is_admin()
      or name like 'applications/' || auth.uid()::text || '/%'
      or exists (
        select 1 from public.students s
        where s.user_id = auth.uid()
          and (s.passport_url   like '%/' || storage.objects.name
            or s.birth_cert_url like '%/' || storage.objects.name
            or s.olevel_url     like '%/' || storage.objects.name)
      )
    )
  );

commit;
