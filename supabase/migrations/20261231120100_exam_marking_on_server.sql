-- ARRIDA College: mark exams on the server, keep answers out of the browser.
--
-- Written Dec 31, 2026. Applied to the live database Dec 31, 2026 (Hanif said yes).
-- and after 20261231120000_lock_down_access.sql.
--
-- Before: the CBT pages (exam2026, paper2, paper3) carried the answer key in
-- the page, worked out the score in the browser and saved it. Anyone could
-- read the answers or save any score. The portal exams read correct_answer
-- straight from the questions table.
-- After: answers live in tables nobody can read from the site. The browser
-- sends the candidate's choices; these functions mark them and save the result.

begin;

-- Answer keys for the fixed CBT papers ('Paper I', 'Paper II', 'Paper III').
-- Load the keys with a one-off SQL insert in the Supabase SQL editor; they are
-- deliberately not in this repository.
create table if not exists private.exam_keys (
  paper_type text primary key,
  answers    text[] not null,
  updated_at timestamptz not null default now()
);

-- Is this email or admission number already registered? (CBT sign-up page)
create or replace function public.check_registration(p_email text, p_admission_no text)
returns table (email_taken boolean, admission_no_taken boolean)
language sql stable security definer
set search_path = public
as $$
  select
    exists (select 1 from public.students where lower(email) = lower(trim(p_email))),
    exists (select 1 from public.students where lower(admission_no) = lower(trim(p_admission_no)));
$$;
revoke all on function public.check_registration(text, text) from public;
grant execute on function public.check_registration(text, text) to anon, authenticated;

-- Has the signed-in candidate already sat this paper?
create or replace function public.has_sat_paper(p_paper text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.results
    where user_id = auth.uid() and paper_type = p_paper and exam_id is null);
$$;
revoke all on function public.has_sat_paper(text) from public;
grant execute on function public.has_sat_paper(text) to authenticated;

-- Mark a fixed CBT paper. p_answers is an object of question number (from 1)
-- to the chosen letter, e.g. {"1":"B","2":"D"}.
create or replace function public.submit_paper(p_paper text, p_answers jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_student public.students;
  v_key     text[];
  v_score   int := 0;
  v_total   int;
  i         int;
begin
  if auth.uid() is null then
    raise exception 'Please sign in first.';
  end if;

  select * into v_student from public.students where user_id = auth.uid() limit 1;
  if not found then
    raise exception 'No candidate record for this account.';
  end if;

  select answers into v_key from private.exam_keys where paper_type = p_paper;
  if v_key is null then
    raise exception 'This paper is not open for marking yet.';
  end if;

  -- One attempt per paper. The lock stops two quick submits both counting.
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text || p_paper));
  if exists (select 1 from public.results
             where user_id = auth.uid() and paper_type = p_paper and exam_id is null) then
    raise exception 'You have already submitted %.', p_paper;
  end if;

  v_total := coalesce(array_length(v_key, 1), 0);
  for i in 1 .. v_total loop
    if upper(coalesce(p_answers ->> i::text, '')) = upper(v_key[i]) then
      v_score := v_score + 1;
    end if;
  end loop;

  insert into public.results (user_id, admission_no, score, total, total_questions, paper_type)
  values (auth.uid(), v_student.admission_no, v_score, v_total, v_total, p_paper);

  return jsonb_build_object('score', v_score, 'total', v_total);
end $$;
revoke all on function public.submit_paper(text, jsonb) from public;
grant execute on function public.submit_paper(text, jsonb) to authenticated;

-- Questions for a portal exam, without the answers. Only for an open exam in
-- the student's own course (admins can preview any).
create or replace function public.get_exam_questions(p_exam uuid)
returns table (id bigint, question text, option_a text, option_b text, option_c text, option_d text)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not public.is_admin() and not exists (
      select 1 from public.exams e join public.students s on s.course_applied = e.course
      where e.id = p_exam and e.status = 'Open' and s.user_id = auth.uid()) then
    raise exception 'This exam is not open for you.';
  end if;
  return query
    select q.id, q.question, q.option_a, q.option_b, q.option_c, q.option_d
    from public.questions q where q.exam_id = p_exam order by q.id;
end $$;
revoke all on function public.get_exam_questions(uuid) from public;
grant execute on function public.get_exam_questions(uuid) to authenticated;

-- Mark a portal exam. p_answers maps question id to letter, e.g. {"12":"C"}.
create or replace function public.submit_exam(p_exam uuid, p_answers jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_student public.students;
  v_exam    public.exams;
  v_score   int;
  v_total   int;
begin
  select * into v_student from public.students where user_id = auth.uid() limit 1;
  if not found then raise exception 'No student record for this account.'; end if;

  select * into v_exam from public.exams where id = p_exam;
  if not found or v_exam.status <> 'Open' or v_exam.course is distinct from v_student.course_applied then
    raise exception 'This exam is not open for you.';
  end if;

  perform pg_advisory_xact_lock(hashtext(auth.uid()::text || p_exam::text));
  if exists (select 1 from public.results
             where exam_id = p_exam and admission_no = v_student.admission_no) then
    raise exception 'You have already submitted this exam.';
  end if;

  select count(*),
         count(*) filter (where upper(coalesce(p_answers ->> q.id::text, '')) = upper(q.correct_answer))
    into v_total, v_score
    from public.questions q where q.exam_id = p_exam;

  insert into public.results (exam_id, user_id, admission_no, score, total, total_questions, paper_type)
  values (p_exam, auth.uid(), v_student.admission_no, v_score, v_total, v_total, v_exam.title);

  return jsonb_build_object('score', v_score, 'total', v_total,
                            'released', coalesce(v_exam.results_released, false));
end $$;
revoke all on function public.submit_exam(uuid, jsonb) from public;
grant execute on function public.submit_exam(uuid, jsonb) to authenticated;

-- Supabase gives anon execute on new functions by default; these need a sign-in.
revoke execute on function public.get_exam_questions(uuid), public.has_sat_paper(text),
  public.submit_exam(uuid, jsonb), public.submit_paper(text, jsonb) from anon;

commit;
