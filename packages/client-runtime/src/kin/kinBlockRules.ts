import {
  KIN_BLOCK_SECTION_IDS,
  type KIN_BLOCK_DETAIL_CODES,
  type KinBlockRuleId,
} from "@t3tools/contracts";

export interface KinBlockRule {
  /** A few words for the rule. */
  readonly name: string;
  /** What it stops, in plain words. */
  readonly stops: string;
  /** The line the agent or person was shown, with its blanks in brackets; null when it was silent. */
  readonly shown: string | null;
}

const ISSUE_ONLY =
  "This turn can only read this repo's code with kin_github_read and post its one comment on this issue with kin_github_comment. Nothing else ran.";
const BILLS_ONLY = "This turn only answers bills: bill_read or bill_cut.";
const SHARED_SESSION =
  "Blocked: other people can read this chat, so it has no shell. Ask the owner in their own chat.";
const BUILTIN_CONFINE = "A built-in tool can be denied without a reason from Avalon Flow.";

/**
 * Every rule the host records a block for (`apps/server/src/kin/blocks`), and the line it shows.
 * The wording is the host's; change it there first, then here.
 */
export const KIN_BLOCK_RULES: Readonly<Record<KinBlockRuleId, KinBlockRule>> &
  Readonly<Record<string, KinBlockRule>> = {
  "session.none": {
    name: "No owner's turn",
    stops: "Shell and file tools in a session no owner's turn backs.",
    shown:
      "Blocked: no owner's turn backs this session, so it has no shell. Ask the owner in their own chat.",
  },
  "session.approved": {
    name: "Approved draft only",
    stops: "Shell, file edits, web fetch and sub-agents while a turn makes an approved draft.",
    shown:
      "Blocked: this turn only makes the draft the owner approved, so it has no shell, file edits, web fetch or sub-agents.",
  },
  "session.aborted": {
    name: "Someone joined",
    stops: "The rest of a turn after another person joined the chat.",
    shown:
      "Blocked: someone else joined this chat, so this turn stopped. Ask the owner in their own chat.",
  },
  "session.shared": {
    name: "Shared chat",
    stops: "The shell in a chat other people can read.",
    shown: `${SHARED_SESSION} ${BUILTIN_CONFINE}`,
  },
  "session.answer": {
    name: "Answer from outside",
    stops: "Coding tools in a turn that carries a question answer from outside the owner's chat.",
    shown:
      "Blocked. This turn carries a question answer from outside the owner's own conversation. Ask the owner to start the work in a fresh turn.",
  },
  "session.outside": {
    name: "Read outside content",
    stops: "The shell after a turn read a web page, mail or another outside text.",
    shown:
      "Blocked: this turn read outside content, so it has no shell now. Ask the owner to start it in a fresh turn.",
  },
  "session.bills": {
    name: "Bills turn",
    stops: "Anything but reading and cutting bills in a bills turn.",
    shown: `${BILLS_ONLY} ${BUILTIN_CONFINE}`,
  },
  "session.triage": {
    name: "Issue triage turn",
    stops: "Anything but reading the repo and one comment in an issue triage turn.",
    shown: `${ISSUE_ONLY} ${BUILTIN_CONFINE}`,
  },
  "session.review": {
    name: "Review turn",
    stops: "Anything but the diff and one review in a pull request review turn.",
    shown: `Web search: “This review has no web search.” Other built-ins: “${SHARED_SESSION}” ${BUILTIN_CONFINE}`,
  },
  "session.other": {
    name: "Other session refusal",
    stops: "A provider tool was denied for a reason this record cannot identify.",
    shown: "The record does not identify which refusal the agent received.",
  },
  "tool.other_machine": {
    name: "Another machine",
    stops: "Sending work to another machine.",
    shown:
      "Avalon Flow's work stays on this server, so this call can't go to another machine; leave out environmentId to delegate or do it here.",
  },
  "tool.review": {
    name: "Review turn",
    stops: "Any tool but the diff and one review in a pull request review turn.",
    shown:
      "This turn can only read this pull request's diff with kin_github_diff and post its one review on it with kin_github_review. Nothing else ran.",
  },
  "tool.bills": {
    name: "Bills turn",
    stops: "Any tool but bill_read and bill_cut in a bills turn.",
    shown: BILLS_ONLY,
  },
  "tool.approved": {
    name: "Approved draft only",
    stops: "Any other tool while a turn makes an approved draft.",
    shown:
      "The agent was told to make only the approved draft, that Avalon Flow had already made it, to save the post first, to make one row, or to use only the approved words. This record does not distinguish those cases.",
  },
  "tool.shared": {
    name: "Shared chat",
    stops: "Tools that need a chat only the owner and co-owners read.",
    shown:
      "“Nothing was done or saved: other people read this chat, and this needs a chat only the owner and co-owners read.” For a money-in check: “Only the owner or a co-owner can check money received against the bank, in their own chat with you.”",
  },
  "tool.private_repo": {
    name: "Read a private repo",
    stops: "Anything but answering here after a turn read a repo for this chat.",
    shown:
      "This turn read a repo for [this chat or person], so it can only answer [here or that person here]. Anything else waits for [the next message or that person's next message].",
  },
  "tool.outside": {
    name: "Read a connected service",
    stops: "Writes and sends after a turn read text from a connected service.",
    shown:
      "The agent was told that outside text stopped the action. For a schedule it was told to ask for the owner’s own message; for edits it was told the previous message stays as it is. This record does not distinguish those cases.",
  },
  "tool.private": {
    name: "Someone's own mailbox",
    stops: "Saving or sharing what came from a person's own mailbox.",
    shown:
      "The agent was told to put the information to the mailbox’s owner in their own chat, that it cannot save it to memory, or that the host couldn’t check the turn's mailbox privacy. No mailbox details are recorded.",
  },
  "tool.helper_model": {
    name: "Helper model",
    stops: "Starting a delegated task on a model agents may not use.",
    shown:
      "“Avalon Flow didn't start this task on [target]: [reason]. Nothing started, and no one was told.” If the check itself failed, the agent was told to leave target.model and target.providerInstanceId out.",
  },
  "tool.section": {
    name: "Section off",
    stops: "Tools of a section the company turned off.",
    shown:
      "“[Section] is turned off for this company.” A batch can also name the blocked row. If the lookup failed: “Avalon Flow couldn't check this company's sections. Nothing was done.”",
  },
  "tool.triage": {
    name: "Issue triage turn",
    stops: "Any tool but the repo read and one comment in an issue triage turn.",
    shown: `${ISSUE_ONLY} A different refusal is used when the turn has no bound issue, or when it tries to delegate triage instead of commenting.`,
  },
  "tool.no_turn": {
    name: "No asking turn",
    stops: "Tool calls with no running turn behind them.",
    shown: "The agent received a refusal from the gate that stopped the call.",
  },
  "tool.worker": {
    name: "Not part of this work",
    stops: "Tools a delegated task wasn't given.",
    shown: "That tool isn't part of this work.",
  },
  "tool.outside_work": {
    name: "Outside the company's work",
    stops:
      "An agent or its task reaching past its own work: a thread that isn't its own or a task it started (such as a person's own coding thread), moving work elsewhere, changing projects or settings that run later, or using a person's browser profile.",
    shown:
      "That thread isn't part of this work, so nothing was sent or read. Use your own thread and the tasks you started; for anything else, ask the person in chat.",
  },
  "cap.daily_task": {
    name: "Daily task limit",
    stops: "New delegated tasks once today's limit is reached.",
    shown:
      // oxlint-disable-next-line t3code/kin-failure-words -- not this screen's failure: the host's own line, quoted
      "Today's limit for delegated tasks is reached, so no task starts until it resets at midnight; don't try again. Tell the owner, who can also raise it in Settings.",
  },
  role: {
    name: "Owner permission needed",
    stops: "A request a person's role doesn't allow.",
    shown:
      "“Only the owner or a co-owner can do that.” For an owner-only action, a co-owner sees “Only the owner can do that.”",
  },
  "hold.quiet": {
    name: "Quiet hours",
    stops: "A notice to someone in their quiet hours; it waits.",
    shown:
      "Most notices wait silently. A relay can tell its agent: [Person] is in quiet hours until [time] their time ([date]).",
  },
  "hold.off": {
    name: "Off work",
    stops: "A notice to someone who is off; it waits.",
    shown:
      "Most notices wait silently. A relay can tell its agent: [Person] is off until [time] their time ([date]).",
  },
  "hold.away": {
    name: "Away",
    stops: "A notice to someone who is away; it waits.",
    shown:
      "Most notices wait silently. A relay can tell its agent: [Person] is away until [time] their time ([date]).",
  },
  "tool.hidden": {
    name: "Tool not available here",
    stops: "Calling a tool not visible in this session.",
    shown: "Tool '[tool]' not found",
  },
  "hold.scheduled": {
    name: "Held until later",
    stops: "Posting a notice before the time it was set to arrive.",
    shown: null,
  },
  "hold.check_in": {
    name: "Held for check-in",
    stops: "Delivering a line before the next check-in.",
    shown:
      "Left for [person]'s next check-in with you ([check-in], [time] on the company's clock), which Avalon Flow gives it to tell once; if none tells it by the day after, it is sent as a message. Tell [asker] [person] hears it then.",
  },
  "hold.turn_hours": {
    name: "Turn waits for available hours",
    stops: "Starting an unasked turn while the person it is for is quiet, off or away.",
    shown: null,
  },
  "wake.reach": {
    name: "Restricted contact",
    stops: "Waking an agent this person cannot contact.",
    shown: null,
  },
  "cap.teammate_turns": {
    name: "Teammate's turn limit",
    stops: "Waking a teammate's agent again after their individual 24-hour limit.",
    shown:
      "At most once an hour, the chat says: [Agent] has answered as much as it can for you today and didn't see your last message. Send it again later.",
  },
  "reply.quiet": {
    name: "Quiet turn",
    stops: "Posting reply text from a turn that does not speak in this chat.",
    shown: null,
  },
  "reply.skipped": {
    name: "Turn chose not to reply",
    stops: "Posting reply text after the agent chose to skip its reply.",
    shown: null,
  },
  "level.post": {
    name: "Chat doesn't allow that write",
    stops: "Posting without an eligible turn or the required chat level.",
    shown: "You can't post in this chat. Nothing was sent.",
  },
  "level.private_destination": {
    name: "Private turn, shared destination",
    stops: "Posting words from a private turn into a chat other people read.",
    shown: "Other people are in that chat, so nothing was sent there. Avalon Flow told the owner.",
  },
  "level.audience_moved": {
    name: "The chat audience changed",
    stops: "Posting after someone joined the chat.",
    shown: "Someone else joined this chat while you were working, so nothing was sent.",
  },
  "level.shared_destination": {
    name: "Shared turn, different destination",
    stops: "Posting outside the shared chat that asked.",
    shown:
      "In a chat with other people you post only in the chat you were asked in. Nothing was sent.",
  },
  "level.shared_read": {
    name: "Shared turn, different chat",
    stops: "Reading a different chat from the shared chat that asked.",
    shown: "In a chat with other people you read only the chat you were asked in.",
  },
  "level.private_read": {
    name: "A reader can't see that chat",
    stops: "Reading a chat someone behind the turn can't see.",
    shown: "You read only chats everyone you are working for here is in.",
  },
  "level.outside_ask": {
    name: "Outside information in an ask",
    stops: "Asking in another chat after reading outside information.",
    shown: "An ask can't carry information from outside the company.",
  },
  "level.unreadable": {
    name: "The recipient can't read that",
    stops: "Posting facts the recipient isn't allowed to read.",
    shown:
      "Nothing was sent: [reason]. Send it again without that, or ask the owner to share it with them.",
  },
  "floor.not_granted": {
    name: "No floor grant",
    stops: "Posting without an available grant to speak.",
    shown: "The floor is not granted.",
  },
  "floor.notice_limit": {
    name: "Hourly notice limit",
    stops: "Posting another unowed notice after the hour's limit.",
    shown: "Agent notice limit reached.",
  },
  "memory.claim": {
    name: "Saved as a claim",
    stops: "Treating what someone said in a shared chat as an established fact.",
    shown: null,
  },
  "memory.claims_only": {
    name: "Shared chats save claims",
    stops: "Saving a non-claim item or superseding memory in a shared chat.",
    shown:
      "From a chat other people read, save what someone said as a claim (kind claim), with create, update or invalidate.",
  },
  "memory.secret": {
    name: "Can't save a secret",
    stops: "Saving a password, key or token in memory.",
    shown:
      "That holds an actual password, key or token, which is never saved. Save where it is kept instead.",
  },
  "memory.private": {
    name: "Can't save this from a shared chat",
    stops: "Saving memory that may be private or conflict with what already exists.",
    shown:
      "That can't be saved from this chat: it may be for the owner alone, or clash with something already saved. Leave it, or save a different claim under a new id.",
  },
  "memory.limit": {
    name: "Daily shared memory limit",
    stops: "Saving more than the daily allowance from one person's messages.",
    shown: "That is as much as can be saved from one person's messages today, so it was not saved.",
  },
  "cap.mail_rule": {
    name: "Monthly mail rule limit",
    stops: "Starting a mail rule after its monthly run allowance is used up.",
    shown:
      "Once per month: [Match]: this mail rule on [mailbox] reached its limit of [runs] and is held until [date]. Matched mail stays in the rule’s history in Settings → Connections.",
  },
  "mail.rule_paused": {
    name: "Mail rule not running",
    stops: "Starting a mail rule that is paused or no longer allowed to run.",
    shown: null,
  },
  "cap.daily": {
    name: "Daily limit",
    stops: "New turns once today's limit is used up; they wait for the reset.",
    shown: "[Agent] will pick this up at [time]: today's limit is used up.",
  },
  "cap.daily_teammates": {
    name: "Teammates' daily limit",
    stops: "Teammates' requests once their share of today's limit is used up.",
    shown: "[Agent] will pick this up at [time]: today's limit for teammates' requests is used up.",
  },
  "bill.mail_skipped": {
    name: "Bill mail skipped",
    stops: "Reading a queued bill mail that failed checks or could not be opened.",
    shown: null,
  },
  "cap.bill_senders": {
    name: "Daily billing-sender card limit",
    stops:
      "Posting more than the daily limit of new billing-sender approval cards; waiting senders carry over.",
    shown: null,
  },
};

type DetailCopy = { readonly shown: string | null; readonly name?: string };
const says = (shown: string | null): DetailCopy => ({ shown });
const title = (name: string, shown: string | null): DetailCopy => ({ name, shown });

const sharedWords =
  "Nothing was done or saved: other people read this chat, and this needs a chat only the owner and co-owners read.";
const outsideWords =
  "This turn read text from a connected service, so it can't do this now. Finish what you can here and say what you'd do; a later turn can, if the person's own message asks for it. Next time, start the work before you read it.";
const approvedOnly = "This turn only makes the draft the owner approved. Nothing else ran.";
const sectionFailed = "Avalon Flow couldn't check this company's sections. Nothing was done.";
const blockBuildDraft = (target: string) =>
  `Nothing was made: put the approved draft's whole text in ${target} word for word, and nothing else, as the owner approved it.`;
const moneyCheck =
  "Only the owner or a co-owner can check money received against the bank, in their own chat with you.";
const noSchedule =
  "This turn read text from a connected service, so it can't set up a schedule now. Say what you would set up and ask the owner to type a go-ahead. Don't offer a kin_ask card: a tap can't set up a schedule. The owner's next message can.";
const keepMessage =
  "You read text from outside in this turn, so your earlier message stays as it is. Say what changed in a new message, with where you read it.";
const ownerLevel = "Only the owner or a co-owner can do that.";
const noWords = says(null);
const notSignedIn = says(
  "[Person] hasn't signed in to Avalon Flow yet: it waits in their chat with you and reaches them when they do. Nobody was alerted.",
);
const relayHeld = (why: string) => ({
  silent: noWords,
  recipient_not_signed_in: notSignedIn,
  relay_delivery: says(
    `[Person] is ${why} until [time] their time ([date]); Avalon Flow delivers it in their chat with you then. Tell the asker they'll have it then; their answer arrives there.`,
  ),
  relay_waiting: says(
    `[Person] is ${why} until [time] their time ([date]); Avalon Flow delivers it then, waiting on them in their chat with you. Tell [asker] it reaches [person] then; the answer comes back through you.`,
  ),
});

type DetailTable = {
  readonly [Rule in keyof typeof KIN_BLOCK_DETAIL_CODES]: {
    readonly [Code in (typeof KIN_BLOCK_DETAIL_CODES)[Rule][number]]: DetailCopy;
  };
};

const sectionLabel = {
  clients: "Clients",
  deals: "Deals",
  money: "Money",
  invoices: "Invoices",
  docs: "Files",
};
const sectionCopy = (section: (typeof KIN_BLOCK_SECTION_IDS)[number]) => {
  const label = sectionLabel[section];
  const words = "[Section name] is turned off for this company.";
  return {
    off: title(`${label} is off`, words),
    row: title(`${label} is off`, `Row [number] ([title, if given]): ${words} Nothing was saved.`),
  };
};
const clients = sectionCopy("clients");
const deals = sectionCopy("deals");
const money = sectionCopy("money");
const invoices = sectionCopy("invoices");
const docs = sectionCopy("docs");

export const KIN_BLOCK_DETAILS = {
  "tool.outside_work": {
    thread: says(
      "That thread isn't part of this work, so nothing was sent or read. Use your own thread and the tasks you started; for anything else, ask the person in chat.",
    ),
    move: title(
      "Moving work elsewhere",
      "Company work stays in its own thread and checkout, so nothing was moved or handed off. Keep working here; if it belongs somewhere else, ask the person in chat.",
    ),
    config: title(
      "Changing projects or settings",
      "Company work can't change projects, environments, tool servers or scheduled tasks, so nothing was changed. Say what you'd change and ask the person in chat to do it.",
    ),
    browser_profile: title(
      "A person's browser profile",
      "Company work browses only in a clean browser, so nothing opened. Call preview_open again with profileId set to incognito.",
    ),
    ended_thread: title(
      "Ended agent thread",
      "This was an Avalon Flow agent's thread and it has ended, so its tools no longer run. It can be read but not continued.",
    ),
    host_space: title(
      "Avalon Flow's own folders",
      "That folder holds Avalon Flow's own data, so nothing was cloned there. Choose a new folder outside it.",
    ),
    pull_request_guide: title(
      "Pull request guide",
      "A pull request guide would be written without saying what it read, so company work doesn't start one and none was started. Read the pull request yourself, or ask the person in chat to open its guide.",
    ),
  },
  role: {
    owner_level: title("Owner or co-owner needed", ownerLevel),
    org_owner: title("Owner only", ownerLevel),
    org_owner_co_owner: title("Owner only", "Only the owner can do that."),
  },
  "tool.approved": {
    approved_only: says(approvedOnly),
    already_written: title(
      "Already made at approval",
      "Avalon Flow wrote this one itself when it was approved: it is in Files.",
    ),
    post_first: title("Approved post not saved yet", "Save the approved post first."),
    one_entry: title(
      "Approved draft makes one entry",
      "Nothing was made: the approved draft is one entry, so make it with one row.",
    ),
    approved_words: says(blockBuildDraft("it")),
    approved_entry_words: says(blockBuildDraft("the entry's notes")),
    approved_caption_words: says(blockBuildDraft("the caption")),
    approved_mail_words: says(
      "Nothing was made: send the approved draft word for word and nothing else, its own To, Cc and Subject lines at the top, if any, as the mail's addresses and subject, and the rest as its body.",
    ),
  },
  "tool.triage": {
    issue_only: says(ISSUE_ONLY),
    unbound_comment: title(
      "No issue bound to this turn",
      "kin_github_comment posts only the one comment a new issue's turn is for. Comment anywhere else with gh issue comment.",
    ),
    delegate_refused: title(
      "Triage does not delegate work",
      "This turn only comments on the issue; the work starts when someone labels it kin or writes /kin.",
    ),
  },
  "tool.section": {
    lookup_failed: title("Could not check company sections", sectionFailed),
    "clients.off": clients.off,
    "clients.row": clients.row,
    "deals.off": deals.off,
    "deals.row": deals.row,
    "money.off": money.off,
    "money.row": money.row,
    "invoices.off": invoices.off,
    "invoices.row": invoices.row,
    "docs.off": docs.off,
    "docs.row": docs.row,
  },
  "tool.no_turn": {
    "tool.review": title("No turn for review check", KIN_BLOCK_RULES["tool.review"]!.shown),
    "tool.bills": title("No turn for bills check", BILLS_ONLY),
    "tool.approved": title("No turn for draft check", approvedOnly),
    "tool.shared": title("No turn for shared-chat check", sharedWords),
    "tool.outside": title("No turn for outside-text check", outsideWords),
    "tool.shared.money_in_check": title("No turn for checking money", moneyCheck),
    "tool.outside.schedule": title("No turn for setting a schedule", noSchedule),
    "tool.outside.own_message": title("No turn for changing a message", keepMessage),
    "cap.daily_task": title(
      "No turn for task-limit check",
      KIN_BLOCK_RULES["cap.daily_task"]!.shown,
    ),
    "tool.section": title("No turn for section check", sectionFailed),
    "tool.triage": title("No turn for triage check", ISSUE_ONLY),
    worker: title("No turn for the delegated task", sharedWords),
  },
  "tool.shared": {
    shared: says(sharedWords),
    money_in_check: says(moneyCheck),
  },
  "tool.outside": {
    connected_text: says(outsideWords),
    schedule: says(noSchedule),
    own_message: says(keepMessage),
  },
  "tool.private": {
    put_to_owner: says(
      "This came from [person]'s own mailbox: put it to them in this chat; they can tell you to add it.",
    ),
    mailbox_memory: says(
      "This turn read [person]'s own mailbox, so nothing is saved to memory in it: put it to them in this chat.",
    ),
    privacy_check_failed: says(
      "Avalon Flow couldn't check this turn's mailbox privacy, so nothing was done.",
    ),
    delegated_mailbox: says(
      "This came from this person's own mailbox: put it to them in this chat; they can tell you to add it.",
    ),
  },
  "tool.private_repo": {
    this_chat: says(
      "This turn read a repo for this chat, so it can only answer here: do that. Anything else waits for the next message.",
    ),
    named_person: says(
      "This turn read a repo for [person], so it can only answer [person] here: do that. Anything else waits for [person]'s next message.",
    ),
  },
  "tool.helper_model": {
    model_not_allowed: says(
      "Avalon Flow didn't start this task on [target]: [reason]. Nothing started, and no one was told.",
    ),
    model_check_failed: says(
      "Avalon Flow can't check this task's model right now, so it didn't start it. Leave target.model and target.providerInstanceId out to run it on your own model.",
    ),
  },
  "session.other": {
    unclassified: says("The record does not identify which refusal the agent received."),
  },
  "session.review": {
    review_search: says("This review has no web search."),
    shared_session: says(SHARED_SESSION),
    no_reason: noWords,
  },
  "session.bills": { bills_only: says(BILLS_ONLY), no_reason: noWords },
  "session.triage": { issue_only: says(ISSUE_ONLY), no_reason: noWords },
  "session.shared": { shared_session: says(SHARED_SESSION), no_reason: noWords },
  "hold.quiet": relayHeld("in quiet hours"),
  "hold.off": relayHeld("off"),
  "hold.away": relayHeld("away"),
  "hold.scheduled": {
    silent: noWords,
    relay_delivery: relayHeld("[availability]").relay_delivery,
    recipient_not_signed_in: notSignedIn,
  },
  "hold.check_in": { check_in_notice: says(KIN_BLOCK_RULES["hold.check_in"]!.shown) },
  "cap.daily": {
    reset: says(KIN_BLOCK_RULES["cap.daily"]!.shown),
    expired_tap: title("Daily limit, card tap released", null),
    silent: noWords,
  },
  "cap.daily_teammates": {
    reset: says(KIN_BLOCK_RULES["cap.daily_teammates"]!.shown),
    expired_tap: title("Teammates' limit, card tap released", null),
    silent: noWords,
  },
  "cap.teammate_turns": {
    notice_direct: says(
      "[Agent] has answered as much as it can for you today and didn't see your last message. Send it again later.",
    ),
    notice_group: says(
      "[Agent] has answered as much as it can for [person] today and didn't see their last message. [Person] can send it again later.",
    ),
    silent: noWords,
  },
  "cap.mail_rule": {
    first_notice: says(
      "[Match]: this mail rule on [mailbox] reached its limit of [runs] and is held until [date]. Matched mail stays in the rule’s history in Settings → Connections.",
    ),
    silent: noWords,
  },
  "bill.mail_skipped": {
    sender_failed: title("Bill mail failed sender check", null),
    not_approved: title("Bill mail sender not approved", null),
    unverified: title("Bill mail header or id mismatch", null),
    same_mail: title("Bill mail already read", null),
    gone: title("Bill mail or mailbox gone", null),
    removed: title("Bill sender removed while reading", null),
    no_parts: title("Bill mail had no readable files", null),
  },
} satisfies DetailTable;

const copy: Readonly<Partial<Record<string, Readonly<Partial<Record<string, DetailCopy>>>>>> =
  KIN_BLOCK_DETAILS;

/** Unknown codes fall back to the rule, never to guessed refusal words. */
export function kinBlockRule(rule: string, detail?: string | null): KinBlockRule {
  const known = Object.hasOwn(KIN_BLOCK_RULES, rule) ? KIN_BLOCK_RULES[rule] : undefined;
  const base = known ?? { name: rule, stops: "A rule this app doesn't know yet.", shown: null };
  const variants = Object.hasOwn(copy, rule) ? copy[rule] : undefined;
  const specific =
    detail != null && variants !== undefined && Object.hasOwn(variants, detail)
      ? variants[detail]
      : undefined;
  return specific === undefined
    ? base
    : { ...base, name: specific.name ?? base.name, shown: specific.shown };
}
