/**
 * The 10 KYC checks. Keys must match kyc.check_setting in the admin DB and
 * public.kyc_settings / admin._sync_kyc in the App DB — the DBs are the final authority, this
 * list exists so the app can reject unknown keys early and describe each one.
 * `critical`: switching it off means verification no longer proves the
 * applicant is a real, unique person who holds the ID.
 */
export const CHECKS = [
  { key: "face_match",       name: "Face match",          critical: true,
    confirms: "The selfie is the same person as the photo on the ID." },
  { key: "liveness_check",   name: "Liveness",            critical: true,
    confirms: "A live person is in front of the camera, not a photo, screen or mask." },
  { key: "duplicate_face",   name: "Duplicate face",      critical: true,
    confirms: "The same face isn't already behind another account." },
  { key: "document_reuse",   name: "Document reuse",      critical: true,
    confirms: "The same ID document isn't already used on another account." },
  { key: "ai_analysis",      name: "AI fraud review",     critical: false,
    confirms: "ID images show no signs of editing, forgery or screen capture." },
  { key: "ocr_name_match",   name: "Name match",          critical: false,
    confirms: "The name read from the ID matches the name the applicant entered." },
  { key: "mrz_validation",   name: "Passport code check", critical: false,
    confirms: "The machine-readable lines on a passport pass their check digits." },
  { key: "proof_of_address", name: "Proof of address",    critical: false,
    confirms: "The applicant supplied a document showing where they live." },
  { key: "permit_check",     name: "Permit check",        critical: false,
    confirms: "Non-citizens hold a valid work or residence permit." },
  { key: "velocity_check",   name: "Attempt rate",        critical: false,
    confirms: "No burst of verification attempts from the same person or device." },
] as const;

/**
 * Field rules: which KYC fields the borrower must fill. Same policy, same
 * switch, same four-eyes: "on" = mandatory, and making a field optional needs a
 * second admin. Core identity (ID document, its type and number, date of birth,
 * selfie) is never optional and is not listed. The borrower app reads these
 * through public.kyc_form_requirements() and the server enforces them.
 */
export const FIELD_RULES = [
  { key: "req_proof_of_address", name: "Proof of address upload", critical: false,
    confirms: "The borrower uploads a utility bill, bank statement or official letter showing their address." },
  { key: "req_address_line1",    name: "Address",                 critical: false,
    confirms: "The borrower enters their street address." },
  { key: "req_city",             name: "City",                    critical: false,
    confirms: "The borrower enters their city." },
  { key: "req_postal_code",      name: "Postal code",             critical: false,
    confirms: "The borrower enters their postal code." },
  { key: "req_permit",           name: "Permit upload",           critical: false,
    confirms: "Work and student permit holders upload their permit." },
] as const;

export type Rule = { key: string; name: string; critical: boolean; confirms: string };
export const RULES: readonly Rule[] = [...CHECKS, ...FIELD_RULES];
export const isFieldRule = (key: string) => FIELD_RULES.some((f) => f.key === key);

export type CheckKey = (typeof CHECKS)[number]["key"];
export const CHECK_KEYS: readonly string[] = CHECKS.map((c) => c.key);
export const isCheckKey = (k: unknown): k is CheckKey => typeof k === "string" && CHECK_KEYS.includes(k);
export const MIN_REASON = 10;
