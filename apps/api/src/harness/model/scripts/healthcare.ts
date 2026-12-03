import { filingScripts } from "./filing";

/**
 * The clinic's headline: a patient asks the front office to get an ordered MRI approved. Intake
 * reads the plan's benefits, Payer submits the prior authorization (approval), Messages texts the
 * reference number (approval), Lead notes and closes. Texts carry no diagnosis or test name.
 */
export const healthcareScripts = filingScripts({
  vertical: "healthcare",
  signOff: "The clinic",
  customerWord: "patient",
  recordNoun: "membership",
  recordRe: /\bMBR-\d{4}\b/,
  filingNoun: "prior authorization",
  refNoun: "reference number",
  refRe: /\bPA-\d{5}\b/,
  isRequest:
    /\b(mri|ct scan|pet scan|imaging|x-?ray|ultrasound|prior auth\w*|authori[sz]\w*|pre-?approv\w*|approved|referral)\b/i,
  describe: (said, found) =>
    `Requested for the patient. Patient's account: ${said}${found ? ` Plan notes: ${found}` : ""}`,
  carriesAmount: false,
  text: (first, ref) =>
    `Hi ${first}, this is the clinic. We sent the request your doctor ordered to your health plan${ref ? ` (reference ${ref})` : ""}. We'll let you know as soon as they decide.`,
  email: (first, ref) => ({
    subject: ref ? `Your request is with your health plan (${ref})` : "Your request is with your health plan",
    body: `Hi ${first},\n\nWe sent the request your doctor ordered to your health plan${ref ? `. Your reference number is ${ref}` : ""}. We'll let you know as soon as they decide.\n\nBest,\nThe clinic`,
  }),
});
