// Saving an application, shared by the payment notice from Paystack.
// It follows the same checks as submit-application.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

export const PROGRAMMES = [
  "Community Health Extension Workers",
  "Public Health",
  "Pharmacy Technician",
  "Medical Laboratory Technician",
];

export const clean = (v: unknown, max = 200) =>
  typeof v === "string" ? v.trim().slice(0, max) : null;

type Result = { status: "success" | "already_submitted" | "invalid"; detail?: string };

// Saves the student (as PAID), the payment and the profile. Safe to call twice:
// a second call finds the first one's records and changes nothing.
export async function saveApplication(
  db: SupabaseClient,
  userId: string,
  email: string,
  reference: string,
  amountNaira: number,
  f: Record<string, unknown>,
  docs: Record<string, unknown>,
): Promise<Result> {
  const { data: existing } = await db.from("students").select("admission_no").eq("user_id", userId).maybeSingle();
  if (existing) return { status: "already_submitted" };

  const course = clean(f.course);
  if (!course || !PROGRAMMES.includes(course)) return { status: "invalid", detail: "programme" };
  if (!clean(f.firstName) || !clean(f.lastName)) return { status: "invalid", detail: "name" };
  const prefix = `applications/${userId}/`;
  for (const key of ["passport", "birthCert", "olevel"]) {
    const p = docs[key];
    if (p && (typeof p !== "string" || !p.startsWith(prefix) || p.includes(".."))) {
      return { status: "invalid", detail: "document path" };
    }
  }
  if (!docs.passport || !docs.olevel) return { status: "invalid", detail: "documents missing" };

  const { data: student, error: sErr } = await db.from("students").insert({
    user_id: userId,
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
  }).select("admission_no").single();
  if (sErr) {
    if (sErr.code === "23505") return { status: "already_submitted" };
    throw sErr;
  }

  const { error: pErr } = await db.from("payments").insert({
    reference,
    admission_no: student.admission_no,
    amount: amountNaira,
    fee_type: "Application",
    status: "Success",
  });
  if (pErr && pErr.code !== "23505") throw pErr;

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
  return { status: "success" };
}
