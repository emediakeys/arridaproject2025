// Records an acceptance or tuition payment from the student portal.
//
// Before: trusted the admission number and amount sent by the browser, did not
// check the amount, and accepted the same reference twice.
// Now: works out the student from their sign-in, checks the payment and email
// with Paystack, and refuses a reference already used. The payment goes
// against the student's bill in the database, which works out the balance,
// the receipt number and the student's paid flags, so part payments
// (instalments) count correctly.
import { adminClient, callerFrom, cors, json, metadataOf, verifyPaystack } from "../_shared/paystack.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const user = await callerFrom(req);
    if (!user) return json({ error: "Please sign in again." }, 401);

    const { reference, feeType } = await req.json();
    if (feeType !== "Acceptance" && feeType !== "Tuition") {
      return json({ error: "This payment type is paid from the application form." }, 400);
    }

    const db = adminClient();
    const { data: student } = await db.from("students")
      .select("admission_no, email").eq("user_id", user.id).maybeSingle();
    if (!student) return json({ error: "No student record for this account." }, 404);

    const { data: used } = await db.from("payments")
      .select("reference, admission_no").eq("reference", reference).maybeSingle();
    if (used) {
      if (used.admission_no === student.admission_no) return json({ status: "already_recorded" });
      return json({ error: "This payment reference has already been used." }, 409);
    }

    const { amountNaira, tx } = await verifyPaystack(reference, feeType, student.email ?? user.email ?? "");
    const meta = metadataOf(tx);
    if (meta.admission_no && meta.admission_no !== student.admission_no) {
      return json({ error: "This payment was made for a different student." }, 409);
    }
    if (meta.fee_type && meta.fee_type !== feeType) {
      return json({ error: "This payment was made for a different fee." }, 409);
    }

    const { error } = await db.from("payments").insert({
      reference,
      admission_no: student.admission_no,
      amount: amountNaira,
      fee_type: feeType,
      status: "Success",
      method: "paystack",
    });
    if (error) {
      if (error.code === "23505") return json({ status: "already_recorded" });
      throw error;
    }
    const { data: saved } = await db.from("payments")
      .select("receipt_no").eq("reference", reference).maybeSingle();

    return json({ status: "success", receipt_no: saved?.receipt_no ?? null });
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
});
