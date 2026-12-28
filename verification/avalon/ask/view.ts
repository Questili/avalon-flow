type Value = string | number | boolean | Value[] | { [key: string]: Value };
type Vars = Record<string, Value>;

/** A per-ask function, printed by TLC as a tuple `<<a, b>>`. */
const ofA = (value: Value | undefined, a: number): Value | undefined =>
  Array.isArray(value) ? value[a - 1] : typeof value === "object" ? value[String(a)] : undefined;

export const title = "One ask: a card one person answers, and what its button runs";

export const guide =
  "Finance asks Meera (a co-owner), or the owner level (Rhea or Meera, whoever taps first), from the team chat while in quiet hours, and may ask Meera, Rhea (the owner), Zoya (a member) or the owner level again from their own chat; Avalon Flow may ask the owner level for itself. An ask may carry a protected button (which of two bills to keep, or a company mail to send) or an ordinary one (a change to a Space), each sealed when the card is made. Meera taps from her phone or laptop, someone else may try, Meera may dismiss the card or reply in words from an old phone, the record may change underneath and the card be redrawn, the owner may demote or remove someone or hand them the books, the same bill may arrive again, the agent may retry its call or withdraw, the ask may run out of time, and Avalon Flow may restart. Red boxes are where a rule below breaks.";

export const rules: Record<string, string> = {
  OneRecord:
    "One request makes one ask and one card, however often the agent retries it; a newer ask from that agent about the same thing closes the older one in the same step only for the same recipient.",
  AtMostOneRun:
    "A protected action runs at most once per ask, whatever the order of taps from two devices, another person's tap, expiry, withdrawal, replacement, a restart or the record changing.",
  ExactlyOneOutcome:
    "The agent that asked is told exactly one ending (answered, withdrawn, replaced, expired or no longer needed; for a mail, once it went or failed), even if Avalon Flow restarts between the ending and the telling, and no other agent is told instead. A dismissal wakes no agent, and a card Avalon Flow asks for itself tells none.",
  WhoMayAnswer:
    "A personal ask is answered only by its own person, and a protected one only if that person is the owner or a co-owner at the tap; an ask addressed to the owner level is answered by whoever is the owner or a co-owner at the tap, or was handed that part of the work (the books, for a bill), and records who that was; always by a person's own tap, checked against the roles as they are then; nobody who may not answer an ask ever reads its content.",
  StaleRunsNothing:
    "A button whose record changed since the card was made runs nothing: the tap is refused and the card says so.",
  NoAutoForMoneyOrMail:
    "Running out of time runs nothing; only a default promised by the old questions, before this change, is ever taken, and never for a new ask.",
  OldPhoneWords:
    "A reply in words wakes the agent and settles nothing by itself; the agent can close only the ask the person wrote to, and never a protected one.",
  ToldLaterOnce:
    "The card is posted at once, even in quiet hours; only the notification waits, it rings at most once, and a restart doesn't lose it.",
  CorrectionOnce:
    "The same bill is recorded at most once when a newer copy takes its place, when it is dropped by hand and when it arrives again.",
  DismissedStaysQuiet:
    "What a person dismissed, the same agent doesn't ask them again for seven days.",
  AlwaysEnds:
    "Every open ask ends: answered, dismissed, withdrawn, replaced, no longer needed, or expired seven days after its due day, however Avalon Flow restarts.",
  OutcomeArrives:
    "Every ending but a dismissal reaches the agent that asked, however Avalon Flow restarts.",
  PromisedDefaultHonoured:
    "A default the old questions already promised is still taken (or the question answered) after this change.",
};

export const variants = [
  {
    name: "dedupe-open-only",
    breaks: "OneRecord",
    what: "a retried call finds the earlier ask only while it is open, so a retry after a quick answer makes a second card",
  },
  {
    name: "dedupe-in-memory",
    breaks: "OneRecord",
    what: "the retry key is kept in memory, which a restart loses",
  },
  {
    name: "replace-across-people",
    breaks: "OneRecord",
    what: "asking a second person about the same record closes the first person's card",
  },
  {
    name: "replace-two-steps",
    breaks: "OneRecord",
    what: "the newer ask is written first and the older one closed in a later step",
  },
  {
    name: "check-then-run",
    breaks: "AtMostOneRun",
    what: "a tap checks the ask is open, then runs in a later step without looking again, so both devices' taps run",
  },
  {
    name: "rerun-same-revision",
    breaks: "AtMostOneRun",
    what: "a tap on an answered card is not refused and the entry's run leaves the revision its own check reads, so a second tap runs again",
  },
  {
    name: "owners-both-run",
    breaks: "AtMostOneRun",
    what: "Rhea's and Meera's taps on one owner-level ask are each checked before either commits, so both run",
  },
  {
    name: "deliver-unmarked",
    breaks: "ExactlyOneOutcome",
    what: "the outbox row is marked done after the agent's turn, in a step of its own, so a restart tells it twice",
  },
  {
    name: "wake-chat-lead",
    breaks: "ExactlyOneOutcome",
    what: "the ending wakes the team chat's first lead instead of the agent that asked",
  },
  {
    name: "wake-in-memory",
    breaks: "OutcomeArrives",
    what: "the ending's wake is kicked from memory and no start-up scan finds the row",
  },
  {
    name: "role-at-card",
    breaks: "WhoMayAnswer",
    what: "the tap checks the role the person had when the card was made, not their role now",
  },
  {
    name: "other-tapper",
    breaks: "WhoMayAnswer",
    what: "any member of the chat where the ask was drawn in place may tap it",
  },
  {
    name: "read-by-membership",
    breaks: "WhoMayAnswer",
    what: "the card read by id is given to any member of the team chat",
  },
  {
    name: "line-content",
    breaks: "WhoMayAnswer",
    what: "the team chat's line carries the question, not only who asked whom",
  },
  {
    name: "teammate-taps-owners",
    breaks: "WhoMayAnswer",
    what: "a member's tap on an ask addressed to the owner level is accepted",
  },
  {
    name: "teammate-reads-owners",
    breaks: "WhoMayAnswer",
    what: "a member reading an owner-level ask by its id gets the card",
  },
  {
    name: "owners-at-card",
    breaks: "WhoMayAnswer",
    what: "an owner-level ask checks who was owner level when the card was made, so a co-owner demoted since is accepted",
  },
  {
    name: "personal-by-owner-level",
    breaks: "WhoMayAnswer",
    what: "a personal protected ask (Meera's own mailbox mail) is answered by another owner-level person",
  },
  {
    name: "no-check",
    breaks: "StaleRunsNothing",
    what: "the tap runs the sealed plan without comparing it with the record now",
  },
  {
    name: "unfenced-legacy-pass",
    breaks: "NoAutoForMoneyOrMail",
    what: "the old due pass is not fenced to old questions and takes a new ask's button at its day",
  },
  {
    name: "expire-runs",
    breaks: "NoAutoForMoneyOrMail",
    what: "expiry runs the ask's button",
  },
  {
    name: "migrate-legacy",
    breaks: "PromisedDefaultHonoured",
    what: "an old question with a promised default is moved onto the new life at deploy, which has no default",
  },
  {
    name: "reply-settles",
    breaks: "OldPhoneWords",
    what: "a reply in words settles every open ask of that person (the old answer-by-reply)",
  },
  {
    name: "close-without-words",
    breaks: "OldPhoneWords",
    what: "the agent may close an ask with an answer the person never wrote",
  },
  {
    name: "words-answer-protected",
    breaks: "OldPhoneWords",
    what: "a typed yes, through the agent's close, answers a protected ask and runs it",
  },
  {
    name: "ring-twice",
    breaks: "ToldLaterOnce",
    what: "the held ring is not marked sent, so it rings again",
  },
  {
    name: "hold-card",
    breaks: "ToldLaterOnce",
    what: "quiet hours hold the card instead of the notification",
  },
  {
    name: "ring-in-memory",
    breaks: "ToldLaterOnce",
    what: "the held ring is kept in memory, which a restart loses",
  },
  {
    name: "record-then-take-back",
    breaks: "CorrectionOnce",
    what: "Keep new records the new bill, then drops the old one in a later step",
  },
  {
    name: "match-first-bill-only",
    breaks: "CorrectionOnce",
    what: "a bill that arrives again is compared with the one recorded first and misses the copy that replaced it",
  },
  {
    name: "settle-then-tell",
    breaks: "ExactlyOneOutcome",
    what: "a confirmed send settles in one step and its agent is told in the next, which a restart loses (found in ConnectionsService.ts for a send that failed)",
  },
  {
    name: "own-card-wakes",
    breaks: "ExactlyOneOutcome",
    what: "a card Avalon Flow asked for itself wakes an agent that never asked",
  },
  {
    name: "holder-decides-all",
    breaks: "WhoMayAnswer",
    what: "someone handed the books may also confirm a company mail",
  },
  {
    name: "tap-old-revision",
    breaks: "StaleRunsNothing",
    what: "a tap on a card as it was before it was redrawn runs what the card holds now",
  },
  {
    name: "reask-after-dismiss",
    breaks: "DismissedStaysQuiet",
    what: "the agent may ask the same person the same thing right after they dismissed it",
  },
  {
    name: "timer-in-memory",
    breaks: "AlwaysEnds",
    what: "the expiry is a timer in memory, which a restart loses",
  },
  {
    name: "read-unreadable-person",
    breaks: "WhoMayAnswer",
    what: "avalon.asks.get returns a protected personal ask to its named person after they can no longer read it",
  },
];

/** Bounds other than the default, run with `--bound <name>`. */
export const bounds = {
  wide: { Troubles: "2", Askers: '{"fin", "cos"}' },
};

const WHO: Record<string, string> = {
  rhea: "Rhea",
  meera: "Meera",
  zoya: "Zoya",
  owners: "the owner level (Rhea or Meera)",
};
const ENDING: Record<string, string> = {
  open: "open",
  answered: "answered",
  dismissed: "dismissed",
  withdrawn: "withdrawn",
  replaced: "replaced",
  expired: "expired",
  moot: "no longer needed",
};
const BUTTON: Record<string, string> = {
  prot: " with a which-bill button",
  mail: " to send a mail",
  ord: " with a Space button",
  old: " (an old question with a promised default)",
  none: "",
};

const one = (vars: Vars, a: number) => {
  const st = String(ofA(vars["st"], a) ?? "none");
  if (st === "none") return null;
  // A closed ask whose ending the agent has taken keeps only its ending (Forget in the spec).
  if (ofA(vars["obDone"], a) === true)
    return `ask ${a} ${ENDING[st] ?? st}${ofA(vars["asker"], a) === "avalon" ? "" : ", agent told"}`;
  const who = WHO[String(ofA(vars["person"], a))] ?? "someone";
  const button = BUTTON[String(ofA(vars["act"], a))] ?? "";
  const runs = Number(ofA(vars["runs"], a) ?? 0);
  const told = Number(ofA(vars["told"], a) ?? 0);
  const held = ofA(vars["ring"], a) === "held";
  return `ask ${a} to ${who}${button} ${ENDING[st] ?? st}${runs > 0 ? `, ran ${runs}×` : ""}${
    ofA(vars["sending"], a) === true ? ", sending" : ""
  }${held ? ", ring held" : ""}${told > 0 ? `, agent told${told > 1 ? ` ${told}×` : ""}` : ""}`;
};

export const state = (vars: Vars) => {
  const parts = [1, 2, 3].map((a) => one(vars, a)).filter((part) => part !== null);
  return `Day ${String(vars["clock"])}${vars["up"] === true ? "" : ", Avalon Flow stopped"}: ${
    parts.length === 0 ? "nothing asked" : parts.join("; ")
  }; ${Number(vars["live"])} bill record(s) live`;
};

export const step = (action: string, _from: Vars, _to: Vars) => {
  switch (action) {
    case "Ask":
      return "A card is asked";
    case "Dismiss":
      return "The person dismisses the card";
    case "Revise":
      return "The card is redrawn with the record as it is now";
    case "TapOld":
      return "Someone taps the card as it was before";
    case "Settle":
      return "The confirmed mail went, or failed";
    case "TellLater":
      return "The agent is told of the send";
    case "Drop":
      return "Avalon Flow's own card is done with";
    case "Retry":
      return "Finance's call is retried";
    case "ReplaceLater":
      return "The older ask is closed";
    case "Tap":
      return [1, 2, 3].some((a) => ofA(_to["st"], a) === "moot" && ofA(_from["st"], a) === "open")
        ? "Someone taps; the record changed since the card was made, so nothing runs"
        : "Someone taps";
    case "Commit":
      return "A checked tap commits";
    case "Words":
      return "The person replies in words";
    case "AgentAnswer":
      return "Finance closes the ask with the person's answer";
    case "Withdraw":
      return "Finance withdraws its ask";
    case "Expire":
      return "Seven days after its due day, the ask expires";
    case "MootGone":
      return "The person was removed: the ask is no longer needed";
    case "TakeDefault":
      return "The old due pass takes a default";
    case "Migrate":
      return "Deploy moves an old question onto the new life";
    case "ReadById":
      return "Someone reads the ask by its id";
    case "ReadLine":
      return "A team member reads the team chat's line";
    case "Deliver":
      return "The agent's turn takes the ending";
    case "MarkDone":
      return "The ending is marked taken";
    case "Ring":
      return "Morning: the held notification rings";
    case "TakeBackLater":
      return "The old bill is dropped";
    case "SetRole":
      return "Rhea changes someone's role, hands them the books or removes them";
    case "EditRecord":
      return "The record changes underneath";
    case "BillAgain":
      return "The same bill arrives again";
    case "Tick":
      return "A day passes";
    case "Stop":
      return "Avalon Flow's host stops";
    case "Start":
      return "Avalon Flow's host starts again";
    default:
      return null;
  }
};
