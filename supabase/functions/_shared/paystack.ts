// Shared helpers for the ARRIDA payment functions.
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Fallback fees in naira, used only if the database can't be asked. The
// real amounts are the fee items the bursar sets in the database, and the
// server decides what is owed, never the browser.
export const FEES: Record<string, number> = {
  Application: 7500,
  Acceptance: 10000,
  Tuition: 50000,
};

// The application form fee as the bursar has set it.
export async function applicationFee(): Promise<number> {
  try {
    const { data, error } = await adminClient().rpc("application_fee");
    const n = Number(data);
    if (!error && n > 0) return n;
  } catch (_) { /* fall back below */ }
  return FEES.Application;
}

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

export function adminClient(): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } },
  );
}

// Who is calling? Reads the user from the Authorization header.
export async function callerFrom(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await adminClient().auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

// An error that carries a short code the browser can act on.
export class PayError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

async function paystack(path: string) {
  const res = await fetch(`https://api.paystack.co${path}`, {
    headers: { Authorization: `Bearer ${Deno.env.get("PAYSTACK_SECRET_KEY")}` },
  });
  const body = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body };
}

// Paystack can send metadata back as an object or as a JSON string.
export function metadataOf(tx: { metadata?: unknown }): Record<string, unknown> {
  const m = tx?.metadata;
  if (m && typeof m === "object") return m as Record<string, unknown>;
  if (typeof m === "string") { try { return JSON.parse(m) ?? {}; } catch { return {}; } }
  return {};
}

// Ask Paystack about a reference and check it paid at least the smallest
// amount allowed, in naira, from the same email address. The application
// form is paid in full; acceptance and school fees can be paid in parts, so
// their bill in the database decides what the payment covers.
export async function verifyPaystack(reference: string, feeType: string, email: string, minNaira?: number) {
  if (!(feeType in FEES)) throw new Error("Unknown fee type.");
  const fee = minNaira ?? (feeType === "Application" ? await applicationFee() : 1);
  if (!/^[A-Za-z0-9_.=-]{6,100}$/.test(reference)) throw new PayError("bad_reference", "Invalid payment reference.");

  const { ok, status, body } = await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
  const tx = body?.data;
  if ((status === 400 || status === 404) && !tx) {
    throw new PayError("not_paid", "Paystack has no completed payment with this reference.");
  }
  if (!ok || !tx) throw new PayError("paystack_unreachable", "Could not confirm this payment with Paystack.");
  if (tx.status !== "success") throw new PayError("not_paid", "Paystack says this payment did not go through.");
  if (tx.currency !== "NGN") throw new Error("Payment was not made in naira.");
  if (!(Number(tx.amount) > 0) || Number(tx.amount) < fee * 100) throw new Error("The amount paid is less than the fee.");
  const paidBy = String(tx.customer?.email ?? "").toLowerCase();
  if (paidBy && paidBy !== email.toLowerCase()) {
    throw new Error("This payment was made with a different email address.");
  }
  return { amountNaira: Number(tx.amount) / 100, fee, tx };
}

// Successful payments of a fee made from this email address, newest first.
export async function paidByEmail(email: string, feeType: string, prefix: string) {
  const fee = feeType === "Application" ? await applicationFee() : 1;
  const c = await paystack(`/customer/${encodeURIComponent(email)}`);
  const customerId = c.body?.data?.id;
  if (!c.ok || !customerId) return [];
  const t = await paystack(`/transaction?customer=${customerId}&status=success&perPage=50`);
  if (!t.ok || !Array.isArray(t.body?.data)) throw new PayError("paystack_unreachable", "Could not reach Paystack. Please try again.");
  return (t.body.data as Array<Record<string, any>>)
    .filter((tx) => String(tx.reference ?? "").startsWith(prefix))
    .filter((tx) => tx.currency === "NGN" && Number(tx.amount) >= fee * 100)
    .filter((tx) => String(tx.customer?.email ?? "").toLowerCase() === email.toLowerCase());
}
