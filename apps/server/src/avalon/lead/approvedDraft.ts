import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { resolveConnection } from "../connections/ConnectionRows.ts";
import { MAIL_TOOL } from "../connections/MailProvider.ts";
import { AVALON_READ_TOOLS } from "../mcp/readTools.ts";
import { approvalOf, type DraftKind, keepsDraft, writtenOnApprove } from "../questions/approval.ts";

/**
 * The turn the owner's Approve on a sent-up draft queued (`approveDraft`) is confined, as an
 * outside review is (`outsideReview`): it may read, ask the owner on a card, and make the ONE
 * thing of the approved kind through Avalon's own draft paths. Anything else is refused at the gate.
 */
export const APPROVED_REFUSAL =
  "This turn only makes the draft the owner approved. Nothing else ran.";

/** Where each make carries the approved text. */
const WORDS_IN: Record<string, string> = {
  space_do: "the record's notes",
};
/** A make that changed the approved words: refused, so the one make stays open. */
export const approvedWords = (tool: string) =>
  tool === "avalon_connection_call"
    ? "Nothing was made: send the approved draft word for word and nothing else, its own To, Cc and Subject lines at the top, if any, as the mail's addresses and subject, and the rest as its body."
    : `Nothing was made: put the approved draft's whole text in ${WORDS_IN[tool] ?? "it"} word for word, and nothing else, as the owner approved it.`;
/** A proposal or client terms: Avalon wrote it in the owner's Approve (`writeApproved`). */
export const WRITTEN_ITSELF =
  "Avalon Flow wrote this one itself when it was approved: it is in Files.";
/** An approved quote or invoice is one new record, for the record its card named. */
export const ONE_ENTRY =
  "Nothing was made: the approved draft is one new record, so send one add and nothing else.";
export const approvedFor = (title: string) =>
  `Nothing was made: the approved draft is for ${title}, so link the new record to it.`;

/** What it may read: the owner lane's read tools. */
const APPROVED_READS: ReadonlySet<string> = new Set([
  ...AVALON_READ_TOOLS,
  "memory_search",
  "memory_read",
  "avalon_chat_read",
  "avalon_connection_tools",
  "avalon_recipes",
]);

/** It may ask the owner, in his chat, for a price or term the draft leaves blank. */
const APPROVED_ASKS: ReadonlySet<string> = new Set(["avalon_ask"]);

/** The one make each kind allows: a doc, a new record, or Avalon's own draft-to-Confirm path. */
const APPROVED_MAKES: Record<DraftKind, ReadonlySet<string>> = {
  proposal: new Set(),
  terms: new Set(),
  quote: new Set(["space_do"]),
  invoice: new Set(["space_do"]),
  mail: new Set(["avalon_connection_call"]),
  post: new Set(),
};

/** Avalon's own mail tools that stage a mail on its Confirm card (builtin mail always asks). */
const MAIL_DRAFTS: ReadonlySet<string> = new Set([MAIL_TOOL.send, MAIL_TOOL.reply]);

type Turn = { readonly orgId: AvalonOrgId; readonly agentId: string; readonly wakeupId: string };

const field = (args: unknown, key: string) =>
  Predicate.hasProperty(args, key) ? args[key] : undefined;

/** Whether this call is the approved kind's make, by its own arguments. */
const makes = Effect.fn("AvalonApprovedDraft.makes")(function* (
  turn: Turn,
  kind: DraftKind,
  name: string,
  args: unknown,
) {
  if (!APPROVED_MAKES[kind].has(name)) return false;
  if (name === "avalon_connection_call") {
    const tool = field(args, "tool");
    const connection = field(args, "connection");
    if (typeof tool !== "string" || !MAIL_DRAFTS.has(tool) || typeof connection !== "string")
      return false;
    // Only Avalon's own mail: a connector's tool of the same name could send without a Confirm.
    const found = yield* resolveConnection(turn.orgId, connection);
    return found._tag === "found" && found.row.kind === "builtin";
  }
  return true;
});

/** What the one new record holds; undefined when the call is anything but one add. */
const oneAdd = (args: unknown) => {
  const commands = field(args, "commands");
  if (!Array.isArray(commands) || commands.length !== 1) return undefined;
  const [command] = commands as ReadonlyArray<unknown>;
  if (field(command, "do") !== "add") return undefined;
  const filled = field(command, "with");
  return Predicate.isObject(filled) ? Object.values(filled).flat() : [];
};

const ALLOWED = "allowed";

/**
 * What an approved draft's turn makes of `name`: undefined when the turn isn't one, else allowed
 * or the refusal it answers with. It may read and ask; then one make of the approved kind with the
 * approved words, and nothing once that is made, but a post's one week card. A wake that names an
 * approval it isn't (`approvalOf` invalid) may only read.
 */
const verdict = Effect.fn("AvalonApprovedDraft.verdict")(function* (
  turn: Turn,
  name: string,
  args: unknown,
) {
  const of = yield* approvalOf(turn);
  if (of._tag === "none") return undefined;
  if (name === "avalon_skip" || name === "avalon_send" || APPROVED_READS.has(name)) return ALLOWED;
  if (of._tag === "invalid") return APPROVED_REFUSAL;
  if (APPROVED_ASKS.has(name)) return ALLOWED;
  const { draft, made } = of.approval;
  if (writtenOnApprove(draft.kind))
    return name === "doc_create" || name === "avalon_document" ? WRITTEN_ITSELF : APPROVED_REFUSAL;
  if (made !== null || !(yield* makes(turn, draft.kind, name, args))) return APPROVED_REFUSAL;
  // A mail's words are checked as prepared (`ConnectionsService`).
  if (name !== "space_do") return ALLOWED;
  const added = oneAdd(args);
  if (added === undefined) return ONE_ENTRY;
  if (!added.some((value) => keepsDraft(value, draft.text))) return approvedWords(name);
  return draft.for === null || added.includes(draft.for.recordId)
    ? ALLOWED
    : approvedFor(draft.for.title);
});
const refuseOnFailure = Effect.catchCause((cause) =>
  Effect.logWarning("Avalon approved draft check failed; refusing", { cause }).pipe(
    Effect.as<string | undefined>(APPROVED_REFUSAL),
  ),
);

/** Whether `name` may run in an approved draft's turn; undefined when the turn isn't one. */
export const approvedToolAllowed = (turn: Turn, name: string, args: unknown) =>
  verdict(turn, name, args).pipe(
    refuseOnFailure,
    Effect.map((of) => (of === undefined ? undefined : of === ALLOWED)),
  );

/** What an approved draft's turn answers a call it refuses with; undefined lets it run. */
export const approvedRefusal = (turn: Turn, name: string, args: unknown) =>
  verdict(turn, name, args).pipe(
    refuseOnFailure,
    Effect.map((of) => (of === ALLOWED ? undefined : of)),
  );
