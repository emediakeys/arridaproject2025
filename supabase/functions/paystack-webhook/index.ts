// The payment notice from Paystack.
//
// Paystack calls this address whenever a payment succeeds, even if the payer's
// page was closed or lost its connection. It checks that the notice really
// came from Paystack (the signature made with the secret key), asks Paystack
// again about the payment, and records it once. A payment already recorded
// by the page is left as it is.
//
// Paste this function's address into the Paystack dashboard:
// Settings > API Keys & Webhooks > Webhook URL.
import { adminClient, FEES, json, metadataOf, verifyPaystack } from "../_shared/paystack.ts";
import { saveApplication } from "../_shared/application.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

async function sign(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Which fee a payment is for: the name sent with it, or else its exact amount.
function feeTypeOf(meta: Record<string, unknown>, reference: string, kobo: number) {
  if (reference.startsWith("APP-")) return "Application";
  const named = typeof meta.fee_type === "string" ? meta.fee_type : "";
  if (named === "Acceptance" || named === "Tuition") return named;
  const match = Object.entries(FEES).filter(([k, v]) => k !== "Application" && v * 100 === kobo);
  return match.length === 1 ? match[0][0] : null;
}

async function handle(data: Record<string, any>) {
  // Give the payer's own page a moment to save first; the page and this
  // notice then never race each other.
  await new Promise((r) => setTimeout(r, 15000));

  const reference = String(data.reference ?? "");
  const email = String(data.customer?.email ?? "").toLowerCase();
  const db = adminClient();

  const { data: used } = await db.from("payments").select("reference").eq("reference", reference).maybeSingle();
  if (used) return console.log("already recorded", reference);

  const meta = metadataOf(data);
  const feeType = feeTypeOf(meta, reference, Number(data.amount));
  if (!feeType) return console.log("fee type unknown, left for the bursar", reference);

  const { amountNaira } = await verifyPaystack(reference, feeType, email);

  if (feeType === "Application") {
    const userId = typeof meta.user_id === "string" ? meta.user_id : "";
    if (!userId || !meta.fields || !meta.documents) {
      return console.log("application payment without form details, applicant can continue on the form", reference);
    }
    const { data: u } = await db.auth.admin.getUserById(userId);
    if (!u?.user || (u.user.email ?? "").toLowerCase() !== email) {
      return console.log("payer does not match the applicant account", reference);
    }
    const r = await saveApplication(db, userId, email, reference, amountNaira,
      meta.fields as Record<string, unknown>, meta.documents as Record<string, unknown>);
    return console.log("application", r.status, r.detail ?? "", reference);
  }

  const { data: student } = await db.from("students").select("admission_no").eq("email", email).maybeSingle();
  if (!student) return console.log("no student with the payer's email", reference);
  const { error } = await db.from("payments").insert({
    reference, admission_no: student.admission_no, amount: amountNaira, fee_type: feeType, status: "Success",
  });
  if (error && error.code !== "23505") throw error;
  const flag = feeType === "Acceptance" ? { has_paid_acceptance: true } : { has_paid_tuition: true };
  await db.from("students").update(flag).eq("admission_no", student.admission_no);
  console.log(feeType, "recorded", reference);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const secret = Deno.env.get("PAYSTACK_SECRET_KEY");
  if (!secret) return json({ error: "Not set up" }, 500);

  const raw = await req.text();
  const given = req.headers.get("x-paystack-signature") ?? "";
  if (!sameText(given, await sign(secret, raw))) return json({ error: "Bad signature" }, 401);

  let event: Record<string, any>;
  try { event = JSON.parse(raw); } catch { return json({ error: "Bad body" }, 400); }
  if (event.event !== "charge.success" || !event.data) return json({ status: "ignored" });

  // Answer Paystack at once, and record the payment in the background.
  EdgeRuntime.waitUntil(handle(event.data).catch((e) => console.error("payment notice failed", e?.message ?? e)));
  return json({ status: "received" });
});
