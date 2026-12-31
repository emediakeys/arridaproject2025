// Shared helpers for the ARRIDA payment functions.
import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Fees in naira. The server decides the amount, never the browser.
export const FEES: Record<string, number> = {
  Application: 7500,
  Acceptance: 10000,
  Tuition: 50000,
};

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

// Ask Paystack about a reference and check it paid the right fee in naira,
// from the same email address.
export async function verifyPaystack(reference: string, feeType: string, email: string) {
  const fee = FEES[feeType];
  if (!fee) throw new Error("Unknown fee type.");
  if (!/^[A-Za-z0-9_.=-]{6,100}$/.test(reference)) throw new Error("Invalid payment reference.");

  const res = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    { headers: { Authorization: `Bearer ${Deno.env.get("PAYSTACK_SECRET_KEY")}` } },
  );
  const body = await res.json().catch(() => null);
  const tx = body?.data;
  if (!res.ok || !tx) throw new Error("Could not confirm this payment with Paystack.");
  if (tx.status !== "success") throw new Error("Paystack says this payment did not go through.");
  if (tx.currency !== "NGN") throw new Error("Payment was not made in naira.");
  if (Number(tx.amount) < fee * 100) throw new Error("The amount paid is less than the fee.");
  const paidBy = String(tx.customer?.email ?? "").toLowerCase();
  if (paidBy && paidBy !== email.toLowerCase()) {
    throw new Error("This payment was made with a different email address.");
  }
  return { amountNaira: Number(tx.amount) / 100, fee };
}
