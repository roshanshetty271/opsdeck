import { filingScripts } from "./filing";

/**
 * The tax firm's headline: a client got a late-filing penalty for a return the firm filed on
 * time. Records finds the e-file acceptance, Tax Portal requests penalty relief with the amount
 * the client gave (approval; a partner above $1,000), Client Mail texts the request number
 * (approval), Lead notes and closes.
 */
export const accountingScripts = filingScripts({
  vertical: "accounting",
  signOff: "The firm",
  customerWord: "client",
  recordNoun: "account",
  recordRe: /\bTX-\d{4}\b/,
  filingNoun: "penalty relief request",
  refNoun: "request number",
  refRe: /\bAB-\d{5}\b/,
  isRequest: /\b(penalty|penalties|notice|abate\w*|letter saying i owe|assessed)\b/i,
  describe: (said, found) =>
    `Request to remove a late-filing penalty: the return was filed on time.${found ? ` Our records: ${found}` : ""} The client reports: ${said}`,
  carriesAmount: true,
  text: (first, ref) =>
    `Hi ${first}, we asked the state to remove the penalty${ref ? ` (request ${ref})` : ""}. We'll let you know as soon as they decide.`,
  email: (first, ref) => ({
    subject: ref
      ? `We asked the state to remove the penalty (${ref})`
      : "We asked the state to remove the penalty",
    body: `Hi ${first},\n\nWe asked the state to remove the late-filing penalty${ref ? `. Your request number is ${ref}` : ""}. We'll let you know as soon as they decide.\n\nBest,\nThe firm`,
  }),
});
