/** A lead-in only when a space or the end follows its colon: "Re: plan", never "re:view". */
const LEAD_IN = /^(?:re|fwd?|aw|wg) ?:(?: |$)/u;
/** How much of a subject is folded: one header line's limit (RFC 5322). */
const FOLDED = 998;

/**
 * The subject tries at one mail share however retyped: no Re:/Fwd: lead-ins, spaces and case
 * folded (stored as `mail_key`; SQLite folds only ASCII). Only the first `FOLDED` characters
 * count, so the work stays small; an all-lead-in subject keeps them.
 */
export const mailKey = (subject: string) => {
  const folded = subject
    .slice(0, FOLDED)
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
  let key = folded;
  while (LEAD_IN.test(key)) key = key.replace(LEAD_IN, "");
  return key === "" ? folded : key;
};
