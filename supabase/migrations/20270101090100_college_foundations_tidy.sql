-- Small hardening of phase 1: trigger functions get a fixed search path and
-- can't be called directly; the public key can't read staff, roles or logs.
alter function public.stamp_fee_item() set search_path = public;
alter function public.touch_programme() set search_path = public;
revoke execute on function public.audit_row(), public.log_fee_change(), public.stamp_fee_item(), public.touch_programme() from public, anon, authenticated;
revoke all on public.staff, public.staff_roles, public.lecturer_courses, public.audit_log, public.fee_item_changes from anon;
