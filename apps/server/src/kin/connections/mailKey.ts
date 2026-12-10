const LEAD_IN = /^(?:re|fwd?|aw|wg)\s?:\s*/u;

/**
 * The subject two tries at one mail share however it was retyped: without its Re:/Fwd: lead-ins,
 * every run of spaces one space, in one case, Unicode included. Each ask stores it (`mail_key`)
 * for the subject that would go, since SQLite's own `lower` and `trim` fold only ASCII.
 */
export const mailKey = (subject: string) => {
  let key = subject.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
  while (LEAD_IN.test(key)) key = key.replace(LEAD_IN, "");
  return key;
};
