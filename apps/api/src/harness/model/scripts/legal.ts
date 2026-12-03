import { filingScripts } from "./filing";

/**
 * The law firm's headline: a client can't make a hearing and asks to move it. Research pulls the
 * case summary, E-File files a motion to continue (an attorney approves), Correspondence texts the
 * filing number (approval), Lead notes and closes. Nobody promises the court's decision.
 */
export const legalScripts = filingScripts({
  vertical: "legal",
  signOff: "The firm",
  customerWord: "client",
  recordNoun: "case",
  recordRe: /\bCV-\d{4}\b/,
  filingNoun: "motion to continue",
  refNoun: "filing number",
  refRe: /\bEF-\d{5}\b/,
  isRequest:
    /\b(move (it|the hearing|my hearing)|reschedul\w*|postpone\w*|continu(e|ance)|adjourn\w*|can'?t make (it|the hearing))\b/i,
  describe: (said, found) =>
    `Motion to continue the scheduled hearing. Reason given by the client: ${said}${found ? ` Case record: ${found}` : ""}`,
  carriesAmount: false,
  text: (first, ref) =>
    `Hi ${first}, we asked the court to move your hearing${ref ? ` (filing ${ref})` : ""}. The court decides; we'll tell you as soon as we hear. Keep the current date until then.`,
  email: (first, ref) => ({
    subject: ref
      ? `We asked the court to move your hearing (${ref})`
      : "We asked the court to move your hearing",
    body: `Hi ${first},\n\nWe filed a motion asking the court to move your hearing${ref ? ` (filing number ${ref})` : ""}. The court decides, and we'll tell you as soon as we hear. Please keep the current date until then.\n\nBest,\nThe firm`,
  }),
});
