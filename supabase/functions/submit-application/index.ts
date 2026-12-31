// Saves a new admission application after checking the ₦7,500 payment.
//
// Before: the browser saved the applicant as PAID before any check, and the
// check never compared the amount.
// Now: the browser signs the applicant up and uploads their documents under
// applications/<their id>/. This function then confirms the payment with
// Paystack, makes sure the reference was not used before, and only then saves
// the student (as PAID), their profile and the payment.
//
// With { recover: true } and no form, it looks up the signed-in applicant's
// paid form fee on Paystack and finishes the application from the details
// that were sent along with that payment. This covers a page that was closed
// or lost its connection after paying.
import { adminClient, callerFrom, cors, json, metadataOf, paidByEmail, PayError, verifyPaystack } from "../_shared/paystack.ts";

const PROGRAMMES = [
  "Community Health Extension Workers",
  "Public Health",
  "Pharmacy Technician",
  "Medical Laboratory Technician",
];

const clean = (v: unknown, max = 200) =>
  typeof v === "string" ? v.trim().slice(0, max) : null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const user = await callerFrom(req);
    if (!user) return json({ error: "Please start the form again." }, 401);

    const body = await req.json().catch(() => ({}));
    const db = adminClient();
    const email = (user.email ?? "").toLowerCase();

    const { data: existing } = await db.from("students")
      .select("admission_no, first_name, last_name, course_applied, email, created_at, payment_ref")
      .eq("user_id", user.id).maybeSingle();
    if (existing) {
      return json({ status: "already_submitted", admission_no: existing.admission_no, student: existing, reference: existing.payment_ref });
    }

    let reference = "";
    let f: Record<string, unknown> = {};
    let docs: Record<string, unknown> = {};
    let amountNaira = 0;

    if (body.recover === true) {
      const paid = await paidByEmail(email, "Application", "APP-");
      let found = null;
      for (const tx of paid) {
        const { data: used } = await db.from("payments").select("reference").eq("reference", tx.reference).maybeSingle();
        const meta = metadataOf(tx);
        if (!used && meta.user_id === user.id && meta.fields && meta.documents) { found = { tx, meta }; break; }
      }
      if (!found) {
        return json({
          error: "We could not find an unused form fee payment for this email. If you paid, call the college with your payment reference.",
          code: "no_payment_found",
        }, 404);
      }
      reference = String(found.tx.reference);
      f = found.meta.fields as Record<string, unknown>;
      docs = found.meta.documents as Record<string, unknown>;
      amountNaira = Number(found.tx.amount) / 100;
    } else {
      reference = clean(body.reference, 100) ?? "";
      f = body.fields ?? {};
      docs = body.documents ?? {};
    }

    const course = clean(f.course);
    if (!course || !PROGRAMMES.includes(course)) return json({ error: "Choose a programme." }, 400);
    if (!clean(f.firstName) || !clean(f.lastName)) return json({ error: "Enter your full name." }, 400);

    // Documents must be the applicant's own uploads.
    const prefix = `applications/${user.id}/`;
    for (const key of ["passport", "birthCert", "olevel"]) {
      const p = docs[key];
      if (p && (typeof p !== "string" || !p.startsWith(prefix) || p.includes(".."))) {
        return json({ error: "A document upload is not valid. Please upload it again." }, 400);
      }
    }
    if (!docs.passport || !docs.olevel) {
      return json({ error: "Your passport photo and O'Level result are required." }, 400);
    }

    const { data: used } = await db.from("payments").select("reference").eq("reference", reference).maybeSingle();
    if (used) return json({ error: "This payment reference has already been used." }, 409);

    if (!body.recover) {
      ({ amountNaira } = await verifyPaystack(reference, "Application", email));
    }

    const { data: student, error: sErr } = await db.from("students").insert({
      user_id: user.id,
      first_name: clean(f.firstName, 80),
      last_name: clean(f.lastName, 80),
      email,
      dob: clean(f.dob, 10) || null,
      gender: clean(f.gender, 20),
      address: clean(f.address, 300),
      phone: clean(f.phone, 30),
      course_applied: course,
      passport_url: docs.passport,
      birth_cert_url: docs.birthCert ?? null,
      olevel_url: docs.olevel,
      payment_ref: reference,
      payment_status: "PAID",
    }).select("admission_no, first_name, last_name, course_applied, email, created_at").single();
    if (sErr) throw sErr;

    // Payment first: if anything after this fails, the payment is still on record.
    const { error: pErr } = await db.from("payments").insert({
      reference,
      admission_no: student.admission_no,
      amount: amountNaira,
      fee_type: "Application",
      status: "Success",
    });
    if (pErr) throw pErr;

    await db.from("student_profiles").insert({
      admission_no: student.admission_no,
      middle_name: clean(f.middleName, 80),
      state_of_origin: clean(f.state, 60),
      lga: clean(f.lga, 80),
      permanent_address: clean(f.address, 300),
      nok_name: clean(f.nokName, 120),
      nok_relationship: clean(f.nokRelationship, 60),
      nok_phone: clean(f.nokPhone, 30),
      secondary_school: clean(f.prevSchool, 200),
    });

    return json({ status: "success", student, reference, fields: { middleName: clean(f.middleName, 80), phone: clean(f.phone, 30) } });
  } catch (e) {
    const code = e instanceof PayError ? e.code : undefined;
    return json({ error: (e as Error).message, code }, 400);
  }
});
