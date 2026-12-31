-- Copies the old scores table into results, as earlier results that are
-- already published. The old table is not changed, so the old pages keep
-- working. Runs after 20270105090000_results.sql.
--
-- Each old row is matched to a course through subjects (copied into courses
-- in phase 1), preferring the course in the student's own programme. Where a
-- student has more than one old row for a course, the newest row is copied.
-- Scores are copied exactly as they were, so these sheets don't hold them to
-- today's CA and exam maximums. Grades are worked out again from today's
-- grading scale, and the old grade is kept beside it.

do $$
declare n_sheets int; n_rows int;
begin
  create temp table _legacy on commit drop as
  select distinct on (sc.admission_no, c.id)
         sc.id score_id, sc.admission_no, c.id course_id, sc.ca_score, sc.exam_score, sc.grade
  from public.scores sc
  join public.students st on st.admission_no = sc.admission_no
  cross join lateral (
    select c.id from public.subjects sj join public.courses c on c.legacy_subject_id = sj.id
    where upper(regexp_replace(sj.course_code, '\s+', '', 'g')) = upper(regexp_replace(sc.course_code, '\s+', '', 'g'))
    order by (c.programme_id = st.programme_id) desc nulls last, c.code
    limit 1) c
  where not exists (select 1 from public.result_entries e where e.legacy_score_id = sc.id)
  order by sc.admission_no, c.id, sc.id desc;

  insert into public.result_sheets (course_id, is_legacy, status, ca_max, exam_max, board_ref, created_by)
  select distinct l.course_id, true, 'draft', 100, 100, 'Copied from the old scores table', null::uuid
  from _legacy l
  where not exists (select 1 from public.result_sheets s where s.course_id = l.course_id and s.is_legacy);

  insert into public.result_entries (sheet_id, admission_no, ca_score, exam_score, exam_source, legacy_score_id, legacy_grade)
  select s.id, l.admission_no, l.ca_score, l.exam_score, 'legacy', l.score_id, l.grade
  from _legacy l join public.result_sheets s on s.course_id = l.course_id and s.is_legacy
  where s.status = 'draft'
  on conflict (sheet_id, admission_no) do nothing;
  get diagnostics n_rows = row_count;

  update public.result_sheets set status = 'published', published_at = now()
  where is_legacy and status = 'draft';
  get diagnostics n_sheets = row_count;
  raise notice 'Copied % old scores onto % earlier-results sheets', n_rows, n_sheets;
end $$;
