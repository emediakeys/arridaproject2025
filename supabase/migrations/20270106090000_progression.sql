-- Phase 6a: progression.
--   At the end of each session the registrar or exams officer drafts a
--   promotion list for a programme and level. The system recommends, for each
--   student, promote, promote on probation, repeat the level, advise to
--   withdraw, or programme completed, by rules the school can change in
--   College setup. Staff can change a decision with a note. The registrar
--   confirms the list with the academic board's decision; then levels move
--   and every move is kept in level_history.
--
-- Additive: new tables and settings. Students' current_level and status
-- change only when a list is confirmed. Runs after 20270105090100_legacy_scores.sql.

-- ---------------------------------------------------------------- rules
insert into public.college_settings (key, value, label, help, sort_order) values
  ('repeat_failed_units', '12', 'Failed units in a session that mean repeating the level',
   'School to confirm. A student who fails more units than this in the session repeats the level. Fewer, and the failed courses become carry-overs.', 60),
  ('probation_promotes', 'true', 'Students on probation still move up a level',
   'School to confirm. true: a student on probation moves up and stays on probation. false: they repeat the level.', 61),
  ('final_level_needs_all_passed', 'true', 'Final-year students need every course passed to finish',
   'School to confirm. true: a final-year student with carry-overs repeats the level instead of finishing.', 62)
on conflict (key) do nothing;

-- ---------------------------------------------------------------- tables
create table if not exists public.promotion_lists (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.academic_sessions(id),
  programme_id  uuid not null references public.programmes(id),
  level         int  not null check (level between 1 and 6),
  status        text not null default 'draft' check (status in ('draft', 'confirmed')),
  board_ref     text,
  created_by    uuid references auth.users(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  refreshed_at  timestamptz not null default now(),
  confirmed_by  uuid references auth.users(id),
  confirmed_at  timestamptz,
  unique (session_id, programme_id, level)
);

create table if not exists public.promotion_entries (
  id             uuid primary key default gen_random_uuid(),
  list_id        uuid not null references public.promotion_lists(id) on delete cascade,
  admission_no   text not null references public.students(admission_no),
  from_level     int  not null,
  gpa            numeric(4,2),
  cgpa           numeric(4,2),
  standing       text,
  units_taken    int not null default 0,
  units_failed   int not null default 0,
  carry_overs    int not null default 0,
  recommendation text not null check (recommendation in ('promote', 'promote_probation', 'repeat', 'withdraw', 'completed', 'no_results')),
  reason         text,
  decision       text check (decision in ('promote', 'promote_probation', 'repeat', 'withdraw', 'completed')),
  decision_note  text,
  decided_by     uuid references auth.users(id),
  decided_at     timestamptz,
  unique (list_id, admission_no)
);
create index if not exists promotion_entries_student on public.promotion_entries (admission_no);

create table if not exists public.level_history (
  id           bigint generated always as identity primary key,
  admission_no text not null references public.students(admission_no) on update cascade,
  session_id   uuid references public.academic_sessions(id),
  from_level   int,
  to_level     int,
  decision     text not null check (decision in ('entry', 'promote', 'promote_probation', 'repeat', 'withdraw', 'completed')),
  list_id      uuid references public.promotion_lists(id),
  board_ref    text,
  note         text,
  by_user      uuid references auth.users(id) default auth.uid(),
  at           timestamptz not null default now()
);
create index if not exists level_history_student on public.level_history (admission_no, at);

-- The level each current student started at, so the history has a first row.
insert into public.level_history (admission_no, session_id, from_level, to_level, decision, note, by_user, at)
select s.admission_no, s.entry_session_id, null, s.current_level, 'entry', 'Level when promotion records began', null,
       coalesce(s.matriculated_at, now())
from public.students s
where s.current_level is not null
  and not exists (select 1 from public.level_history h where h.admission_no = s.admission_no);

-- ---------------------------------------------------------------- helpers
create or replace function public.can_manage_promotion()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('registrar') or public.has_role('exams_officer');
$$;

-- What the rules recommend for one student at the end of a session.
create or replace function public.promotion_recommendation(p_adm text, p_session uuid, p_level int, p_duration int,
  out gpa numeric, out cgpa numeric, out standing text, out units_taken int, out units_failed int,
  out carry_overs int, out recommendation text, out reason text)
language plpgsql stable security definer set search_path = public as $$
declare last record; lim int := coalesce((public.setting('repeat_failed_units') #>> '{}')::int, 12);
        prob_up boolean := coalesce((public.setting('probation_promotes') #>> '{}')::boolean, true);
        final_all boolean := coalesce((public.setting('final_level_needs_all_passed') #>> '{}')::boolean, true);
begin
  select r.* into last from public.semester_results r join public.semesters s on s.id = r.semester_id
   where r.admission_no = p_adm and s.session_id = p_session
   order by s.number desc limit 1;
  select coalesce(sum(r.units_taken), 0)::int, coalesce(sum(r.units_failed), 0)::int into units_taken, units_failed
    from public.semester_results r join public.semesters s on s.id = r.semester_id
   where r.admission_no = p_adm and s.session_id = p_session;
  select count(*)::int into carry_overs from public.carry_overs(p_adm);
  gpa := last.gpa; cgpa := last.cgpa; standing := last.standing;

  if last.admission_no is null then
    recommendation := 'no_results'; reason := 'No published results this session';
  elsif last.standing = 'withdraw' then
    recommendation := 'withdraw'; reason := 'CGPA ' || coalesce(last.cgpa::text, '') || ' is below the withdrawal line';
  elsif units_failed > lim then
    recommendation := 'repeat'; reason := units_failed || ' units failed, more than ' || lim;
  elsif p_duration is not null and p_level >= p_duration then
    if carry_overs > 0 and final_all then
      recommendation := 'repeat'; reason := 'Final year with ' || carry_overs || ' course(s) still to pass';
    else
      recommendation := 'completed'; reason := 'Final year passed';
    end if;
  elsif last.standing = 'probation' then
    if prob_up then recommendation := 'promote_probation'; reason := 'CGPA ' || coalesce(last.cgpa::text, '') || ' is below the probation line';
    else recommendation := 'repeat'; reason := 'On probation, and the rules keep them at this level'; end if;
  else
    recommendation := 'promote';
    reason := case when carry_overs > 0 then carry_overs || ' carry-over(s) to register again' end;
  end if;
end $$;

-- ---------------------------------------------------------------- lists
-- Draft (or refresh) the list for a programme and level. Students are those
-- matriculated in the programme at that level. A decision someone already
-- changed is kept; recommendations are worked out again.
create or replace function public.draft_promotion_list(p_programme uuid, p_level int, p_session uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare ses uuid := coalesce(p_session, public.current_session_id()); lid uuid; l record; dur int; s record; r record;
begin
  if not public.can_manage_promotion() then raise exception 'Only the registrar or the exams officer can draft a promotion list.'; end if;
  if ses is null then raise exception 'No current session is set.'; end if;
  select duration_years into dur from public.programmes where id = p_programme;
  if not found then raise exception 'Programme not found.'; end if;
  select * into l from public.promotion_lists where session_id = ses and programme_id = p_programme and level = p_level for update;
  if l.status = 'confirmed' then raise exception 'This promotion list is already confirmed.'; end if;
  if l.id is null then
    insert into public.promotion_lists (session_id, programme_id, level) values (ses, p_programme, p_level) returning id into lid;
  else
    lid := l.id;
    update public.promotion_lists set refreshed_at = now() where id = lid;
    -- Students who have since left this level come off a draft list.
    delete from public.promotion_entries e using public.students st
     where e.list_id = lid and st.admission_no = e.admission_no
       and (st.status <> 'matriculated' or st.programme_id is distinct from p_programme or st.current_level is distinct from p_level);
  end if;
  for s in select admission_no from public.students
           where status = 'matriculated' and programme_id = p_programme and current_level = p_level loop
    select * into r from public.promotion_recommendation(s.admission_no, ses, p_level, dur);
    insert into public.promotion_entries (list_id, admission_no, from_level, gpa, cgpa, standing, units_taken, units_failed,
                                          carry_overs, recommendation, reason, decision)
    values (lid, s.admission_no, p_level, r.gpa, r.cgpa, r.standing, r.units_taken, r.units_failed, r.carry_overs,
            r.recommendation, r.reason, nullif(r.recommendation, 'no_results'))
    on conflict (list_id, admission_no) do update set
      gpa = excluded.gpa, cgpa = excluded.cgpa, standing = excluded.standing, units_taken = excluded.units_taken,
      units_failed = excluded.units_failed, carry_overs = excluded.carry_overs,
      recommendation = excluded.recommendation, reason = excluded.reason,
      decision = case when promotion_entries.decided_by is null then excluded.decision else promotion_entries.decision end;
  end loop;
  return lid;
end $$;

-- Change one student's decision. A decision that differs from the
-- recommendation needs a note.
create or replace function public.set_promotion_decision(p_entry uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare e record; l record; dur int;
begin
  if not public.can_manage_promotion() then raise exception 'Only the registrar or the exams officer can change a decision.'; end if;
  select * into e from public.promotion_entries where id = p_entry for update;
  if e.id is null then raise exception 'Entry not found.'; end if;
  select * into l from public.promotion_lists where id = e.list_id;
  if l.status <> 'draft' then raise exception 'This promotion list is confirmed and locked.'; end if;
  if p_decision not in ('promote', 'promote_probation', 'repeat', 'withdraw', 'completed') then
    raise exception 'A decision is promote, promote on probation, repeat, withdraw or completed.';
  end if;
  select duration_years into dur from public.programmes where id = l.programme_id;
  if p_decision in ('promote', 'promote_probation') and dur is not null and l.level >= dur then
    raise exception 'Level % is the programme''s final year, so the student can''t move up. Choose completed or repeat.', l.level;
  end if;
  if p_decision is distinct from e.recommendation and coalesce(trim(p_note), '') = '' then
    raise exception 'Say why this differs from the recommendation.';
  end if;
  update public.promotion_entries set decision = p_decision, decision_note = nullif(trim(p_note), ''),
         decided_by = auth.uid(), decided_at = now() where id = e.id;
end $$;

-- The registrar confirms the list with the board's decision. Levels move,
-- withdrawn students are marked withdrawn, and the history is kept.
create or replace function public.confirm_promotion_list(p_list uuid, p_board_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l record; e record; undecided int; n int := 0; dur int;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can confirm a promotion list.'; end if;
  select * into l from public.promotion_lists where id = p_list for update;
  if l.id is null then raise exception 'Promotion list not found.'; end if;
  if l.status <> 'draft' then raise exception 'This promotion list is already confirmed.'; end if;
  if coalesce(trim(p_board_ref), '') = '' then raise exception 'Record the board''s decision, for example the meeting date and minute number.'; end if;
  select count(*) into undecided from public.promotion_entries where list_id = l.id and decision is null;
  if undecided > 0 then raise exception '% student(s) have no decision yet.', undecided; end if;
  if not exists (select 1 from public.promotion_entries where list_id = l.id) then raise exception 'The list has no students.'; end if;
  select duration_years into dur from public.programmes where id = l.programme_id;

  for e in select pe.*, st.current_level cur, st.status st_status, st.programme_id prog
           from public.promotion_entries pe join public.students st on st.admission_no = pe.admission_no
           where pe.list_id = l.id for update of st loop
    if e.cur is distinct from l.level or e.st_status <> 'matriculated' or e.prog is distinct from l.programme_id then
      raise exception 'Student % is no longer matriculated at level % in this programme. Refresh the list first.', e.admission_no, l.level;
    end if;
    if e.decision in ('promote', 'promote_probation') then
      if dur is not null and l.level >= dur then raise exception 'Student % is in the final year and can''t move up.', e.admission_no; end if;
      update public.students set current_level = l.level + 1 where admission_no = e.admission_no;
    elsif e.decision = 'withdraw' then
      perform set_config('arrida.note', 'Advised to withdraw: ' || p_board_ref, true);
      update public.students set status = 'withdrawn' where admission_no = e.admission_no;
      perform set_config('arrida.note', '', true);
    end if;
    insert into public.level_history (admission_no, session_id, from_level, to_level, decision, list_id, board_ref, note)
    values (e.admission_no, l.session_id, l.level,
            case when e.decision in ('promote', 'promote_probation') then l.level + 1 else l.level end,
            e.decision, l.id, p_board_ref, e.decision_note);
    n := n + 1;
  end loop;
  update public.promotion_lists set status = 'confirmed', board_ref = p_board_ref, confirmed_by = auth.uid(), confirmed_at = now() where id = l.id;
  return jsonb_build_object('students', n);
end $$;

-- Confirmed lists and their entries are locked.
create or replace function public.promotion_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare st text;
begin
  if tg_table_name = 'promotion_lists' then
    if tg_op = 'DELETE' and old.status = 'confirmed' then raise exception 'A confirmed promotion list is never deleted.'; end if;
    if tg_op = 'UPDATE' and old.status = 'confirmed' then raise exception 'A confirmed promotion list can''t be changed.'; end if;
    return coalesce(new, old);
  end if;
  select status into st from public.promotion_lists where id = coalesce(new.list_id, old.list_id);
  if st = 'confirmed' then raise exception 'This promotion list is confirmed and locked.'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists guard on public.promotion_lists;
create trigger guard before update or delete on public.promotion_lists for each row execute function public.promotion_guard();
drop trigger if exists guard on public.promotion_entries;
create trigger guard before insert or update or delete on public.promotion_entries for each row execute function public.promotion_guard();

create or replace function public.level_history_guard()
returns trigger language plpgsql set search_path = public as $$
begin raise exception 'Level history is never changed or deleted.'; end $$;
drop trigger if exists guard on public.level_history;
create trigger guard before update or delete on public.level_history for each row execute function public.level_history_guard();

-- Lists for the staff page: every programme and level with matriculated
-- students this session, and the list's state if one exists.
create or replace function public.promotion_overview(p_session uuid default null)
returns table (programme_id uuid, programme text, level int, duration_years int, students int,
               list_id uuid, status text, decided int, confirmed_at timestamptz)
language sql stable security definer set search_path = public as $$
  with ses as (select coalesce(p_session, public.current_session_id()) id),
  groups as (
    select st.programme_id, st.current_level lvl, count(*)::int n from public.students st
    where st.status = 'matriculated' and st.programme_id is not null and st.current_level is not null group by 1, 2
    union
    select l.programme_id, l.level, 0 from public.promotion_lists l, ses where l.session_id = ses.id)
  select p.id, p.name, g.lvl, p.duration_years,
         greatest(max(g.n), coalesce((select count(*)::int from public.promotion_entries e where e.list_id = l.id), 0)),
         l.id, l.status,
         (select count(*)::int from public.promotion_entries e where e.list_id = l.id and e.decision is not null),
         l.confirmed_at
  from groups g join public.programmes p on p.id = g.programme_id
  cross join ses
  left join public.promotion_lists l on l.session_id = ses.id and l.programme_id = g.programme_id and l.level = g.lvl
  where public.can_manage_promotion() or public.is_hod_for(p.id)
  group by p.id, p.name, g.lvl, p.duration_years, l.id, l.status, l.confirmed_at
  order by p.name, g.lvl;
$$;

create or replace function public.promotion_list(p_list uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l record;
begin
  select pl.*, p.name programme, p.duration_years, a.name session into l
    from public.promotion_lists pl join public.programmes p on p.id = pl.programme_id
    join public.academic_sessions a on a.id = pl.session_id where pl.id = p_list;
  if l.id is null then raise exception 'Promotion list not found.'; end if;
  if not (public.can_manage_promotion() or public.is_hod_for(l.programme_id)) then raise exception 'You can''t see this promotion list.'; end if;
  return jsonb_build_object('id', l.id, 'session', l.session, 'programme', l.programme, 'level', l.level,
    'final_year', l.duration_years is not null and l.level >= l.duration_years,
    'status', l.status, 'board_ref', l.board_ref, 'confirmed_at', l.confirmed_at, 'refreshed_at', l.refreshed_at,
    'can_edit', l.status = 'draft' and public.can_manage_promotion(),
    'can_confirm', l.status = 'draft' and public.has_role('registrar'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'admission_no', e.admission_no, 'matric_no', st.matric_no,
        'name', trim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')),
        'gpa', e.gpa, 'cgpa', e.cgpa, 'standing', e.standing, 'units_taken', e.units_taken, 'units_failed', e.units_failed,
        'carry_overs', e.carry_overs, 'recommendation', e.recommendation, 'reason', e.reason, 'decision', e.decision,
        'note', e.decision_note, 'changed', e.decided_by is not null) order by coalesce(st.matric_no, st.admission_no))
      from public.promotion_entries e join public.students st on st.admission_no = e.admission_no where e.list_id = l.id), '[]'::jsonb));
end $$;

-- A student's own level history.
create or replace function public.my_level_history()
returns table (session text, from_level int, to_level int, decision text, at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.name, h.from_level, h.to_level, h.decision, h.at
  from public.level_history h left join public.academic_sessions a on a.id = h.session_id
  where h.admission_no = public.my_admission_no() order by h.at, h.id;
$$;

-- ---------------------------------------------------------------- audit
do $$ declare t text; begin
  foreach t in array array['promotion_lists','promotion_entries','level_history']
  loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- access
alter table public.promotion_lists   enable row level security;
alter table public.promotion_entries enable row level security;
alter table public.level_history     enable row level security;

drop policy if exists "staff read" on public.promotion_lists;
create policy "staff read" on public.promotion_lists for select to authenticated
  using (public.can_manage_promotion() or public.is_hod_for(programme_id));
drop policy if exists "staff read" on public.promotion_entries;
create policy "staff read" on public.promotion_entries for select to authenticated
  using (exists (select 1 from public.promotion_lists l where l.id = list_id
                 and (public.can_manage_promotion() or public.is_hod_for(l.programme_id))));
drop policy if exists "own or staff read" on public.level_history;
create policy "own or staff read" on public.level_history for select to authenticated
  using (admission_no = public.my_admission_no() or public.can_manage_promotion()
         or exists (select 1 from public.students s where s.admission_no = level_history.admission_no
                    and (public.can_advise(s.programme_id) or public.is_hod_for(s.programme_id))));

revoke all on public.promotion_lists, public.promotion_entries, public.level_history from anon, authenticated;
grant select on public.promotion_lists, public.promotion_entries, public.level_history to authenticated;
grant all on public.promotion_lists, public.promotion_entries, public.level_history to service_role;

revoke execute on function public.promotion_recommendation(text, uuid, int, int), public.promotion_guard(), public.level_history_guard()
  from public, anon, authenticated;
grant execute on function public.promotion_recommendation(text, uuid, int, int) to service_role;
revoke execute on function public.can_manage_promotion(), public.draft_promotion_list(uuid, int, uuid),
  public.set_promotion_decision(uuid, text, text), public.confirm_promotion_list(uuid, text),
  public.promotion_overview(uuid), public.promotion_list(uuid), public.my_level_history()
  from public, anon;
grant execute on function public.can_manage_promotion(), public.draft_promotion_list(uuid, int, uuid),
  public.set_promotion_decision(uuid, text, text), public.confirm_promotion_list(uuid, text),
  public.promotion_overview(uuid), public.promotion_list(uuid), public.my_level_history()
  to authenticated, service_role;
