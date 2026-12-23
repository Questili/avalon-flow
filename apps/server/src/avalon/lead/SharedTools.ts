import {
  AVALON_COMPANY_CHAT_TEAM_ID,
  type AvalonAgentId,
  type AvalonHandoverThing,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { REFUSAL_WORDS } from "../refusalWords.ts";
import { LEAD_T3_TOOLS } from "./t3Tools.ts";
import { listDef, proposalNeedsOwner, storedProposal } from "../work/registers.ts";
import { SALES_SHARED_TOOLS } from "../sales/policies.ts";
import {
  aborted,
  askedIn,
  askersDirectChat,
  chatAsker,
  effectiveAudience,
  SHARED_REFUSAL,
  taskWokeTurn,
  turnChat,
  turnHolds,
} from "./Audience.ts";
import { billToolAllowed } from "./billsOnly.ts";
import { triageToolAllowed } from "./outsideTriage.ts";
import { reviewToolAllowed } from "./outsideReview.ts";
import { boundIssue } from "../github/boundIssue.ts";
import { boundReview } from "../github/boundReview.ts";
import { scheduledRunValid } from "../scheduled/personalTools.ts";
import {
  closedToTeammates,
  mailboxPerson,
  ownMailboxesOutOfTurn,
  ownMailboxOutOfTurn,
  turnMailboxes,
} from "../connections/turnMailbox.ts";
import { resolveConnection } from "../connections/ConnectionRows.ts";
import { secretAddressee, teammateAlone } from "./secretAddressee.ts";

type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};
type Condition = (
  turn: Turn,
  args: unknown,
) => Effect.Effect<boolean, SqlError, SqlClient.SqlClient>;

/**
 * What a tool may do in a turn someone besides the owner can read; the gate refuses any tool
 * without a line. Conditions read stored rows. `team_memory`: `LeadMemory` limits it to what the
 * team can know. `view`: its handler sees only what every person behind the turn may (`viewSees`).
 */
export type SharedToolPolicy =
  | "allowed"
  | "team_memory"
  | "view"
  | "refused"
  | AvalonHandoverThing
  | Condition;

const field = (args: unknown, name: string) =>
  Predicate.hasProperty(args, name) ? args[name] : undefined;

const resolveTaskArgChatId = Effect.fnUntraced(function* (orgId: AvalonOrgId, key: unknown) {
  if (typeof key !== "string") return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [chat] = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId"
    FROM avalon_records r JOIN avalon_chats c ON c.org_id = r.org_id AND c.task_record_id = r.record_id
    WHERE r.org_id = ${orgId} AND r.key = ${key} AND r.register_id = 'work' AND c.archived_at IS NULL LIMIT 1`;
  return chat?.chatId;
});

const chatArgument = Effect.fnUntraced(function* (turn: Turn, args: unknown) {
  const task = field(args, "task");
  const explicit = field(args, "chatId");
  if (explicit === undefined) return yield* resolveTaskArgChatId(turn.orgId, task);
  return task === undefined && typeof explicit === "string" ? explicit : undefined;
});

/** A task post opens the discussion in the gate transaction, which rechecks the wake there. */
const inTurnChat: Condition = Effect.fnUntraced(function* (turn, args) {
  const chatId = yield* chatArgument(turn, args);
  if (chatId !== undefined && (yield* turnChat(turn))?.chatId === chatId) return true;
  const task = field(args, "task");
  return (
    field(args, "chatId") === undefined &&
    typeof task === "string" &&
    (yield* taskWokeTurn(turn, { key: task }))
  );
});

/** A message in the chat the turn answers; `ownMessages.ts` checks the rest inside the change. */
const messageInTurnChat: Condition = Effect.fnUntraced(function* (turn, args) {
  const messageId = field(args, "messageId");
  if (typeof messageId !== "string") return false;
  const sql = yield* SqlClient.SqlClient;
  const chatId = (yield* turnChat(turn))?.chatId;
  if (chatId === undefined) return false;
  const rows = yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${turn.orgId}
    AND message_id = ${messageId} AND chat_id = ${chatId} LIMIT 1`;
  return rows.length > 0;
});

const askedReview: Condition = Effect.fnUntraced(function* (turn) {
  return (yield* boundReview(turn))?.asked === true;
});

const inAskedChat: Condition = Effect.fnUntraced(function* (turn, args) {
  const chatId = yield* chatArgument(turn, args);
  return chatId !== undefined && (yield* askedIn(turn, chatId));
});

/**
 * A reminder for whoever asked, in their own chat with this agent: it never messages anyone else.
 * `LeadMemory.cancelOwn` lets `replaces` name only their own reminder there.
 */
const ownReminder: Condition = Effect.fnUntraced(function* (turn, args) {
  const chatId = field(args, "chatId");
  const onDue = field(args, "onDue");
  if (onDue !== "remind" && onDue !== "ask" && onDue !== "start") return false;
  if (onDue !== "remind" && field(args, "ask") !== undefined) return false;
  return typeof chatId === "string" && (yield* askersDirectChat(turn, chatId));
});

/** `chatId` is a chat with other people, not a direct one, that this turn was asked in. */
const sharedAsked = Effect.fnUntraced(function* (turn: Turn, chatId: unknown) {
  if (typeof chatId !== "string" || !(yield* askedIn(turn, chatId))) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${turn.orgId}
    AND chat_id = ${chatId} AND kind <> 'direct' AND archived_at IS NULL LIMIT 1`;
  return rows.length > 0;
});

/**
 * A reminder for the asker in their own chat with this agent, for the chat it was asked in, or for
 * the asker alone; `LeadMemory.placeFor` checks the speaker and source in the write.
 */
const chatReminder: Condition = Effect.fnUntraced(function* (turn, args) {
  if (yield* ownReminder(turn, args)) return true;
  if (field(args, "onDue") !== "remind") return false;
  if (field(args, "alone") === true) return true;
  return yield* sharedAsked(turn, field(args, "chatId"));
});

/** A routine for the chat it was asked in, or the asker alone; who may set one is `LeadMemory`'s. */
const chatRoutine: Condition = Effect.fnUntraced(function* (turn, args) {
  const chatId = field(args, "chatId");
  return (
    field(args, "alone") === true ||
    (typeof chatId === "string" && (yield* askersDirectChat(turn, chatId))) ||
    (yield* sharedAsked(turn, chatId))
  );
});

/**
 * Asked in the asker's own chat with this agent, or in a chat with other people;
 * `LeadMemory.cancelOwn` and `chatsOwn` check the item and who may change it.
 */
const ownReminderCancel: Condition = Effect.fnUntraced(function* (turn) {
  const chat = yield* turnChat(turn);
  if (chat === undefined) return false;
  return (yield* askersDirectChat(turn, chat.chatId)) || (yield* sharedAsked(turn, chat.chatId));
});

/** Every chat and person behind this turn belongs to one person's own direct chat. */
const ownDirectTurn: Condition = Effect.fnUntraced(function* (turn) {
  return (yield* mailboxPerson(turn)) !== null;
});

/** A person's own direct chat, or any internal turn that can reach a live connection. */
const connectionToolAllowed: Condition = Effect.fnUntraced(function* (turn, args) {
  if (yield* ownDirectTurn(turn, args)) return true;
  return (yield* turnMailboxes(turn)).rows.length > 0;
});

/** Only a cost the person paid themselves, on a card to them in their own direct chat. */
const ownExpense: Condition = Effect.fnUntraced(function* (turn, args) {
  return field(args, "kind") === "owed_expense" && (yield* ownDirectTurn(turn, args));
});

/** A rule on a company mailbox every person behind the turn reads; `proposeMailRule` checks the rest. */
const readsRuleMailbox: Condition = Effect.fnUntraced(function* (turn, args) {
  const named = field(args, "connectionId");
  if (typeof named !== "string") return false;
  const found = yield* resolveConnection(turn.orgId, named);
  if (found._tag !== "found") return false;
  return yield* turnHolds({ ...turn, sharedOnly: true }, "mailbox", found.row.connectionId);
});

/** One person explicitly asked in chat (by message or card tap) in this turn. */
const spaceAsker: Condition = Effect.fnUntraced(function* (turn) {
  return (yield* chatAsker(turn)) !== null;
});

/** Shared turns may define or extend team lists, never carry out an owner-only list proposal. */
const sharedListDefine: Condition = Effect.fnUntraced(function* (turn, args) {
  const proposalId = field(args, "proposal");
  if (typeof proposalId !== "string") return true;
  const proposal = yield* storedProposal(turn.orgId, proposalId);
  if (proposal === undefined) return true;
  const existing = proposal._tag === "extend" ? yield* listDef(turn.orgId, proposal.id) : undefined;
  return !proposalNeedsOwner(proposal, existing);
});

/** The turn answers in the company chat: what it makes is shared with the whole team. */
export const inCompanyChat = Effect.fn("AvalonSharedTools.inCompanyChat")(function* (turn: Turn) {
  const chat = yield* turnChat(turn);
  if (chat === undefined) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${turn.orgId}
    AND chat_id = ${chat.chatId} AND team_id = ${AVALON_COMPANY_CHAT_TEAM_ID} AND archived_at IS NULL
    LIMIT 1`;
  return rows.length > 0;
});

const t3ToolsRefused = Object.fromEntries(
  LEAD_T3_TOOLS.map((name) => [name, "refused" as const]),
) as Record<(typeof LEAD_T3_TOOLS)[number], "refused">;

export const MONEY_IN_CHECK_REFUSAL =
  "Only an owner can check money received against the bank, in their own chat with you.";

export const SPACE_ASKER_REFUSAL =
  "I read or change a space page for one person at a time, for whoever asks. Ask me again in your own message.";

/** Tools that act for the one person who asked. */
const SHARED_TOOL_ASKERS: ReadonlySet<string> = new Set([
  "space_read",
  "space_shape",
  "space_catalogue",
  "space_map",
  "space_guide",
  "space_draft",
  "space_check",
  "space_publish_ask",
  "space_manage_ask",
  "space_find",
  "space_do",
  "space_trigger",
]);

/**
 * A tool whose write stays with owners whatever is handed over: listed, and refused in every turn
 * someone below owner level is behind. Naming a handover here while the service keeps the write
 * leaves a card nobody who reads it can answer.
 */
const ownersKeep: Condition = () => Effect.succeed(false);

// A shared thread lists these tools. Each call checks everyone behind this particular turn.
const ownerLevelTools = {
  agent_update: "agents",
  memory_label: "agents",
  avalon_github_watch: "connections",
  payment_record: "books",
  money_propose: "books",
  money_query: "money",
  budget_set: ownersKeep,
  company_profile: "company",
  company_sections: ownersKeep,
  numbers_watch: "company",
  statement_read: ownersKeep,
  statement_rows: "money",
  bills_add: ownersKeep,
  bills_list: "money",
  bill_set: ownersKeep,
  bill_recut: ownersKeep,
  avalon_document: "files",
  avalon_recipes: ownersKeep,
  avalon_issue: ownersKeep,
  avalon_recipe_undo: ownersKeep,
  avalon_receipt: "books",
  avalon_connection_offer: "connections",
  avalon_connection_note: "connections",
  mail_rule: readsRuleMailbox,
} as const;

export const SHARED_TOOLS = {
  ...ownerLevelTools,
  avalon_chat_post: inTurnChat,
  avalon_widget_upsert: (turn, args) => inTurnChat(turn, { chatId: field(args, "chatId") }),
  avalon_ask: "allowed",
  avalon_send: "allowed",
  avalon_skip: "allowed",
  avalon_react: "allowed",
  // Its own unread message, only in the chat this turn answers.
  message_withdraw: messageInTurnChat,
  message_replace: messageInTurnChat,
  // Numbers the agent supplies, which it could have written in that chat as text; it reads nothing.
  avalon_chart: "allowed",
  // Like a chart, in the sealed frame; its figures are checked against everyone behind the
  // turn (`AvalonLevelGate.visual`).
  avalon_visual: "allowed",
  // Its words are checked against everyone behind the turn (`AvalonLevelGate.ui`); each reader's
  // Space rows are read with their own rights when they open it, never by the turn.
  avalon_ui: "allowed",
  avalon_chat_read: inAskedChat,
  // Helpers read as this turn, so each of their calls passes this turn's gates (`helperTurn`).
  avalon_helpers: "allowed",
  // Searches only as a person who typed the ask in their own one-to-one chat with the agent.
  avalon_chat_search: "allowed",
  // Lists only the names of the leads in the asked chat (`AvalonHandoff.leads`).
  avalon_leads: "allowed",
  // Why agents can't work and the computer's state: no company data, and the asker's answer.
  avalon_computer: "allowed",
  // Refuses itself outside a person's own chat; a teammate reads only their own (`readWhy`).
  avalon_why_read: "allowed",
  avalon_place: "allowed",
  // What everyone in the org sees on profiles; workload only in the owner's own turns.
  people_read: "allowed",
  // Saved only for the one person who asked, with their own rights.
  people_update: "allowed",
  // Only the speaker's own date, in their own direct chat with this agent (`setAway`).
  away_set: "allowed",
  // Only a teammate's own direct-chat message (`AvalonHandoff.passOn`); group turns are refused.
  avalon_hand_off: "allowed",
  // Posts only the person's own stored words in their own direct chat; nothing of this turn.
  avalon_take_private: "allowed",
  // The asker's request, quoted as theirs, to someone who decides for them (`AvalonHandoff.relay`).
  avalon_relay: "allowed",
  // Only a card, to the owners when a teammate asks; their tap applies it. Listing is everyone's.
  handover: "allowed",
  memory_search: "team_memory",
  memory_read: "team_memory",
  memory_write: "team_memory",
  avalon_journal: "team_memory",
  avalon_defer: chatReminder,
  avalon_schedule: chatRoutine,
  avalon_schedule_control: ownDirectTurn,
  avalon_cancel: ownReminderCancel,
  // Only the review someone asked for, on its pull request: `postReview` checks where it posts.
  avalon_github_review: askedReview,
  avalon_github_comment: (turn) =>
    Effect.map(boundIssue(turn), (issue) => issue?.outside === false),
  avalon_github_diff: askedReview,
  // A public repo for anyone here; a private one only for the asker GitHub lets see it, in their
  // own chat with this agent, by the review ask's check (`readRepo`, `maySee`). Reads only.
  avalon_github_read: "allowed",
  // A direct or group ask; the service checks GitHub visibility and routes the review privately.
  avalon_github_review_ask: "allowed",
  // A watched PR on a visible task, checked again in the write.
  avalon_github_link: "view",
  // Work tasks every person behind the turn may see, shaped as their own screens show them.
  records_query: "view",
  record_get: "view",
  // A teammate's own contact with a client is theirs to report; a client's contact log reads as
  // every person behind the turn sees it.
  touch_log: "allowed",
  client_read: "view",
  // Tasks, meetings and milestones for the people there, shared with the team (`viewGuard`).
  record_create: "view",
  record_update: "view",
  // Anyone may define or extend a team list; money, private and section changes stay owner-level.
  list_define: sharedListDefine,
  // Work facts on tasks every person behind the turn may see; money and system facts are the owner's.
  pulse_read: "view",
  pulse_handle: (_turn, args) => {
    const action = field(args, "action");
    return Effect.succeed(action === "declined" || action === "undo");
  },
  // A nudge about a fact both the teammate nudged and every person behind the turn see.
  pulse_nudge: "view",
  // Giving out a task everyone there sees; handing back is the asker's own task, in their view.
  record_assign: "view",
  record_hand_back: "view",
  // A note on a task everyone there sees, for them; it changes nothing on the task.
  record_comment: "view",
  // A web link on an entry each of them may edit on their own screen.
  record_link: "view",
  // A project's note for every task: when every person behind the turn is on it or is owner level.
  project_note: "view",
  // Docs every person behind the turn may see; writes, restoring included, as each of them may
  // (someone on a project in it).
  doc_create: "view",
  files_list: "view",
  files_read: "view",
  doc_read: "view",
  doc_edit: "view",
  files_make_folder: "view",
  files_rename: "view",
  files_move: "view",
  files_trash: "view",
  files_restore: "view",
  files_save: "view",
  doc_rewrite: "view",
  doc_move: "view",
  doc_link: "view",
  docs_search: "view",
  doc_history: "view",
  doc_restore: "view",
  // Figures and dates of the money lines every person behind the turn sees, such as their
  // project's; the bank, budgets and the company's own figures stay the owner's.
  // The company's stage names: no deal, figure or client in them.
  deal_stages: "view",
  money_summary: "view",
  money_in_check: ownersKeep,
  // The numbers every person behind the turn sees; company money figures stay the owner level's.
  number_record: "view",
  numbers_read: "view",
  dates_query: "view",
  // A space is one person's own page: read and shaped for the one person who asked, in any chat.
  space_read: spaceAsker,
  space_shape: spaceAsker,
  space_catalogue: spaceAsker,
  space_map: spaceAsker,
  space_guide: spaceAsker,
  space_draft: spaceAsker,
  space_check: spaceAsker,
  space_publish_ask: spaceAsker,
  space_manage_ask: spaceAsker,
  space_find: spaceAsker,
  space_do: spaceAsker,
  space_trigger: spaceAsker,
  bill_cut: ownersKeep,
  bill_read: ownersKeep,
  // Company mailboxes only where everyone behind the turn holds them, personal connections only
  // own-direct (`turnMailboxes`); company remote tools are authorized per tool by who asked
  // (`ConnectionsService`), and a key only on their own connection's card (`keyFromCard`).
  avalon_connection_tools: connectionToolAllowed,
  avalon_connection_call: connectionToolAllowed,
  avalon_connection_key: ownDirectTurn,
  ...SALES_SHARED_TOOLS,
  // A shell's worth of reach as the owner, on his GitHub login (`AgentSession`).
  ...t3ToolsRefused,
} satisfies Record<string, SharedToolPolicy>;

/**
 * Whether a shared thread lists `name`. Its turns are never owner-only (`effectiveAudience`), so a
 * tool refused there, or one without a line, can't succeed in any of them.
 */
export type LeadToolName = keyof typeof SHARED_TOOLS;

export const isLeadTool = (name: string): name is LeadToolName => Object.hasOwn(SHARED_TOOLS, name);

export const listedOnSharedThread = (name: string) => {
  const policy = isLeadTool(name) ? SHARED_TOOLS[name] : undefined;
  return policy !== undefined && policy !== "refused";
};

/** Whether `name` may run with these arguments in a turn someone besides the owner reads. */
export const sharedToolAllowed = Effect.fn("AvalonSharedTools.allowed")(
  function* (turn: Turn, name: string, args: unknown) {
    const policy = isLeadTool(name) ? SHARED_TOOLS[name] : undefined;
    if (policy === undefined || policy === "refused") return false;
    if (policy === "allowed" || policy === "team_memory" || policy === "view") return true;
    // A request only draws a card. Creating the agent takes a holder’s tap.
    if (name === "agent_update" && field(args, "create") !== undefined) return true;
    // A cost the person paid themselves needs no handover: its card goes to them alone.
    if (name === "money_propose" && (yield* ownExpense(turn, args))) return true;
    if (typeof policy === "string") return yield* turnHolds({ ...turn, sharedOnly: true }, policy);
    return yield* policy(turn, args);
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon shared tool check failed; refusing", { cause }).pipe(
      Effect.as(false),
    ),
  ),
);

/**
 * The one check for a tool call: nothing in a turn aborted for its audience, only `REVIEW_TOOLS`
 * in an outside review and `BILLS_TOOLS` in a bills turn, everything in an owner-only turn, else
 * what `SHARED_TOOLS` allows. The gate runs it before every call; services whose writes outlive
 * the call run it again inside them.
 */
export const SECRET_REQUEST_REFUSAL =
  "A private value is asked only right after the owner messages you in their own chat with you. Don't ask for it here, on an avalon_ask card or in a message: tell them to message you directly, then ask again there.";

export const SECRET_REF_REFUSAL =
  'In a company chat, ask with delivery: "file" for a command, or replace a connection\'s key with avalon_connection_key: no other tool here takes a secretRef. Use the file only inside a command, as "$(cat <file>)", and never print it.';

/** A teammate's turn without a key connection of their own: nothing here takes one from them. */
export const TEAMMATE_SECRET_REFUSAL =
  "Nothing here can use a key or password from a teammate. The owner or a co-owner enters the company's keys in Settings → Connections, and a teammate adds a service of their own there with its key. Tell them that, and never ask for it in chat.";
/** A teammate's turn: only the key of one of their own connections is asked for, on its card. */
export const teammateSecretRefusal = (keys: ReadonlyArray<string>) =>
  keys.length === 0
    ? TEAMMATE_SECRET_REFUSAL
    : `Only the key of one of their own connections is asked for here: ${keys.map((key) => JSON.stringify(key)).join(", ")}. Ask for it with avalon_connection_key, never with request_secret or in chat. Anything else: the owner or a co-owner enters the company's keys in Settings → Connections.`;

export const PASTED_SECRET_REFUSAL =
  'A value written in chat isn\'t saved to a file here. Ask with request_secret and delivery: "file", so they type it on the card.';

/** T3's secret card, in the owner's or a co-owner's own chat with the agent. */
const SECRET_TOOL = "request_secret";

/** A request that returns a one-use secretRef: only `avalon_connection_key` spends one here. */
const asksForRef = (args: unknown) =>
  !Predicate.isReadonlyObject(args) || (args.fields === undefined && args.delivery !== "file");

export { secretAddressee };

export const toolRefusal = Effect.fn("AvalonSharedTools.refusal")(
  function* (turn: Turn, name: string, args: unknown, confined = false) {
    if (yield* aborted(turn)) return SHARED_REFUSAL;
    if (!(yield* scheduledRunValid(turn))) return SHARED_REFUSAL;
    if (confined) return undefined;
    const refusal =
      name === "money_in_check"
        ? MONEY_IN_CHECK_REFUSAL
        : SHARED_TOOL_ASKERS.has(name)
          ? SPACE_ASKER_REFUSAL
          : SHARED_REFUSAL;
    const triage = yield* triageToolAllowed(turn, name);
    if (triage !== undefined) return triage ? undefined : refusal;
    const review = yield* reviewToolAllowed(turn, name, args);
    if (review !== undefined) return review ? undefined : refusal;
    const bills = yield* billToolAllowed(turn, name, args);
    if (bills !== undefined) return bills ? undefined : refusal;
    if (name === SECRET_TOOL) {
      if ((yield* secretAddressee(turn)) === undefined) {
        const teammate = yield* teammateAlone(turn);
        return teammate === undefined
          ? SECRET_REQUEST_REFUSAL
          : teammateSecretRefusal(teammate.keys);
      }
      if (Predicate.isReadonlyObject(args) && args.value !== undefined)
        return PASTED_SECRET_REFUSAL;
      return asksForRef(args) ? SECRET_REF_REFUSAL : undefined;
    }
    if ((yield* effectiveAudience(turn)) === "owner_only") return undefined;
    if (yield* sharedToolAllowed(turn, name, args)) return undefined;
    if (name === "avalon_connection_tools" && field(args, "connection") === undefined) {
      const closed = yield* closedToTeammates(turn);
      if (closed !== undefined) return closed;
    }
    // Refused here before the connection tools run: say why for a person's own mailbox too.
    if (name === "avalon_connection_tools" || name === "avalon_connection_call") {
      const named = field(args, "connection");
      const { rows } = yield* turnMailboxes(turn);
      const own =
        typeof named === "string" ? yield* ownMailboxOutOfTurn(turn, named, rows) : undefined;
      if (own !== undefined) return own;
      const note = yield* ownMailboxesOutOfTurn(turn, rows);
      if (note !== undefined) return `${refusal} ${note}`;
    }
    if (Object.hasOwn(ownerLevelTools, name) && (yield* ownDirectTurn(turn, args)))
      return REFUSAL_WORDS.ownerOnly;
    return refusal;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon tool check failed; refusing", { cause }).pipe(
      Effect.as(SHARED_REFUSAL),
    ),
  ),
);

export const toolAdmitted = (turn: Turn, name: string, args: unknown) =>
  toolRefusal(turn, name, args).pipe(Effect.map((refusal) => refusal === undefined));
