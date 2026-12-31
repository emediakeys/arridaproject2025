-- Phase 3: fees and payments.
--
-- Written Dec 31, 2026. NOT applied to the live database yet: it waits for
-- Hanif's separate yes.
--
-- Before: a student had two yes/no flags (acceptance paid, tuition paid), the
-- amounts were fixed in the code, and only Paystack could mark a fee paid.
-- Now: each fee becomes a bill with a balance. Paystack payments and the
-- bursar's bank, POS and cash entries reduce it. Bills can be paid in
-- instalments where the school allows. Every payment gets a receipt number
-- and a code anyone can check. The school decides, as settings, what a
-- balance blocks (matric number, exams, course registration).
--
-- Nothing is deleted. Today's 12 payments stay and are linked to bills.
-- The two old flags stay too, and are now worked out from the bills.
begin;

-- ---------------------------------------------------------------- fee items
-- A fee can be for one session only. Empty means every session.
alter table public.fee_items add column if not exists session_id uuid references public.academic_sessions(id);

-- ---------------------------------------------------------------- bills
-- One bill per student, kind and session. School fees (Tuition and Other
-- fee items) share one bill for the session; the application form and the
-- acceptance fee have their own.
create table if not exists public.invoices (
  id                 uuid primary key default gen_random_uuid(),
  admission_no       text not null references public.students(admission_no),
  session_id         uuid not null references public.academic_sessions(id),
  kind               text not null check (kind in ('Application','Acceptance','Tuition')),
  min_first_override numeric(12,2) check (min_first_override is null or min_first_override > 0),
  plan_note          text,
  plan_by            uuid references auth.users(id),
  plan_at            timestamptz,
  created_at         timestamptz not null default now(),
  unique (admission_no, kind, session_id)
);

-- The lines of a bill are copied from the fee items when the bill is made,
-- so a later fee change doesn't alter a bill already given. The bursar's
-- adjustments (a discount, a waiver, an extra charge) are lines too.
create table if not exists public.invoice_lines (
  id                bigint generated always as identity primary key,
  invoice_id        uuid not null references public.invoices(id),
  fee_item_id       uuid references public.fee_items(id),
  description       text not null,
  amount            numeric(12,2) not null,
  allow_instalments boolean not null default false,
  min_first_payment numeric(12,2),
  reason            text,                      -- why the bursar added it
  added_by          uuid references auth.users(id),
  added_at          timestamptz not null default now()
);
create index if not exists invoice_lines_invoice on public.invoice_lines (invoice_id);

-- ---------------------------------------------------------------- payments
alter table public.payments add column if not exists invoice_id      uuid references public.invoices(id);
alter table public.payments add column if not exists method          text;
alter table public.payments add column if not exists bank_ref        text;   -- teller or POS slip number
alter table public.payments add column if not exists note            text;
alter table public.payments add column if not exists recorded_by     uuid references auth.users(id);
alter table public.payments add column if not exists verified_at     timestamptz;
alter table public.payments add column if not exists reversed_at     timestamptz;
alter table public.payments add column if not exists reversed_by     uuid references auth.users(id);
alter table public.payments add column if not exists reversal_reason text;
alter table public.payments add column if not exists receipt_no      text unique;
alter table public.payments add column if not exists receipt_code    text unique
  default 'R' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 11));

do $$ begin
  alter table public.payments add constraint payments_method_check
    check (method is null or method in ('paystack','bank','pos','cash'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.payments add constraint payments_status_check
    check (status in ('Success','Reversed','Pending','Failed'));
exception when duplicate_object then null; end $$;

-- The same bank teller or POS slip can't be entered twice.
create unique index if not exists payments_one_teller on public.payments (method, lower(bank_ref))
  where bank_ref is not null and status = 'Success';
create index if not exists payments_invoice on public.payments (invoice_id);
create index if not exists payments_student on public.payments (admission_no);

create sequence if not exists public.receipt_numbers;

-- ---------------------------------------------------------------- settings
insert into public.college_settings (key, value, label, help, sort_order)
select 'fee_rules',
       jsonb_build_object(
         'matric', case when coalesce((select value from public.college_settings where key = 'matric_requires_school_fees')::text::boolean, true) then 'full' else 'none' end,
         'exams', 'none',
         'course_registration', 'first_instalment'),
       'What a school fees balance blocks',
       'School to confirm. For each step: none (a balance blocks nothing), first_instalment (the first instalment must be paid) or full (the bill must be fully paid). Course registration takes effect once course registration is built.',
       20
on conflict (key) do nothing;
insert into public.college_settings (key, value, label, help, sort_order) values
  ('fee_min_instalment', '1000', 'Smallest later instalment (naira)',
   'After the first instalment, a student can pay any amount from this up to the balance.', 21),
  ('receipt_note', '"Keep this receipt. Anyone can check it with the code under the QR code."',
   'Line printed at the foot of every receipt', null, 22)
on conflict (key) do nothing;
-- Replaced by fee_rules.matric above.
delete from public.college_settings where key = 'matric_requires_school_fees';

drop policy if exists "bursar edits fee settings" on public.college_settings;
create policy "bursar edits fee settings" on public.college_settings for update
  using (has_role('bursar') and key in ('fee_rules','fee_min_instalment','receipt_note'))
  with check (has_role('bursar') and key in ('fee_rules','fee_min_instalment','receipt_note'));

-- ---------------------------------------------------------------- trusted changes
-- Before: only the service role or an admin could set the paid flags, so a
-- bursar's entry couldn't mark a fee paid. Now the college's own database
-- functions (which run as their owner, not as the signed-in person) can too.
-- A person editing their row from a page still can't.
create or replace function public.guard_student_fields()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user not in ('anon', 'authenticated')
     or coalesce(auth.role(), '') = 'service_role' or public.is_admin() then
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

-- ---------------------------------------------------------------- balances
create or replace function public.current_session_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.academic_sessions where is_current order by name desc limit 1;
$$;

create or replace view public.bill_balances with (security_invoker = on) as
select i.id, i.admission_no, i.session_id, s.name as session, i.kind,
       case i.kind when 'Application' then 'Application form' when 'Acceptance' then 'Acceptance fee' else 'School fees' end as label,
       coalesce(l.total, 0) as total,
       coalesce(p.paid, 0) as paid,
       coalesce(l.total, 0) - coalesce(p.paid, 0) as balance,
       greatest(least(coalesce(i.min_first_override, l.min_first, 0), coalesce(l.total, 0)), 0) as min_first,
       coalesce(i.min_first_override, l.min_first, 0) < coalesce(l.total, 0) as instalments,
       i.plan_note, i.created_at
from public.invoices i
join public.academic_sessions s on s.id = i.session_id
left join lateral (
  select sum(amount) as total,
         sum(case when amount < 0 or allow_instalments then coalesce(min_first_payment, amount) else amount end) as min_first
  from public.invoice_lines where invoice_id = i.id) l on true
left join lateral (
  select sum(amount) as paid from public.payments where invoice_id = i.id and status = 'Success') p on true;

-- Makes the bill for a student, kind and session if the school charges one,
-- and returns it. Returns nothing when no fee applies.
create or replace function public.ensure_bill(p_adm text, p_kind text, p_session uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare s record; sess uuid; inv uuid; is_new boolean; lvl int; cats text[];
begin
  select * into s from public.students where admission_no = p_adm;
  if s is null then return null; end if;
  -- With no session named: the form and acceptance fee belong to the entry
  -- session; school fees to the entry session until the student is
  -- matriculated, then to the current session.
  sess := coalesce(p_session,
                   case when p_kind in ('Application','Acceptance') or s.status <> 'matriculated' then s.entry_session_id end,
                   public.current_session_id());
  if sess is null then return null; end if;

  select id into inv from public.invoices where admission_no = p_adm and kind = p_kind and session_id = sess;
  if inv is not null then return inv; end if;

  is_new := coalesce(s.entry_session_id, public.current_session_id()) = sess;
  lvl := coalesce(s.current_level, 1);
  cats := case p_kind when 'Tuition' then array['Tuition','Other'] else array[p_kind] end;

  if not exists (
    select 1 from public.fee_items f
    where f.active and f.category = any (cats)
      and (f.programme_id is null or f.programme_id = s.programme_id)
      and (f.level is null or f.level = lvl)
      and (f.session_id is null or f.session_id = sess)
      and (f.applies_to = 'all' or (f.applies_to = 'new') = is_new)) then
    return null;
  end if;

  insert into public.invoices (admission_no, session_id, kind) values (p_adm, sess, p_kind)
  on conflict (admission_no, kind, session_id) do nothing returning id into inv;
  if inv is null then
    select id into inv from public.invoices where admission_no = p_adm and kind = p_kind and session_id = sess;
    return inv;
  end if;

  insert into public.invoice_lines (invoice_id, fee_item_id, description, amount, allow_instalments, min_first_payment)
  select inv, f.id, f.name, f.amount, f.allow_instalments, f.min_first_payment
  from public.fee_items f
  where f.active and f.category = any (cats)
    and (f.programme_id is null or f.programme_id = s.programme_id)
    and (f.level is null or f.level = lvl)
    and (f.session_id is null or f.session_id = sess)
    and (f.applies_to = 'all' or (f.applies_to = 'new') = is_new)
  order by f.category, f.amount desc;
  return inv;
end $$;

-- Works the two old paid flags out from the bills, so every page that still
-- reads them stays right. A fully paid acceptance bill moves an admitted
-- applicant to "accepted" (the admissions trigger does that).
create or replace function public.refresh_fee_flags(p_adm text)
returns void language plpgsql security definer set search_path = public as $$
declare acc boolean; tui boolean;
begin
  if p_adm is null then return; end if;
  select coalesce(bool_or(balance <= 0), false) into acc
    from public.bill_balances where admission_no = p_adm and kind = 'Acceptance';
  acc := acc or exists (select 1 from public.payments where admission_no = p_adm and fee_type = 'Acceptance'
                         and status = 'Success' and invoice_id is null);
  select b.balance <= 0 into tui from public.bill_balances b
    where b.admission_no = p_adm and b.kind = 'Tuition' order by b.session desc limit 1;
  if tui is null then
    tui := exists (select 1 from public.payments where admission_no = p_adm and fee_type = 'Tuition'
                    and status = 'Success' and invoice_id is null);
  end if;
  update public.students set has_paid_acceptance = acc, has_paid_tuition = tui
   where admission_no = p_adm
     and (has_paid_acceptance is distinct from acc or has_paid_tuition is distinct from tui);
end $$;

-- ---------------------------------------------------------------- payment triggers
-- Before a payment is saved: link it to its bill, mark how it came in, and
-- give it a receipt number.
create or replace function public.payment_prepare() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.method := coalesce(new.method, 'paystack');
    if new.invoice_id is null and new.admission_no is not null and new.fee_type in ('Application','Acceptance','Tuition') then
      new.invoice_id := public.ensure_bill(new.admission_no, new.fee_type, null);
    end if;
  end if;
  if new.invoice_id is not null and not exists (
      select 1 from public.invoices i where i.id = new.invoice_id and i.admission_no = new.admission_no and i.kind = new.fee_type) then
    raise exception 'This payment doesn''t match the bill.';
  end if;
  if new.status = 'Success' then
    new.verified_at := coalesce(new.verified_at, now());
    if new.receipt_no is null then
      new.receipt_no := 'RCT/' || to_char(coalesce(new.date, now()) at time zone 'Africa/Lagos', 'YYYY') || '/'
                        || lpad(nextval('public.receipt_numbers')::text, 5, '0');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists payment_prepare on public.payments;
create trigger payment_prepare before insert or update on public.payments
  for each row execute function public.payment_prepare();

-- After a payment is saved or reversed: refresh the student's paid flags.
create or replace function public.payment_marks_student() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'Success' and new.fee_type = 'Acceptance' then
    perform set_config('arrida.note', 'Acceptance fee paid (' || new.reference || ')', true);
  elsif new.status = 'Reversed' then
    perform set_config('arrida.note', 'Payment ' || new.reference || ' reversed', true);
  end if;
  perform public.refresh_fee_flags(new.admission_no);
  if tg_op = 'UPDATE' and old.admission_no is distinct from new.admission_no then
    perform public.refresh_fee_flags(old.admission_no);
  end if;
  return new;
end $$;
drop trigger if exists payment_marks_student on public.payments;
create trigger payment_marks_student after insert or update of status, amount, invoice_id, admission_no on public.payments
  for each row execute function public.payment_marks_student();

drop trigger if exists audit on public.payments;
create trigger audit after insert or update or delete on public.payments
  for each row execute function public.audit_row();
drop trigger if exists audit on public.invoices;
create trigger audit after insert or update or delete on public.invoices
  for each row execute function public.audit_row();
drop trigger if exists audit on public.invoice_lines;
create trigger audit after insert or update or delete on public.invoice_lines
  for each row execute function public.audit_row();

-- An admitted applicant gets the acceptance bill; one who accepts gets the
-- school fees bill for their first session.
create or replace function public.status_makes_bills() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- The admissions trigger can change the stage itself (for example when the
  -- acceptance fee is paid), so this runs on every change and checks the stage.
  if tg_op = 'UPDATE' and old.status is not distinct from new.status then return new; end if;
  if new.status = 'admitted' then
    perform public.ensure_bill(new.admission_no, 'Acceptance', null);
  elsif new.status in ('accepted','cleared','matriculated') then
    perform public.ensure_bill(new.admission_no, 'Tuition', null);
  end if;
  return new;
end $$;
drop trigger if exists status_makes_bills on public.students;
create trigger status_makes_bills after insert or update on public.students
  for each row when (new.status in ('admitted','accepted','cleared','matriculated'))
  execute function public.status_makes_bills();

-- ---------------------------------------------------------------- who may pay what
-- The school fees bill a student should be paying now: the current session,
-- or their first session if they haven't started yet.
create or replace function public.fees_bill_now(p_adm text)
returns uuid language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select * into s from public.students where admission_no = p_adm;
  if s is null or s.status not in ('accepted','cleared','matriculated') then return null; end if;
  return public.ensure_bill(p_adm, 'Tuition', null);
end $$;

create or replace function public.can_see_fees(p_adm text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(auth.role(), '') = 'service_role'
      or p_adm = public.my_admission_no() or public.has_role('bursar') or public.has_role('registrar');
$$;

-- What a student can pay now for a kind of fee: the bill, its balance, and
-- the smallest and largest amount this payment may be.
create or replace function public.fee_quote(p_adm text, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s record; inv uuid; b record; lo numeric; step numeric;
begin
  if not public.can_see_fees(p_adm) then raise exception 'You can only see your own fees.'; end if;
  select * into s from public.students where admission_no = p_adm;
  if s is null then return jsonb_build_object('allowed', false, 'reason', 'No student record.'); end if;

  if p_kind = 'Acceptance' then
    if s.status not in ('admitted','accepted','cleared','matriculated') then
      return jsonb_build_object('allowed', false, 'reason', 'You can pay the acceptance fee once you are offered admission.');
    end if;
    if s.status = 'admitted' and s.offer_expires_at is not null and s.offer_expires_at < now() then
      return jsonb_build_object('allowed', false, 'reason', 'The deadline to accept this offer has passed. Please contact the Registry.');
    end if;
    inv := public.ensure_bill(p_adm, 'Acceptance', null);
  elsif p_kind = 'Tuition' then
    if s.status not in ('accepted','cleared','matriculated') then
      return jsonb_build_object('allowed', false, 'reason', 'School fees are paid after the acceptance fee.');
    end if;
    inv := public.fees_bill_now(p_adm);
  elsif p_kind = 'Application' then
    inv := (select id from public.invoices where admission_no = p_adm and kind = 'Application' order by created_at desc limit 1);
  else
    raise exception 'Unknown kind of fee.';
  end if;

  if inv is null then return jsonb_build_object('allowed', false, 'reason', 'The college hasn''t set this fee yet.'); end if;
  select * into b from public.bill_balances where id = inv;
  if b.balance <= 0 then
    return jsonb_build_object('allowed', false, 'reason', 'This bill is fully paid.', 'invoice_id', b.id, 'kind', b.kind,
      'label', b.label, 'session', b.session, 'total', b.total, 'paid', b.paid, 'balance', b.balance);
  end if;
  step := coalesce((public.setting('fee_min_instalment'))::text::numeric, 1000);
  lo := case when not b.instalments then b.balance
             when b.paid < b.min_first then b.min_first - b.paid
             else least(step, b.balance) end;
  return jsonb_build_object('allowed', true, 'invoice_id', b.id, 'kind', b.kind, 'label', b.label, 'session', b.session,
    'total', b.total, 'paid', b.paid, 'balance', b.balance, 'min_first', b.min_first, 'instalments', b.instalments,
    'first_paid', b.paid >= b.min_first, 'min_payment', lo, 'max_payment', b.balance);
end $$;

-- Whether a balance stops a student from a step, by the school's rules.
-- p_action: matric, exams or course_registration.
create or replace function public.fees_allow(p_adm text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rule text; inv uuid; b record;
begin
  if not public.can_see_fees(p_adm) then raise exception 'You can only see your own fees.'; end if;
  rule := coalesce(public.setting('fee_rules') ->> p_action, 'none');
  if rule = 'none' then return jsonb_build_object('allowed', true, 'rule', rule); end if;
  inv := public.fees_bill_now(p_adm);
  if inv is null then return jsonb_build_object('allowed', true, 'rule', rule); end if;
  select * into b from public.bill_balances where id = inv;
  if rule = 'full' and b.balance > 0 then
    return jsonb_build_object('allowed', false, 'rule', rule, 'balance', b.balance,
      'reason', 'School fees for ' || b.session || ' must be fully paid first. The balance is N' || to_char(b.balance, 'FM999,999,999') || '.');
  elsif rule = 'first_instalment' and b.paid < b.min_first then
    return jsonb_build_object('allowed', false, 'rule', rule, 'balance', b.balance,
      'reason', 'The first instalment of school fees for ' || b.session || ' (N' || to_char(b.min_first, 'FM999,999,999') || ') must be paid first.');
  end if;
  return jsonb_build_object('allowed', true, 'rule', rule, 'balance', b.balance);
end $$;

-- The signed-in student's bills, payments and what their balance blocks.
create or replace function public.my_fees()
returns jsonb language plpgsql security definer set search_path = public as $$
declare adm text := public.my_admission_no(); s record;
begin
  if adm is null then raise exception 'No student record for this account.'; end if;
  select * into s from public.students where admission_no = adm;
  if s.status in ('admitted','accepted','cleared','matriculated') then perform public.ensure_bill(adm, 'Acceptance', null); end if;
  perform public.fees_bill_now(adm);
  return jsonb_build_object(
    'bills', coalesce((select jsonb_agg(to_jsonb(b) || jsonb_build_object('lines',
        (select jsonb_agg(jsonb_build_object('description', l.description, 'amount', l.amount) order by l.id)
           from public.invoice_lines l where l.invoice_id = b.id)) order by b.session desc, b.kind)
      from public.bill_balances b where b.admission_no = adm), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('reference', p.reference, 'fee_type', p.fee_type, 'amount', p.amount,
        'date', p.date, 'status', p.status, 'method', p.method, 'receipt_no', p.receipt_no, 'receipt_code', p.receipt_code) order by p.date desc)
      from public.payments p where p.admission_no = adm), '[]'::jsonb),
    'acceptance', public.fee_quote(adm, 'Acceptance'),
    'tuition', public.fee_quote(adm, 'Tuition'),
    'blocks', jsonb_build_object('matric', public.fees_allow(adm, 'matric'), 'exams', public.fees_allow(adm, 'exams'),
                                 'course_registration', public.fees_allow(adm, 'course_registration')));
end $$;

-- ---------------------------------------------------------------- the bursar
create or replace function public.record_payment(p_adm text, p_kind text, p_amount numeric, p_method text,
  p_bank_ref text default null, p_paid_on date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare q jsonb; ref text; rcpt text;
begin
  if not public.has_role('bursar') then raise exception 'Only the bursar can record payments.'; end if;
  if p_method not in ('bank','pos','cash') then raise exception 'Choose bank, POS or cash.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount paid.'; end if;
  if p_method in ('bank','pos') and coalesce(trim(p_bank_ref), '') = '' then
    raise exception 'Enter the teller or POS slip number.';
  end if;
  if p_paid_on is not null and p_paid_on > (now() at time zone 'Africa/Lagos')::date then
    raise exception 'The payment date can''t be in the future.';
  end if;
  if p_bank_ref is not null and exists (select 1 from public.payments where method = p_method and lower(bank_ref) = lower(trim(p_bank_ref)) and status = 'Success') then
    raise exception 'That teller or slip number has already been entered.';
  end if;
  q := public.fee_quote(p_adm, p_kind);
  if q ->> 'invoice_id' is null or (not (q ->> 'allowed')::boolean and (q ->> 'balance') is null) then
    raise exception '%', coalesce(q ->> 'reason', 'There is no bill for this fee.');
  end if;
  if p_amount > (q ->> 'balance')::numeric then
    raise exception 'That is more than the balance of N%.', to_char((q ->> 'balance')::numeric, 'FM999,999,999');
  end if;
  ref := 'BUR-' || to_char(now() at time zone 'Africa/Lagos', 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.payments (reference, admission_no, amount, fee_type, status, method, bank_ref, note, recorded_by, verified_at, date, invoice_id)
  values (ref, p_adm, p_amount, p_kind, 'Success', p_method, nullif(trim(p_bank_ref), ''), nullif(trim(p_note), ''), auth.uid(), now(),
          coalesce(p_paid_on::timestamptz + interval '12 hours', now()), (q ->> 'invoice_id')::uuid)
  returning receipt_no into rcpt;
  return jsonb_build_object('reference', ref, 'receipt_no', rcpt);
end $$;

-- A wrong entry or a refund is reversed, never deleted.
create or replace function public.reverse_payment(p_ref text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('bursar') then raise exception 'Only the bursar can reverse payments.'; end if;
  if length(coalesce(trim(p_reason), '')) < 5 then raise exception 'Write the reason for the reversal.'; end if;
  update public.payments set status = 'Reversed', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = trim(p_reason)
   where reference = p_ref and status = 'Success';
  if not found then raise exception 'No successful payment with that reference.'; end if;
end $$;

-- A discount, waiver or extra charge on one bill. A negative amount lowers it.
create or replace function public.adjust_bill(p_invoice uuid, p_description text, p_amount numeric, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare adm text; tot numeric;
begin
  if not public.has_role('bursar') then raise exception 'Only the bursar can change a bill.'; end if;
  if coalesce(p_amount, 0) = 0 then raise exception 'Enter the amount.'; end if;
  if length(coalesce(trim(p_description), '')) < 3 or length(coalesce(trim(p_reason), '')) < 5 then
    raise exception 'Write what the change is and why.';
  end if;
  select admission_no into adm from public.invoices where id = p_invoice;
  if adm is null then raise exception 'Bill not found.'; end if;
  select total into tot from public.bill_balances where id = p_invoice;
  if tot + p_amount < 0 then raise exception 'A bill can''t go below zero.'; end if;
  insert into public.invoice_lines (invoice_id, description, amount, allow_instalments, reason, added_by)
  values (p_invoice, trim(p_description), p_amount, true, trim(p_reason), auth.uid());
  perform public.refresh_fee_flags(adm);
end $$;

-- An instalment plan for one student: a smaller first payment than the
-- fee's own rule. Clear it with p_min_first null.
create or replace function public.set_instalment_plan(p_invoice uuid, p_min_first numeric, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare tot numeric;
begin
  if not public.has_role('bursar') then raise exception 'Only the bursar can set an instalment plan.'; end if;
  select total into tot from public.bill_balances where id = p_invoice;
  if tot is null then raise exception 'Bill not found.'; end if;
  if p_min_first is not null and (p_min_first <= 0 or p_min_first > tot) then
    raise exception 'The first payment must be between N1 and the bill total.';
  end if;
  if p_min_first is not null and length(coalesce(trim(p_note), '')) < 5 then raise exception 'Write why the plan was given.'; end if;
  update public.invoices set min_first_override = p_min_first, plan_note = nullif(trim(p_note), ''), plan_by = auth.uid(), plan_at = now()
   where id = p_invoice;
end $$;

-- Gives every student in a stage that pays school fees their bill for a
-- session, so the bursar can see who owes before anyone signs in.
create or replace function public.bill_session(p_session uuid)
returns int language plpgsql security definer set search_path = public as $$
declare before_n int; after_n int; r record;
begin
  if not public.has_role('bursar') then raise exception 'Only the bursar can make bills.'; end if;
  select count(*) into before_n from public.invoices where session_id = p_session;
  for r in select admission_no, status from public.students where status in ('admitted','accepted','cleared','matriculated') loop
    if r.status = 'admitted' then perform public.ensure_bill(r.admission_no, 'Acceptance', null);
    else perform public.ensure_bill(r.admission_no, 'Tuition', p_session); end if;
  end loop;
  select count(*) into after_n from public.invoices where session_id = p_session;
  return after_n - before_n;
end $$;

-- Every bill with its student, for the bursar's lists and exports.
create or replace function public.fee_overview(p_session uuid default null, p_programme uuid default null, p_owing boolean default false)
returns table (invoice_id uuid, admission_no text, full_name text, matric_no text, programme text, level int, status text,
               kind text, label text, session text, total numeric, paid numeric, balance numeric, min_first numeric,
               first_paid boolean, plan_note text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_role('bursar') then raise exception 'Only the bursar can see every bill.'; end if;
  return query
    select b.id, b.admission_no, trim(coalesce(s.first_name,'') || ' ' || coalesce(s.last_name,'')), s.matric_no, p.name,
           coalesce(s.current_level, 1), s.status, b.kind, b.label, b.session, b.total, b.paid, b.balance, b.min_first,
           b.paid >= b.min_first, b.plan_note
    from public.bill_balances b
    join public.students s on s.admission_no = b.admission_no
    left join public.programmes p on p.id = s.programme_id
    where (p_session is null or b.session_id = p_session)
      and (p_programme is null or s.programme_id = p_programme)
      and (not p_owing or b.balance > 0)
    order by b.balance desc, s.last_name;
end $$;

-- Payments in a date range, with who paid and who recorded them.
create or replace function public.payment_register(p_from date default null, p_to date default null, p_method text default null)
returns table (reference text, receipt_no text, receipt_code text, date timestamptz, admission_no text, full_name text, fee_type text,
               amount numeric, method text, bank_ref text, status text, recorded_by text, note text, reversal_reason text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_role('bursar') then raise exception 'Only the bursar can see the payment register.'; end if;
  return query
    select p.reference, p.receipt_no, p.receipt_code, p.date, p.admission_no,
           trim(coalesce(s.first_name,'') || ' ' || coalesce(s.last_name,'')), p.fee_type, p.amount, p.method, p.bank_ref, p.status,
           case when p.recorded_by is null then 'Paystack' else coalesce(st.full_name, st.email, 'Staff member') end, p.note, p.reversal_reason
    from public.payments p
    left join public.students s on s.admission_no = p.admission_no
    left join public.staff st on st.user_id = p.recorded_by
    where (p_from is null or (p.date at time zone 'Africa/Lagos')::date >= p_from)
      and (p_to is null or (p.date at time zone 'Africa/Lagos')::date <= p_to)
      and (p_method is null or p.method = p_method)
    order by p.date desc;
end $$;

-- ---------------------------------------------------------------- receipts
create or replace function public.receipt_details(p_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p record; s record; b record;
begin
  select * into p from public.payments where reference = p_ref;
  if p is null or not public.can_see_fees(p.admission_no) then raise exception 'Receipt not found.'; end if;
  select st.*, pr.name as programme into s from public.students st left join public.programmes pr on pr.id = st.programme_id
   where st.admission_no = p.admission_no;
  select * into b from public.bill_balances where id = p.invoice_id;
  return jsonb_build_object('reference', p.reference, 'receipt_no', p.receipt_no, 'receipt_code', p.receipt_code,
    'date', p.date, 'amount', p.amount, 'fee_type', p.fee_type, 'label', coalesce(b.label, p.fee_type), 'session', b.session,
    'method', p.method, 'bank_ref', p.bank_ref, 'status', p.status, 'reversal_reason', p.reversal_reason,
    'name', trim(coalesce(s.first_name,'') || ' ' || coalesce(s.last_name,'')), 'admission_no', p.admission_no,
    'matric_no', s.matric_no, 'programme', coalesce(s.programme, s.course_applied),
    'bill_total', b.total, 'balance_now', b.balance, 'note', public.setting('receipt_note') #>> '{}');
end $$;

-- Public check of a receipt by the code printed under its QR code.
create or replace function public.verify_receipt(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('found', true, 'receipt_no', p.receipt_no,
             'name', trim(coalesce(s.first_name,'') || ' ' || coalesce(s.last_name,'')),
             'fee', case p.fee_type when 'Application' then 'Application form' when 'Acceptance' then 'Acceptance fee' when 'Tuition' then 'School fees' else p.fee_type end,
             'session', a.name, 'amount', p.amount, 'date', p.date,
             'status', case p.status when 'Success' then 'valid' when 'Reversed' then 'reversed' else lower(p.status) end)
    from public.payments p
    left join public.students s on s.admission_no = p.admission_no
    left join public.invoices i on i.id = p.invoice_id
    left join public.academic_sessions a on a.id = i.session_id
    where p.receipt_code = upper(trim(p_code)) and p.receipt_no is not null), jsonb_build_object('found', false));
$$;

-- The application fee the form charges, from the fee items.
create or replace function public.application_fee()
returns numeric language sql stable security definer set search_path = public as $$
  select amount from public.fee_items where category = 'Application' and active and programme_id is null
  order by updated_at desc limit 1;
$$;

-- ---------------------------------------------------------------- balance rules in use
-- Matric numbers: the school's rule replaces the old yes/no setting.
create or replace function public.issue_matric(p_adm text)
returns text language plpgsql security definer set search_path = public as $$
declare s record; p record; yr int; seq int; fmt text; out_no text; ok jsonb;
begin
  if not public.has_role('registrar') then raise exception 'Only the registrar can issue matric numbers.'; end if;
  select * into s from public.students where admission_no = p_adm for update;
  if s is null then raise exception 'Student not found.'; end if;
  if s.matric_no is not null then return s.matric_no; end if;
  if s.status <> 'cleared' then raise exception 'The student needs clearance first.'; end if;
  ok := public.fees_allow(p_adm, 'matric');
  if not (ok ->> 'allowed')::boolean then raise exception '%', ok ->> 'reason'; end if;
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

-- Portal exams: a student whose balance the school's rule blocks can't open
-- the questions. With the rule at "none" (the default) nothing changes.
create or replace function public.get_exam_questions(p_exam uuid)
returns table (id bigint, question text, option_a text, option_b text, option_c text, option_d text)
language plpgsql volatile security definer set search_path = public as $$
declare ok jsonb;
begin
  if not public.is_admin() then
    if not exists (
        select 1 from public.exams e join public.students s on s.course_applied = e.course
        where e.id = p_exam and e.status = 'Open' and s.user_id = auth.uid()) then
      raise exception 'This exam is not open for you.';
    end if;
    ok := public.fees_allow(public.my_admission_no(), 'exams');
    if not (ok ->> 'allowed')::boolean then raise exception '%', ok ->> 'reason'; end if;
  end if;
  return query
    select q.id, q.question, q.option_a, q.option_b, q.option_c, q.option_d
    from public.questions q where q.exam_id = p_exam order by q.id;
end $$;

-- ---------------------------------------------------------------- access
alter table public.invoices      enable row level security;
alter table public.invoice_lines enable row level security;

drop policy if exists "own or bursar reads bills" on public.invoices;
create policy "own or bursar reads bills" on public.invoices for select to authenticated
  using (admission_no = public.my_admission_no() or public.has_role('bursar') or public.has_role('registrar'));
drop policy if exists "own or bursar reads bill lines" on public.invoice_lines;
create policy "own or bursar reads bill lines" on public.invoice_lines for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id
                 and (i.admission_no = public.my_admission_no() or public.has_role('bursar') or public.has_role('registrar'))));
drop policy if exists "bursar reads payments" on public.payments;
create policy "bursar reads payments" on public.payments for select to authenticated using (public.has_role('bursar'));
drop policy if exists "bursar reads students" on public.students;
create policy "bursar reads students" on public.students for select to authenticated using (public.has_role('bursar'));

-- Bills and payments change only through the functions above.
revoke all on public.invoices, public.invoice_lines from anon, authenticated;
grant select on public.invoices, public.invoice_lines, public.bill_balances to authenticated;
grant all on public.invoices, public.invoice_lines to service_role;
grant select on public.bill_balances to service_role;
grant usage on sequence public.receipt_numbers to service_role;
revoke all on public.bill_balances from anon;
revoke all on sequence public.receipt_numbers from anon, authenticated;

revoke execute on function public.ensure_bill(text, text, uuid), public.refresh_fee_flags(text), public.fees_bill_now(text),
  public.payment_prepare(), public.payment_marks_student(), public.status_makes_bills()
  from public, anon, authenticated;
revoke execute on function public.fee_quote(text, text), public.fees_allow(text, text), public.my_fees(), public.can_see_fees(text),
  public.record_payment(text, text, numeric, text, text, date, text), public.reverse_payment(text, text),
  public.adjust_bill(uuid, text, numeric, text), public.set_instalment_plan(uuid, numeric, text), public.bill_session(uuid),
  public.fee_overview(uuid, uuid, boolean), public.payment_register(date, date, text), public.receipt_details(text),
  public.get_exam_questions(uuid), public.issue_matric(text)
  from public, anon;
grant execute on function public.fee_quote(text, text), public.fees_allow(text, text), public.my_fees(), public.can_see_fees(text),
  public.record_payment(text, text, numeric, text, text, date, text), public.reverse_payment(text, text),
  public.adjust_bill(uuid, text, numeric, text), public.set_instalment_plan(uuid, numeric, text), public.bill_session(uuid),
  public.fee_overview(uuid, uuid, boolean), public.payment_register(date, date, text), public.receipt_details(text),
  public.get_exam_questions(uuid), public.issue_matric(text)
  to authenticated, service_role;
grant execute on function public.ensure_bill(text, text, uuid), public.refresh_fee_flags(text) to service_role;
grant execute on function public.verify_receipt(text), public.application_fee(), public.current_session_id() to anon, authenticated, service_role;

-- ---------------------------------------------------------------- today's payments
-- Link every payment to a bill, mark them Paystack payments, give each a
-- receipt number in date order, then work the paid flags out again.
update public.payments set method = 'paystack' where method is null;
do $$
declare r record;
begin
  for r in select reference, admission_no, fee_type from public.payments
           where invoice_id is null and admission_no is not null and fee_type in ('Application','Acceptance','Tuition')
           order by date loop
    update public.payments set invoice_id = public.ensure_bill(r.admission_no, r.fee_type, null) where reference = r.reference;
  end loop;
  for r in select reference from public.payments where status = 'Success' and receipt_no is null order by date loop
    update public.payments set receipt_no = null where reference = r.reference;  -- the trigger numbers it
  end loop;
  for r in select distinct admission_no from public.payments where admission_no is not null loop
    perform public.refresh_fee_flags(r.admission_no);
  end loop;
end $$;

commit;
