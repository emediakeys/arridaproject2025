-- Phase 7b: transcripts and statements of result.
--   A student or graduate asks for a transcript and names where it goes.
--   Where the school charges a fee, the bursar records the payment (a bank
--   teller, POS slip or cash), which gets a receipt like any other. The
--   registrar approves; the system then freezes a copy of the published
--   results, so the document and its check always agree, and gives it a code
--   that whoever receives it can check on the public page.
--
-- Additive: new table and settings. Runs after 20270107090000_graduation.sql.

insert into public.college_settings (key, value, label, help, sort_order) values
  ('transcript_fee', '0', 'Transcript fee per copy (naira)',
   'School to confirm. 0 means transcripts are free. The bursar records the payment before the registrar approves.', 90),
  ('transcript_note', '"This transcript shows published results only. Check it with the code under the QR code."',
   'Line printed at the foot of every transcript', null, 91)
on conflict (key) do nothing;

create table if not exists public.transcript_requests (
  id                  uuid primary key default gen_random_uuid(),
  admission_no        text not null references public.students(admission_no),
  kind                text not null default 'transcript' check (kind in ('transcript', 'statement')),
  purpose             text,
  destination_name    text not null,
  destination_email   text,
  destination_address text,
  copies              int not null default 1 check (copies between 1 and 10),
  fee_amount          numeric(12,2) not null default 0 check (fee_amount >= 0),
  payment_ref         text references public.payments(reference),
  paid_at             timestamptz,
  status              text not null default 'requested' check (status in ('requested', 'issued', 'rejected', 'cancelled')),
  review_note         text,
  reviewed_by         uuid references auth.users(id),
  reviewed_at         timestamptz,
  verify_code         text not null unique default 'T' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 11)),
  snapshot            jsonb,
  created_at          timestamptz not null default now()
);
create index if not exists transcript_requests_student on public.transcript_requests (admission_no);
create index if not exists transcript_requests_status on public.transcript_requests (status, created_at);

-- Is the fee settled? Free requests are; paid ones need a payment that still stands.
create or replace function public.transcript_paid(p_req uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select r.fee_amount = 0 or exists (select 1 from public.payments p where p.reference = r.payment_ref and p.status = 'Success')
  from public.transcript_requests r where r.id = p_req;
$$;

create or replace function public.request_transcript(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare adm text := public.my_admission_no(); st record; fee numeric; n int; rid uuid;
begin
  if adm is null then raise exception 'No student record for this account.'; end if;
  select * into st from public.students where admission_no = adm;
  if st.status not in ('matriculated', 'graduated', 'withdrawn') then raise exception 'Transcripts are for students and former students.'; end if;
  if coalesce(trim(p ->> 'destination_name'), '') = '' then raise exception 'Say who the transcript is for.'; end if;
  if coalesce(p ->> 'destination_email', '') <> '' and (p ->> 'destination_email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Check the email address.';
  end if;
  if (select count(*) from public.transcript_requests where admission_no = adm and status = 'requested') >= 3 then
    raise exception 'You have 3 requests waiting. Wait for one to be issued, or cancel one.';
  end if;
  n := coalesce(nullif(p ->> 'copies', '')::int, 1);
  if n < 1 or n > 10 then raise exception 'Ask for 1 to 10 copies.'; end if;
  fee := coalesce((public.setting('transcript_fee') #>> '{}')::numeric, 0) * n;
  insert into public.transcript_requests (admission_no, kind, purpose, destination_name, destination_email, destination_address, copies, fee_amount, paid_at)
  values (adm, coalesce(nullif(p ->> 'kind', ''), 'transcript'), nullif(trim(p ->> 'purpose'), ''), trim(p ->> 'destination_name'),
          nullif(trim(p ->> 'destination_email'), ''), nullif(trim(p ->> 'destination_address'), ''), n, fee,
          case when fee = 0 then now() end)
  returning id into rid;
  return rid;
end $$;

create or replace function public.cancel_transcript_request(p_req uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from public.transcript_requests where id = p_req for update;
  if r.id is null or r.admission_no is distinct from public.my_admission_no() then raise exception 'Request not found.'; end if;
  if r.status <> 'requested' then raise exception 'Only a waiting request can be cancelled.'; end if;
  if r.payment_ref is not null then raise exception 'This request is paid. Ask the Registry to cancel it, so the Bursary can refund you.'; end if;
  update public.transcript_requests set status = 'cancelled', reviewed_at = now() where id = r.id;
end $$;

-- The bursar records the transcript fee. It gets a receipt like any payment.
create or replace function public.record_transcript_payment(p_req uuid, p_method text, p_bank_ref text default null, p_paid_on date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; ref text; rcpt text;
begin
  if not public.has_role('bursar') then raise exception 'Only the bursar can record payments.'; end if;
  select * into r from public.transcript_requests where id = p_req for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if r.status <> 'requested' then raise exception 'This request is %.', r.status; end if;
  if r.fee_amount = 0 then raise exception 'This request has no fee.'; end if;
  if public.transcript_paid(r.id) then raise exception 'This request is already paid.'; end if;
  if p_method not in ('bank', 'pos', 'cash') then raise exception 'Choose bank, POS or cash.'; end if;
  if p_method in ('bank', 'pos') and coalesce(trim(p_bank_ref), '') = '' then raise exception 'Enter the teller or POS slip number.'; end if;
  if p_paid_on is not null and p_paid_on > (now() at time zone 'Africa/Lagos')::date then raise exception 'The payment date can''t be in the future.'; end if;
  if p_bank_ref is not null and exists (select 1 from public.payments where method = p_method and lower(bank_ref) = lower(trim(p_bank_ref)) and status = 'Success') then
    raise exception 'That teller or slip number has already been entered.';
  end if;
  ref := 'TRN-' || to_char(now() at time zone 'Africa/Lagos', 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.payments (reference, admission_no, amount, fee_type, status, method, bank_ref, note, recorded_by, verified_at, date)
  values (ref, r.admission_no, r.fee_amount, 'Transcript', 'Success', p_method, nullif(trim(p_bank_ref), ''),
          'Transcript request for ' || r.destination_name, auth.uid(), now(),
          coalesce(p_paid_on::timestamptz + interval '12 hours', now()))
  returning receipt_no into rcpt;
  update public.transcript_requests set payment_ref = ref, paid_at = now() where id = r.id;
  return jsonb_build_object('reference', ref, 'receipt_no', rcpt);
end $$;

-- The registrar issues (freezing the published results) or turns down a request.
create or replace function public.review_transcript(p_req uuid, p_issue boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r record; res jsonb; cert jsonb;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can issue transcripts.'; end if;
  select * into r from public.transcript_requests where id = p_req for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if r.status <> 'requested' then raise exception 'This request is %.', r.status; end if;
  if not p_issue then
    if coalesce(trim(p_note), '') = '' then raise exception 'Say why the request is turned down.'; end if;
    update public.transcript_requests set status = 'rejected', review_note = trim(p_note), reviewed_by = auth.uid(), reviewed_at = now() where id = r.id;
    return;
  end if;
  if not public.transcript_paid(r.id) then raise exception 'The fee for this request isn''t paid yet.'; end if;
  res := public.results_for(r.admission_no);
  if jsonb_array_length(res -> 'semesters') = 0 and jsonb_array_length(res -> 'earlier') = 0 then
    raise exception 'The student has no published results yet.';
  end if;
  select jsonb_build_object('certificate_no', c.certificate_no, 'award', c.award, 'final_class', c.final_class,
                            'graduation_date', c.graduation_date)
    into cert from public.certificates c where c.admission_no = r.admission_no and c.status = 'valid';
  update public.transcript_requests set status = 'issued', review_note = nullif(trim(p_note), ''), reviewed_by = auth.uid(), reviewed_at = now(),
         snapshot = res || jsonb_build_object('certificate', cert, 'issued_at', now(),
                      'status', (select status from public.students where admission_no = r.admission_no))
   where id = r.id;
end $$;

-- Requests for the registry and the bursary.
create or replace function public.transcript_queue(p_status text default 'requested')
returns table (id uuid, admission_no text, matric_no text, name text, programme text, kind text, destination_name text,
               destination_email text, copies int, fee_amount numeric, paid boolean, payment_ref text, status text,
               review_note text, verify_code text, created_at timestamptz, reviewed_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.admission_no, s.matric_no, trim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')), p.name,
         r.kind, r.destination_name, r.destination_email, r.copies, r.fee_amount, public.transcript_paid(r.id), r.payment_ref,
         r.status, r.review_note, case when r.status = 'issued' then r.verify_code end, r.created_at, r.reviewed_at
  from public.transcript_requests r join public.students s on s.admission_no = r.admission_no
  left join public.programmes p on p.id = s.programme_id
  where (public.has_role('registrar') or public.has_role('bursar'))
    and (p_status is null or r.status = p_status)
  order by r.created_at;
$$;

create or replace function public.my_transcript_requests()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'destination_name', r.destination_name,
           'copies', r.copies, 'fee_amount', r.fee_amount, 'paid', public.transcript_paid(r.id), 'status', r.status,
           'review_note', r.review_note, 'created_at', r.created_at, 'reviewed_at', r.reviewed_at) order by r.created_at desc), '[]'::jsonb)
  from public.transcript_requests r where r.admission_no = public.my_admission_no();
$$;

-- The issued document, for the student to download and the registry to print.
create or replace function public.transcript_document(p_req uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  select * into r from public.transcript_requests where id = p_req;
  if r.id is null or (r.admission_no is distinct from public.my_admission_no() and not public.has_role('registrar')) then
    raise exception 'Transcript not found.';
  end if;
  if r.status <> 'issued' then raise exception 'This transcript hasn''t been issued.'; end if;
  return r.snapshot || jsonb_build_object('kind', r.kind, 'destination_name', r.destination_name, 'destination_address', r.destination_address,
    'copies', r.copies, 'verify_code', r.verify_code, 'note', public.setting('transcript_note') #>> '{}');
end $$;

-- Public check by the code under the transcript's QR code. Shows the summary
-- the receiver needs to match against the paper, not every course.
create or replace function public.verify_transcript(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('found', true, 'kind', r.kind,
             'name', r.snapshot #>> '{student,name}', 'matric_no', r.snapshot #>> '{student,matric_no}',
             'programme', r.snapshot #>> '{student,programme}', 'issued_at', r.reviewed_at, 'sent_to', r.destination_name,
             'cgpa', (select x ->> 'cgpa' from jsonb_array_elements(r.snapshot -> 'semesters') with ordinality t(x, n) order by n desc limit 1),
             'semesters', jsonb_array_length(r.snapshot -> 'semesters'),
             'final_class', r.snapshot #>> '{certificate,final_class}', 'status', 'valid')
    from public.transcript_requests r
    where r.verify_code = upper(trim(p_code)) and r.status = 'issued'), jsonb_build_object('found', false));
$$;

drop trigger if exists audit on public.transcript_requests;
create trigger audit after insert or update or delete on public.transcript_requests for each row execute function public.audit_row();

-- An issued transcript is never changed or deleted.
create or replace function public.transcript_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'A transcript request is never deleted.'; end if;
  if old.status = 'issued' then raise exception 'An issued transcript can''t be changed.'; end if;
  return new;
end $$;
drop trigger if exists guard on public.transcript_requests;
create trigger guard before update or delete on public.transcript_requests for each row execute function public.transcript_guard();

alter table public.transcript_requests enable row level security;
drop policy if exists "own or office read" on public.transcript_requests;
create policy "own or office read" on public.transcript_requests for select to authenticated
  using (admission_no = public.my_admission_no() or public.has_role('registrar') or public.has_role('bursar'));
revoke all on public.transcript_requests from anon, authenticated;
grant select on public.transcript_requests to authenticated;
grant all on public.transcript_requests to service_role;

revoke execute on function public.transcript_guard() from public, anon, authenticated;
revoke execute on function public.transcript_paid(uuid), public.request_transcript(jsonb), public.cancel_transcript_request(uuid),
  public.record_transcript_payment(uuid, text, text, date), public.review_transcript(uuid, boolean, text),
  public.transcript_queue(text), public.my_transcript_requests(), public.transcript_document(uuid)
  from public, anon;
grant execute on function public.transcript_paid(uuid), public.request_transcript(jsonb), public.cancel_transcript_request(uuid),
  public.record_transcript_payment(uuid, text, text, date), public.review_transcript(uuid, boolean, text),
  public.transcript_queue(text), public.my_transcript_requests(), public.transcript_document(uuid)
  to authenticated, service_role;
grant execute on function public.verify_transcript(text) to anon, authenticated, service_role;
