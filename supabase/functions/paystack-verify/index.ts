// Records an acceptance or tuition payment from the student portal.
//
// Before: trusted the admission number and amount sent by the browser, did not
// check the amount, and accepted the same reference twice.
// Now: works out the student from their sign-in, checks the amount and email
// with Paystack, refuses a reference already used, and updates the student's
// paid flags.
import { adminClient, callerFrom, cors, json, verifyPaystack } from "../_shared/paystack.ts";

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

    const { amountNaira } = await verifyPaystack(reference, feeType, student.email ?? user.email ?? "");

    const { error } = await db.from("payments").insert({
      reference,
      admission_no: student.admission_no,
      amount: amountNaira,
      fee_type: feeType,
      status: "Success",
    });
    if (error) throw error;

    const flag = feeType === "Acceptance" ? { has_paid_acceptance: true } : { has_paid_tuition: true };
    await db.from("students").update(flag).eq("admission_no", student.admission_no);

    return json({ status: "success" });
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
});
