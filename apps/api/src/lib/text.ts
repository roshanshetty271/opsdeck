/** Shorten at a word boundary, with an ellipsis, so a label never ends mid-word. */
export function clip(text: string, max: number) {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : t.slice(0, max)).replace(/[\s,.;:!?-]+$/, "")}…`;
}

/** A case title from a message: its first sentence, without the greeting. */
export function topic(text: string, max = 48) {
  const t = text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(hi|hello|hey|good (morning|afternoon|evening))( there)?[,!.\s-]+/i, "");
  const first = t.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? t;
  const sentence = first.replace(/[.!?]+$/, "");
  return clip(sentence.charAt(0).toUpperCase() + sentence.slice(1), max);
}

/**
 * The agency's calendar date (YYYY-MM-DD). Dates people see and agents write (effective dates,
 * loss dates) follow the agency's clock, not UTC: at 9 PM in New York it is still today.
 * OPSDECK_TIMEZONE sets the zone (an IANA name); the server's own zone is the default.
 */
export function localDate(ms: number, timeZone = process.env.OPSDECK_TIMEZONE || undefined) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(ms);
}
