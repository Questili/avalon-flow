// Why a mail made no record, in words that hold nothing the mail said.
/** How often a rule asks a model in one day. A sender who writes more waits for the next. */
export const READS_A_DAY = 200;
/** Old mail its person asked for comes all in one day. Most of it needs no model (`mailShapes.ts`). */
export const OWN_READS_A_DAY = 1_000;
export const AI_FULL = "Today's limit for AI is nearly used up. It is read once there is room.";
export const dayFull = (most: number) =>
  `${most} mails from this sender were read today. The rest are read tomorrow.`;
const DAYS_FULL = [READS_A_DAY, OWN_READS_A_DAY].map(dayFull);
export const SIGN_IN = "Mail with a sign-in code is never read.";
export const CRASHED = "This mail couldn't be read.";
export const NO_READER = "No model could read it just now.";
export const UNSURE = "The reader couldn't tell what this mail says.";
export const ATTACHED = "Check the attachment. If it’s a bill, enter it by hand.";
export const MAILBOX_UNREAD = "The mailbox couldn't be read.";
export const MAIL_GONE = "This mail is no longer in the mailbox.";
export const SAME_MAIL = "The same mail came to another mailbox too.";
export const SAME_RECORD = "It looks like a record already there.";
/** What a rule's sender must show before its mail is believed. */
export const DOUBTS = {
  forwarded: "It is a reply or a forward, or its sender shows another address.",
  other: "Its sender is another address.",
  failed: "The mail server says it isn't from this sender.",
  unknown: "The mail server couldn't confirm who sent it.",
} as const;
export const PASSED_OVER = {
  owner: "The owner passed it over.",
  other: "An owner passed it over.",
} as const;

const PLAIN = [
  AI_FULL,
  ...DAYS_FULL,
  SIGN_IN,
  CRASHED,
  NO_READER,
  UNSURE,
  ATTACHED,
  MAILBOX_UNREAD,
  MAIL_GONE,
  SAME_MAIL,
  SAME_RECORD,
  ...Object.values(DOUBTS),
  ...Object.values(PASSED_OVER),
];

/**
 * The stored reason if it is one of the fixed ones. Any other may quote the mail (a shop, an
 * amount, a line of it), so only what kind of reason it is comes back.
 */
export const plainMailReason = (state: "waiting" | "held" | "skipped", why: string | null) => {
  const plain = PLAIN.find((one) => why?.startsWith(one));
  if (plain !== undefined)
    return state === "waiting" && !plain.includes("read once") && !DAYS_FULL.includes(plain)
      ? `${plain} It is tried again on its own.`
      : plain;
  if (state === "waiting") return "It is waiting to be read.";
  return state === "held"
    ? "Something its record needs is missing or doesn't fit, so it waits for an owner."
    : "It isn't one this rule makes records from.";
};
