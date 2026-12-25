type Value = string | number | boolean | Value[] | { [key: string]: Value };
type Vars = Record<string, Value>;

const list = (value: Value | undefined): Value[] => (Array.isArray(value) ? value : []);
const at = (vars: Vars, name: string, card: number) => list(vars[name])[card];
const cards = (vars: Vars) => list(vars["card"]).map((_, index) => index);

export const title = "A mail card that leaves the company";

export const guide =
  "Each box is what the newest card for one mail says, such as an invoice an agent wants to send a client for you. Each arrow is something that happens: you tap, the agent corrects itself, the mail account's sign-in expires, it is signed in again as someone else, the mail service fails, Avalon Flow looks once in the mailbox's Sent after an unclear answer, or Avalon Flow restarts. A tap that changes nothing draws no arrow: a member's tap, a second tap, a tap on a closed card, or a tap while the sign-in has expired (the card stays open for after you sign in again). Red boxes are where a rule below breaks. The model allows two cards from the agent (a draft and its correction) and at most two of these, once each: the invoice is re-made, the sign-in expires, the mail service fails, Avalon Flow restarts.";

export const rules: Record<string, string> = {
  RetryNeedsSentCheck:
    "When an earlier try may have gone, Confirm requires a sent-mail check for that try, unless Avalon Flow looked in that mailbox's Sent and found nothing for it.",
  SentAtMostOnce: "A mail you confirmed goes out at most once.",
  MemberNeverSends:
    "Only a caller authorized by confirmRefusal for that mailbox and mail kind (and still authorized at dispatch) sends; an unauthorized tap, revoked authority, or Avalon Flow's look in Sent never does.",
  MoneyNeedsOwner:
    "A mail carrying a quote or invoice only ever goes out on an owner-level Confirm, on both shared and personal mailboxes.",
  PersonalMailboxIsolated:
    "A personal mailbox only ever sends on its own person's Confirm, never another person's (not even an owner's).",
  DispatchCrashMarkedUnknown:
    "A send that may have reached the provider before failing or crashing is always recorded as uncertain delivery, so retries require checking Sent.",
  SentAsShown: "What goes out is exactly the file the card showed when you tapped.",
  OutdatedNeverSends:
    "An invoice re-made after its card was drawn never goes out in its old version.",
  ReplacedNeverSends: "Once the agent has put up a corrected card, the older card can never send.",
  SentFromShownAccount:
    "What goes out goes from the account the card showed, even after the mail account is signed in again as someone else.",
  ModelHasRoom:
    "The model has room for every card it makes (a check on the model, not on Avalon Flow).",
  ConfirmedSettles:
    "After you tap Confirm, the card always ends as Sent or as Failed, never stuck on Sending.",
  FailureComesBack:
    "When a send fails (other than revoked authority) or the file changed, the mail comes back on a new card, or stands on the agent's newer card.",
};

export const variants = [
  {
    name: "no-sent-check",
    breaks: "RetryNeedsSentCheck",
    what: "Confirm skips the sent-mail check after an uncertain send",
  },
  {
    name: "member-confirms",
    breaks: "MemberNeverSends",
    what: "the confirmRefusal authority check on a tap is removed",
  },
  {
    name: "owner-confirms-personal",
    breaks: "PersonalMailboxIsolated",
    what: "an owner is allowed to confirm a mail on another person's personal mailbox",
  },
  {
    name: "holder-confirms-money",
    breaks: "MoneyNeedsOwner",
    what: "a company mailbox handover holder is allowed to confirm money-carrying mail",
  },
  {
    name: "personal-member-money",
    breaks: "MoneyNeedsOwner",
    what: "a member is allowed to confirm money-carrying mail from their own personal mailbox",
  },
  {
    name: "no-dispatch-auth-check",
    breaks: "MemberNeverSends",
    what: "sendAsk skips re-checking confirmRefusal at claim time after non-money authority was revoked",
  },
  {
    name: "no-dispatch-money-auth-check",
    breaks: "MoneyNeedsOwner",
    what: "sendAsk skips re-checking live owner-level authority at claim time after a co-owner was demoted on money mail",
  },
  {
    name: "no-claim-guard",
    breaks: "SentAtMostOnce",
    what: "a concurrent sendAsk ignores dispatched_at and dispatches a second time",
  },
  {
    name: "restart-forgets-dispatch",
    breaks: "DispatchCrashMarkedUnknown",
    what: "interruptedSends treats a claimed in-flight send as not dispatched on restart",
  },
  {
    name: "no-answered-check",
    breaks: "SentAtMostOnce",
    what: "a second tap on a card already sending is let through",
  },
  {
    name: "send-latest-file",
    breaks: "SentAsShown",
    what: "the send re-reads the invoice's newest file instead of the card's",
  },
  {
    name: "no-file-check",
    breaks: "OutdatedNeverSends",
    what: "Confirm no longer checks the file is still the current one",
  },
  {
    name: "no-replace",
    breaks: "ReplacedNeverSends",
    what: "a newer card no longer closes the older one",
  },
  {
    name: "replace-after-post",
    breaks: "ReplacedNeverSends",
    what: "the older card closes only after the newer shows (the code before this change)",
  },
  {
    name: "error-loses-mail",
    breaks: "FailureComesBack",
    what: "a mail-service error ends the card without the mail coming back (the code before this change)",
  },
  {
    name: "copy-beside-correction",
    breaks: "ReplacedNeverSends",
    what: "a failed or out-of-date draft comes back beside the agent's correction (the code before this change)",
  },
  {
    name: "no-owed-card",
    breaks: "FailureComesBack",
    what: "start-up no longer posts the card a failed mail still owes (the code before this change)",
  },
  {
    name: "old-reconnect",
    breaks: "SentFromShownAccount",
    what: "a sign-in again whose account Avalon Flow can't read keeps the new tokens under the old name (the code before this change)",
  },
  {
    name: "no-account-bind",
    breaks: "SentFromShownAccount",
    what: "a sign-in Avalon Flow can't name moves the connection's generation, but Confirm and the send no longer check it",
  },
  {
    name: "no-persisted-miss",
    breaks: "RetryNeedsSentCheck",
    what: "Confirm skips the sent-mail check when Avalon Flow has not looked in Sent yet, or could not read it",
  },
  {
    name: "newest-miss-wins",
    breaks: "RetryNeedsSentCheck",
    what: "a newer try Avalon Flow found nothing for in Sent hides an older one it found or could not read (the code before this change)",
  },
  {
    name: "look-sends",
    breaks: "MemberNeverSends",
    what: "Avalon Flow's look in Sent, finding nothing, confirms the mail's new card itself",
  },
  {
    name: "no-resume",
    breaks: "ConfirmedSettles",
    what: "nothing settles a send a restart cut off (the code before this change)",
  },
];

const who: Record<string, string> = {
  owner: "You",
  coowner: "A co-owner",
  holder: "A mailbox holder",
  member: "A member",
};

/** What the newest card for this mail shows: the one the owner looks at. */
export const state = (vars: Vars) => {
  const all = cards(vars);
  if (all.some((c) => Number(at(vars, "went", c)) > 1)) return "Sent twice";
  const shown = all.filter((c) => at(vars, "card", c) !== "none");
  const c = shown.at(-1);
  if (c === undefined) return "Nothing asked yet";
  const job = at(vars, "job", c);
  switch (at(vars, "card", c)) {
    case "open":
      return "A card waits for your Confirm";
    case "sending":
      if (job === "recover") return "Avalon Flow restarted mid-send";
      if (job === "idle") return "Stuck on Sending…";
      return "Sending…";
    case "sent":
      return "Sent";
    case "declined":
      return "Cancelled; nothing sent";
    default:
      return job === "fresh" || at(vars, "owes", c) === true
        ? "Failed or out of date; the mail is coming back"
        : "Failed; the mail is on no card";
  }
};

const changed = (from: Vars, to: Vars, name: string) =>
  cards(from).filter((c) => JSON.stringify(at(from, name, c)) !== JSON.stringify(at(to, name, c)));

export const step = (action: string, from: Vars, to: Vars) => {
  switch (action) {
    case "AgentAsks":
      return Number(to["asks"]) === 1
        ? "The agent shows a card for the mail"
        : "The agent corrects itself with a newer card";
    case "AgentReplacesOlder":
      return "The older card closes as replaced";
    case "TapConfirm": {
      const [c] = changed(from, to, "card");
      if (c === undefined) return null;
      const person = who[String(at(to, "by", c))] ?? "You";
      return at(to, "card", c) === "stale"
        ? at(to, "why", c) === "account"
          ? "You tap Confirm, but the account was signed in again as someone else: that card closes"
          : "You tap Confirm, but the invoice was re-made: that card closes"
        : at(to, "why", c) === "unchecked"
          ? "You tap Confirm without checking the earlier try"
          : `${person} ${person === "You" ? "tap" : "taps"} Confirm`;
    }
    case "TapCancel":
      return "You tap Cancel";
    case "ClaimSend": {
      const [c] = changed(from, to, "job");
      const now = c === undefined ? undefined : at(to, "job", c);
      if (now === "claimed") return "Avalon Flow claims the send for dispatch";
      const why = c === undefined ? undefined : at(to, "why", c);
      return why === "revoked"
        ? "Dispatch sees the confirmer lost authority and fails without sending"
        : why === "signin"
          ? "Dispatch sees the mail account's sign-in expired and fails without sending"
          : why === "moved"
            ? "Dispatch sees the account was signed in as someone else and fails without sending"
            : "Dispatch sees the file changed and fails without sending";
    }
    case "RevokeAuthority":
      return "The teammate's mailbox handover or membership is revoked";
    case "ProviderSends": {
      const [c] = changed(from, to, "job");
      const now = c === undefined ? undefined : at(to, "job", c);
      return now === "went"
        ? "The mail goes out"
        : now === "moved"
          ? "The send finds the account signed in as someone else, and sends nothing"
          : now === "signin"
            ? "The send finds the mail account's sign-in has expired"
            : now === "unknown"
              ? "The mail service gives no clear answer"
              : "The mail service fails";
    }
    case "SendRecorded": {
      const [c] = changed(from, to, "card");
      return c !== undefined && at(to, "card", c) === "sent"
        ? "The card says Sent"
        : "The card says it failed";
    }
    case "Recovered": {
      const [c] = changed(from, to, "card");
      return c !== undefined && at(to, "why", c) === "unknown"
        ? "Avalon Flow restarts and marks it failed because delivery is uncertain"
        : "Avalon Flow restarts and marks it failed before dispatch";
    }
    case "FreshCard":
      return "The same mail comes back on a new card";
    case "Restart":
      return "Avalon Flow restarts";
    case "LookInSent": {
      const [c] = changed(from, to, "look");
      const seen = c === undefined ? undefined : at(to, "look", c);
      return seen === "found"
        ? "Avalon Flow looks in the mailbox's Sent and finds the mail"
        : seen === "missing"
          ? "Avalon Flow looks in the mailbox's Sent and finds nothing"
          : "Avalon Flow can't read the mailbox's Sent";
    }
    case "SignInExpires":
      return "The mail account's sign-in expires";
    case "SignInAgain":
      return "You sign in again";
    case "SignInAsOther":
      return "The mail account is signed in again as someone else, and Avalon Flow can't read who";
    case "InvoiceRemade":
      return "The invoice is re-made";
    default:
      return action;
  }
};
