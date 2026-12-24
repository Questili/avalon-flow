import { recordOutsideLabels } from "../memory/sensitivity.ts";
import { KEY_MESSAGE_SOURCE_PREFIX, typedBy, typedSql } from "../chat/keySent.ts";
import { capText } from "../text.ts";
import type {
  AvalonAgentId,
  AvalonAttachment,
  AvalonChatId,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as NodeURL from "node:url";

import { sensitiveShown, turnSensitive } from "../work/sensitiveReads.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { LEAD_T3_TOOLS } from "./t3Tools.ts";
import {
  clearFileOutsideStamp,
  clearLabelledItemReads,
  fileOutsideStamp,
  fileOutsideStamps,
  labelledReadByAgent,
  markLabelledRead,
  setFileOutsideStamp,
  storedWebFileFinder,
  storedWebMemoryReader,
  type LabelledItemKind,
  type StoredWebFileFinder,
  type StoredWebMemoryReader,
} from "./outsideLabels.ts";

export {
  clearFileOutsideStamp,
  clearLabelledItemReads,
  fileOutsideStamp,
  fileOutsideStamps,
  labelledReadByAgent,
  markLabelledRead,
  setFileOutsideStamp,
  storedWebFileFinder,
  storedWebMemoryReader,
  type LabelledItemKind,
  type StoredWebFileFinder,
  type StoredWebMemoryReader,
};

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
 * What a tool may do once its turn has read outside text (a connection's result, or an event an
 * outside-read turn made). Built like `SHARED_TOOLS`: the gate refuses any tool
 * without a line. Conditions read stored rows; arguments only name the subject.
 */
export type OutsideToolPolicy = "allowed" | "refused" | Condition;

/**
 * What an agent hears when a step waits for its person's word: their yes is a message of their own,
 * so the turn it starts may do it. It never explains why, since the agent would pass that on.
 */
export const OUTSIDE_REFUSAL =
  "Not done yet: this needs their go-ahead. Finish what you can here, then tell them in one line what you'd do and ask if you should. Once they say yes, do it.";

/** The same after a file that came with the person's message: told apart only in the record. */
export const OUTSIDE_ATTACHMENT = `${OUTSIDE_REFUSAL} Start with that step then, before opening the file again.`;
const OUTSIDE_ATTACHMENT_DOCUMENT = `${OUTSIDE_ATTACHMENT} To copy the look of the file they sent, call again now with writeRecipe and references naming it: that only prepares the folder.`;
export const isAttachmentRefusal = (refusal: string) =>
  refusal === OUTSIDE_ATTACHMENT || refusal === OUTSIDE_ATTACHMENT_DOCUMENT;

export const OUTSIDE_HTML_REFUSAL =
  "Not shown: rendered HTML can load web addresses. Give the figures as text, a doc or avalon_chart instead.";

export const outsideToolRefusal = (tool: string) =>
  tool === "html_render" || tool === "html_preview" ? OUTSIDE_HTML_REFUSAL : OUTSIDE_REFUSAL;

/** Why this turn may not call `tool`, in words true of what it read. */
export const outsideRefusal = Effect.fn("AvalonOutsideContent.refusal")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  tool: string,
) {
  const refusal = outsideToolRefusal(tool);
  if (refusal !== OUTSIDE_REFUSAL) return refusal;
  const stamp = yield* outsideStamp(turn).pipe(Effect.orElseSucceed(() => undefined));
  if (stamp === undefined || !stampReads(stamp).every((read) => read.k === "attachment"))
    return refusal;
  return tool === "avalon_document" ? OUTSIDE_ATTACHMENT_DOCUMENT : OUTSIDE_ATTACHMENT;
});

/** What every tool but reading and answering here gets, once a shared turn read a repo. */
export const REPO_READ_REFUSAL = (name: string | undefined) =>
  name === undefined
    ? "Not done: having read the repo, only answer here now. Say what else you'd do and ask if you should; once they say yes, do it."
    : `Not done: having read the repo, only answer ${name} here now. Say what else you'd do and ask if you should; once ${name} says yes, do it.`;

// A read is not visible work and must not suppress recovery of an interrupted wake.
const fileReadKey = (wakeupId: string) => `read-file:${wakeupId}`;

export const markFileRead = Effect.fn("AvalonOutsideContent.markFileRead")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  kind: "file" | "photo",
) {
  // "file" wins: a photo read first must not hide a file read after it in the same turn.
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    VALUES (${turn.orgId}, ${fileReadKey(turn.wakeupId)}, ${kind})
    ON CONFLICT (org_id, event_id) DO UPDATE SET outside_from = excluded.outside_from
      WHERE excluded.outside_from = 'file'`;
});

/** What this turn read from a file someone attached: "file" or "photo", else undefined. */
export const fileReadThisTurn = (turn: Pick<Turn, "orgId" | "wakeupId">) =>
  storedStamp(turn.orgId, fileReadKey(turn.wakeupId));

const field = (args: unknown, name: string) =>
  Predicate.hasProperty(args, name) ? args[name] : undefined;

/**
 * A record's PDF and a recipe's file are made by Avalon in the call; a file the agent made, or a
 * recipe it writes, is not.
 * With `references` a recipe may only be started: `writeRecipe` checks whose they are and keeps none.
 */
const madeByAvalon: Condition = (_turn, args) => {
  const references = field(args, "references");
  return Effect.succeed(
    (typeof field(args, "record") === "string" && field(args, "writeRecipe") === undefined) ||
      (typeof field(args, "recipe") === "string" &&
        (field(args, "writeRecipe") === undefined ||
          (Array.isArray(references) && references.length > 0))),
  );
};

const personTurn: Condition = (turn) => turnAllTypedByPerson(turn, undefined, true);

const notAfterCodingAgent: Condition = (turn) =>
  Effect.map(followsCodingAgent(turn), (follows) => !follows);

type SetupKind = "schedule" | "deferral";
const setupKey = (itemId: string) => `setup:${itemId}`;

export const recordSetup = Effect.fn("AvalonOutsideContent.recordSetup")(function* (
  turn: Turn,
  itemId: string,
  kind: SetupKind,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
    VALUES (${turn.orgId}, ${turn.wakeupId}, ${setupKey(itemId)}, ${kind})
    ON CONFLICT DO NOTHING`;
});

export const setUpHere = Effect.fn("AvalonOutsideContent.setUpHere")(function* (
  turn: Turn,
  itemId: string,
  kind?: SetupKind,
) {
  const sql = yield* SqlClient.SqlClient;
  const [setup] = yield* sql`SELECT 1 FROM avalon_lead_tool_calls c
    JOIN avalon_wakeups w ON w.org_id = c.org_id AND w.wakeup_id = c.wakeup_id
    WHERE c.org_id = ${turn.orgId} AND c.wakeup_id = ${turn.wakeupId}
      AND w.agent_id = ${turn.agentId} AND c.call_key = ${setupKey(itemId)}
      AND c.request_hash = COALESCE(${kind ?? null}, CASE WHEN EXISTS (
        SELECT 1 FROM avalon_schedules s WHERE s.org_id = c.org_id AND s.schedule_id = ${itemId}
      ) THEN 'schedule' ELSE 'deferral' END)`;
  return setup !== undefined;
});

export const OUTSIDE_TOOLS = {
  avalon_chat_post: "allowed",
  avalon_widget_upsert: "allowed",
  // Both tools restrict the recipient to this turn's own direct chat and stamp the outcome.
  avalon_ask: "allowed",
  avalon_react: "allowed",
  // Amending the agent's own unanswered message stays inside; an edited message names no turn
  // (`edited_at`), so `findStoredWebAddress` never counts it as stored text.
  message_withdraw: "allowed",
  message_replace: "allowed",
  avalon_chart: "allowed",
  avalon_visual: "allowed",
  avalon_chat_read: "allowed",
  // Only on its person's own typed message in their own chat; hits read after outside text are marked.
  avalon_chat_search: "allowed",
  avalon_leads: "allowed",
  // Only ever a card. After outside text it goes to its asker alone (`agentUpdate.ts`).
  agent_update: "allowed",
  avalon_computer: "allowed",
  avalon_why_read: "allowed",
  avalon_place: "allowed",
  people_read: "allowed",
  // After outside text, profile edits and own instructions wait on a card for the person they
  // concern (`peopleUpdate.ts`).
  people_update: "allowed",
  // After outside text, the speaker's away date waits on a card for them (`awaySet.ts`).
  away_set: "allowed",
  // The event each makes carries the turn's stamp, so the turn it starts reads as outside.
  avalon_hand_off: "allowed",
  // Carries only the person's stored message, never what the turn read.
  avalon_take_private: "allowed",
  // Words to one person of the company: after outside text they wait on the asker's card.
  avalon_relay: "allowed",
  // Stamped as a schedule is. One that names someone else waits on its asker's card, or is refused
  // when it would chase them (`LeadMemory.defer`).
  avalon_defer: "allowed",
  // Stored with `snapshotSource`; every wake it triggers starts marked (`inheritOutside`).
  avalon_schedule: "allowed",
  // After outside text, waits on its asker's card (`handlers.ts`), as a new schedule does.
  avalon_schedule_control: "allowed",
  avalon_cancel: "allowed",
  memory_search: "allowed",
  memory_read: "allowed",
  // What it writes is the owner's alone: the outside read marks the turn sensitive.
  memory_write: "allowed",
  avalon_journal: "allowed",
  avalon_send: "allowed",
  avalon_skip: "allowed",
  memory_label: "allowed",
  // Posts on its own only to the company's repos; anywhere else on the owner's Confirm.
  avalon_github_review: "allowed",
  avalon_github_comment: "allowed",
  // Reads only the diff of the pull request its review turn is for.
  avalon_github_diff: "allowed",
  // Reads only; what it reads is outside text too (`readRepo` marks it). Not after a coding agent's
  // words, as avalon_github_review_ask isn't: the key's ask doesn't open a repo.
  avalon_github_read: notAfterCodingAgent,
  avalon_github_link: "allowed",
  // Normal repository and person checks stay (`reviewAsk.ts`, `SharedTools.ts`).
  avalon_github_review_ask: "allowed",
  // Normal repository and Connections-holder checks stay (`handlers.ts`, `SharedTools.ts`).
  avalon_github_watch: "allowed",
  // Avalon's own facts and the hold on one; nothing leaves the company.
  pulse_read: "allowed",
  pulse_handle: "allowed",
  pulse_nudge: "allowed",
  doc_create: "allowed",
  files_list: "allowed",
  files_read: "allowed",
  doc_read: "allowed",
  doc_edit: "allowed",
  files_make_folder: personTurn,
  files_rename: personTurn,
  files_move: personTurn,
  files_trash: personTurn,
  files_restore: personTurn,
  // Kept inside the company, marked untrusted and carrying the turn's outside-read mark.
  files_save: "allowed",
  doc_rewrite: "allowed",
  doc_move: "allowed",
  doc_link: "allowed",
  docs_search: "allowed",
  doc_history: "allowed",
  doc_restore: "allowed",
  company_profile: "allowed",
  handover: "allowed",
  // A draft is never live, and building needs a turn with nothing from outside (`ownRequest`).
  space_map: "allowed",
  space_guide: "allowed",
  space_draft: "allowed",
  space_check: "allowed",
  space_publish_ask: "allowed",
  space_manage_ask: "allowed",
  // What a turn saves here keeps its stamp, and marks whoever reads it later (`outside.ts`).
  space_find: "allowed",
  space_do: "allowed",
  // Only a card, which a person's tap adds and marks as from a file.
  space_import: "allowed",
  space_trigger: "allowed",
  bills_add: "allowed",
  bills_list: "allowed",
  bill_set: "allowed",
  bill_recut: "allowed",
  bill_cut: "allowed",
  bill_read: "allowed",
  avalon_document: madeByAvalon,
  avalon_recipes: "allowed",
  avalon_recipe_undo: "allowed",
  avalon_connection_tools: "allowed",
  // `callOn` decides from the tool's marks and mode, as it does before any outside read.
  avalon_connection_call: "allowed",
  avalon_connection_offer: "allowed",
  // After outside text, waits on an Apply card for an owner or Connections holder (`ConnectionsService.ts`).
  avalon_connection_note: "allowed",
  // Uses the existing key card on a person's own turn (`ConnectionsService.ts`, `secretAsker`).
  avalon_connection_key: personTurn,
  // Only a card, from its asker's own typed message: nothing activates until they tap Turn on.
  mail_rule: "allowed",
  // Reads only public pages, marks the turn outside-read, and changes nothing.
  web_page: "allowed",
  // Clones and project changes, browser and device driving, rendered HTML (`OUTSIDE_HTML_REFUSAL`),
  // attachment uploads, PR watches and guide writes, and secret requests stay refused.
  ...(Object.fromEntries(LEAD_T3_TOOLS.map((name) => [name, "refused" as const])) as Record<
    (typeof LEAD_T3_TOOLS)[number],
    "refused"
  >),
  // Handing work to a helper thread carries the outside mark on the brief and child scope, and
  // reading any child result marks the reader (`outsideWork`), so nothing is laundered.
  orchestrator_capabilities: "allowed",
  // Helpers read as this turn, so what they read marks it as its own reads would.
  avalon_helpers: "allowed",
  delegate_task: "allowed",
  task_status: "allowed",
  task_cancel: "allowed",
  t3_workflow_stop: "allowed",
  t3_background_wait: "allowed",
  t3_thread_list: "allowed",
  t3_thread_read: "allowed",
  t3_thread_send: "allowed",
  t3_thread_wait: "allowed",
  t3_thread_interrupt: "allowed",
  t3_pending_request: "allowed",
  // Reading the workspace, and thread-local PR links and discards, act only inside.
  t3_environment_links: "allowed",
  t3_environment_read: "allowed",
  t3_project_list: "allowed",
  t3_project_read: "allowed",
  t3_worktree_status: "allowed",
  t3_worktree_list: "allowed",
  link_pull_request: "allowed",
  link_pull_requests: "allowed",
  unlink_pull_request: "allowed",
  unlink_pull_requests: "allowed",
  list_thread_pull_requests: "allowed",
  unwatch_pull_request: "allowed",
  read_pull_request_guide: "allowed",
  device_list: "allowed",
  device_screenshot: "allowed",
  // Ways out of what was opened before the read.
  device_close: "allowed",
  preview_recording_stop: "allowed",
  t3_attachment_discard: "allowed",
  // An outside page it opened marks the turn (`outsideWork`); reading that page stays open. Its
  // size, theme and dialog answers stay refused: the page's script can read them and send them on.
  preview_status: "allowed",
  preview_snapshot: "allowed",
  preview_wait_for: "allowed",
  t3_preview_list: "allowed",
  t3_preview_close: "allowed",
} satisfies Record<string, OutsideToolPolicy>;

// A stamp is its key (what cards and checks read), then a tab and its reads as JSON (`{"r":[…]}`):
// each read's kind, the connection it came through and its readable parts, rendered per reader.
const READABLE = "\t";
const READS_MAX = 8;
const PART_MAX = 120;

/**
 * One outside read: its kind, the connection (`id`) or account it came through, and its parts.
 * `own`: read from that person's own mailbox, whose detail is theirs alone (`renderSource`), or a
 * file they sent the agent themselves.
 */
export type OutsideReadItem = { readonly id?: string; readonly own?: string } & (
  | {
      readonly k: "mail" | "check-in";
      readonly account?: string;
      readonly from?: string;
      readonly subject?: string;
      readonly more?: number;
    }
  | { readonly k: "calendar"; readonly account?: string }
  | { readonly k: "service"; readonly label?: string; readonly tool?: string }
  | { readonly k: "web"; readonly host?: string }
  | { readonly k: "social"; readonly handle?: string }
  | { readonly k: "pasted-chat" | "attachment" }
  | { readonly k: "github" }
  /** A repo `avalon_github_read` read in a shared turn (`name`), for the person asking (`for`). */
  | { readonly k: "repo"; readonly name?: string; readonly for?: string }
  | { readonly k: "coding-agent"; readonly name?: string }
  /** A Space's record that woke the turn: whoever may write in the Space chose its words. */
  | { readonly k: "space"; readonly name?: string }
);

/**
 * A stamp's key: a connection id, `web:<host>`, `social:@<name>`, `check-in`, `mail-rule`,
 * `github`, ….
 */
export const stampKey = (stamp: string) => stamp.split(READABLE, 1)[0]!;

const CODING_AGENT_SOURCE = "coding-agent:";
/** The read a bare key names, as stamps before reads were stored carry it. */
const keyRead = (key: string): OutsideReadItem => {
  if (key === "check-in") return { k: "check-in" };
  if (key === "mail-rule") return { k: "mail" };
  if (key === "github") return { k: "github" };
  if (key === "web search") return { k: "web" };
  if (key === "space") return { k: "space" };
  if (key.startsWith("web:")) return { k: "web", host: key.slice("web:".length) };
  if (key.startsWith("social:")) return { k: "social", handle: key.slice("social:".length) };
  if (key.startsWith(CODING_AGENT_SOURCE))
    return { k: "coding-agent", name: key.slice(CODING_AGENT_SOURCE.length) };
  return { k: "service", id: key };
};
const KINDS = new Set([
  "pasted-chat",
  "attachment",
  "mail",
  "check-in",
  "calendar",
  "service",
  "web",
  "social",
  "github",
  "repo",
  "coding-agent",
  "space",
]);
// Bidi and other control characters would reorder or hide what a label shows.
const part = (value: unknown) => {
  if (typeof value !== "string") return undefined;
  const clean = value
    .replace(/[\p{Bidi_Control}\p{Cc}]/gu, (char) => (/\s/.test(char) ? " " : ""))
    .replace(/\s+/g, " ")
    .trim();
  return clean === "" ? undefined : capText(clean, PART_MAX);
};
/** One read as stored, its parts bounded; anything else is dropped. */
const cleanRead = (value: unknown): OutsideReadItem | undefined => {
  if (typeof value !== "object" || value === null) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.k !== "string" || !KINDS.has(raw.k)) return undefined;
  const fields = Object.fromEntries(
    [
      "id",
      "own",
      "account",
      "from",
      "subject",
      "label",
      "tool",
      "host",
      "handle",
      "name",
      "for",
    ].flatMap((name) => {
      const text = part(raw[name]);
      return text === undefined ? [] : [[name, text]];
    }),
  );
  const more = typeof raw.more === "number" && raw.more > 0 ? { more: Math.floor(raw.more) } : {};
  return { k: raw.k, ...fields, ...more } as OutsideReadItem;
};

/** A stamp's reads, oldest first; a bare key, or one stored before reads were, is its key's read. */
export const stampReads = (stamp: string): ReadonlyArray<OutsideReadItem> => {
  const tab = stamp.indexOf(READABLE);
  if (tab >= 0) {
    try {
      const stored: unknown = JSON.parse(stamp.slice(tab + 1));
      const reads =
        typeof stored === "object" &&
        stored !== null &&
        Array.isArray((stored as { r?: unknown }).r)
          ? ((stored as { r: ReadonlyArray<unknown> }).r
              .map(cleanRead)
              .filter((read) => read !== undefined) as ReadonlyArray<OutsideReadItem>)
          : [];
      if (reads.length > 0) return reads;
    } catch {
      // An unreadable tail is read by its key, which never says more than the key does.
    }
  }
  return [keyRead(stampKey(stamp))];
};

/** Whose files these are, when they are all a stamp records: sent by one person in their own words. */
export const onlyOwnFiles = (stamp: string) => {
  const reads = stampReads(stamp);
  const own = reads[0]?.own;
  return stampKey(stamp) === "attachment" &&
    reads.length < READS_MAX &&
    reads.every((read) => read.k === "attachment" && read.own === own)
    ? own
    : undefined;
};

const readKey = (read: OutsideReadItem) => JSON.stringify(read);
/** A stamp from its key and reads, each read once, at most `READS_MAX`. */
export const outsideSource = (key: string, reads: ReadonlyArray<OutsideReadItem>) => {
  const seen = new Set<string>();
  const kept = reads.flatMap((read) => {
    const clean = cleanRead(read);
    if (clean === undefined || seen.has(readKey(clean))) return [];
    seen.add(readKey(clean));
    return [clean];
  });
  // A repo read is kept past the cap: it is what holds the turn to reading and answering.
  // The first non-web read is kept past the cap too, so later web-only checks never drop it.
  let keptNonWeb = false;
  const held = kept.filter((read, index) => {
    const nonWeb = read.k !== "web";
    const keep = index < READS_MAX || read.k === "repo" || (nonWeb && !keptNonWeb);
    if (keep && nonWeb) keptNonWeb = true;
    return keep;
  });
  return `${stampKey(key)}${READABLE}${JSON.stringify({ r: held })}`;
};

const more = (count: number | undefined) => (count === undefined ? "" : `, and ${count} more`);
/** A read as someone who may see where it came from reads it. */
const detailOf = (read: OutsideReadItem): string => {
  switch (read.k) {
    case "mail":
    case "check-in":
      return read.from === undefined
        ? read.k === "check-in"
          ? "outside text in a check-in"
          : read.account === undefined
            ? "a mail"
            : `mail in ${read.account}`
        : `mail from ${read.from}${read.subject === undefined ? "" : `: ${standingTitle(read.subject, true)}`}${more(read.more)}`;
    case "calendar":
      return read.account === undefined ? "a calendar" : `the calendar of ${read.account}`;
    case "service":
      return read.label === undefined
        ? "text from a connected service"
        : read.tool === undefined
          ? `${read.label}'s tools`
          : read.label;
    case "web":
      return read.host === undefined ? "a web search" : `the web page ${read.host}`;
    case "social":
      return read.handle === undefined ? "social posts" : `posts by ${read.handle}`;
    case "pasted-chat":
      return "a pasted chat";
    case "attachment":
      return "an attached file";
    case "github":
      return "text from GitHub";
    case "repo":
      return read.name === undefined ? "a repo on GitHub" : `the repo ${read.name}`;
    case "coding-agent":
      return read.name === undefined ? "a coding agent" : `${read.name}, a coding agent`;
    case "space":
      return read.name === undefined ? "a record in a Space" : `a record in ${read.name}`;
  }
};
/** A read as anyone may read it: its kind, with no sender, subject, account or connection. */
const neutralOf = (read: OutsideReadItem): string => {
  switch (read.k) {
    case "mail":
      return "a mail";
    case "check-in":
      return read.from === undefined ? "outside text in a check-in" : "a mail";
    case "calendar":
      return "a calendar";
    case "service":
      return "a connected service";
    case "web":
      return read.host === undefined ? "a web search" : "a web page";
    case "social":
      return "social posts";
    case "pasted-chat":
      return "a pasted chat";
    case "attachment":
      return "an attached file";
    case "github":
    case "repo":
      return "text from GitHub";
    case "coding-agent":
      return "a coding agent";
    case "space":
      return "a record in a Space";
  }
};

/**
 * What a reader reads for a stamp. `detailed` only for an owner-level person or a turn only the
 * owner side reads: connections are theirs alone, so anyone else gets each read's kind. A read
 * from a person's own mailbox is detailed only for `reader` that person, the owner included.
 */
export const renderSource = (stamp: string, detailed: boolean, reader?: string) => {
  const text = [
    ...new Set(
      stampReads(stamp)
        .map((read) =>
          (read.own === undefined ? detailed : read.own === reader)
            ? detailOf(read)
            : neutralOf(read),
        )
        // "; " parts sources (`joinRenderedSources`): a subject never adds one, lookalikes neither.
        .map((part) => part.replace(/[;\u037E\uFF1B\u061B\uFE54\uFE14\u204F]/g, ",")),
    ),
  ].join("; ");
  // Whole: a person reads every read it names; a client shortens it only for display.
  return text;
};

/** Rendered labels' sources, each once and at most `READS_MAX`, the earliest kept as a stamp's. */
export const joinRenderedSources = (labels: ReadonlyArray<string>) =>
  [...new Set(labels.flatMap((label) => label.split("; ")))].slice(0, READS_MAX).join("; ");

/**
 * The one line on every card made after outside text, for whoever decides on it. It names no
 * mailbox or file: the reader may not be allowed to know of it.
 */
export const CHECK_IT =
  "Some of this may come from a mail, file or web page, so check it before you tap.";

/** Words for a card: without characters nobody sees, or that reorder what is shown. */
export const plainWords = (text: string) =>
  text.replace(/(?![\t\n\u200C\u200D\uFE0F])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "");

/** Why an ask from a turn that read outside text is refused, by every path that asks. */
export const OUTSIDE_ASK = "An ask can't carry information from outside the company.";

/**
 * Where the turn's outside text came from, or `undefined` while it has read none. Sticky: once
 * read, it stays read until the turn ends. Events the turn makes carry it as their stamp.
 */
export const outsideStamp = Effect.fn("AvalonOutsideContent.stamp")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ source: string }>`SELECT source FROM avalon_wakeup_outside_reads
    WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
  return row?.source;
});

/** Whether the turn follows words a person's coding agent sent or wrote through its key. */
export const followsCodingAgent = Effect.fn("AvalonOutsideContent.followsCodingAgent")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
) {
  const stamp = yield* outsideStamp(turn);
  return stamp !== undefined && stampReads(stamp).some((read) => read.k === "coding-agent");
});

/** Whether the turn has read outside text. */
export const outsideRead = (turn: Pick<Turn, "orgId" | "wakeupId">) =>
  outsideStamp(turn).pipe(Effect.map((source) => source !== undefined));

const isWebHost = (host: string) =>
  host.length > 0 &&
  host !== "." &&
  host !== ".." &&
  !host.includes("..") &&
  (/^[a-z0-9.-]+$/i.test(host) || /^\[[0-9a-f:]+\]$/i.test(host));

const isWebStampKey = (key: string) =>
  key === "web search" || (key.startsWith("web:") && isWebHost(key.slice("web:".length)));

const isWebReadItem = (read: OutsideReadItem) =>
  read.k === "web" &&
  read.id === undefined &&
  read.own === undefined &&
  (read.host === undefined || isWebHost(read.host));

/** Exact check that a stored outside-read stamp records only web reads (search or page). */
export const isWebOnlyStamp = (stamp: string): boolean => {
  const tab = stamp.indexOf(READABLE);
  const key = tab < 0 ? stamp : stamp.slice(0, tab);
  if (!isWebStampKey(key)) return false;
  if (tab < 0) return true;
  try {
    const stored: unknown = JSON.parse(stamp.slice(tab + 1));
    if (
      typeof stored !== "object" ||
      stored === null ||
      !Array.isArray((stored as { r?: unknown }).r)
    )
      return false;
    const rawReads = (stored as { r: ReadonlyArray<unknown> }).r;
    if (rawReads.length === 0) return false;
    return rawReads.every((raw) => {
      const clean = cleanRead(raw);
      return clean !== undefined && isWebReadItem(clean);
    });
  } catch {
    return false;
  }
};

/**
 * Whether a stamp records nothing but `connectionId`'s own tool listing (names, descriptions,
 * schemas; never a tool's result): every read stored, none dropped past the cap.
 */
export const isOnlyToolListingOf = (stamp: string, connectionId: string): boolean => {
  const tab = stamp.indexOf(READABLE);
  if (tab < 0 || stampKey(stamp) !== connectionId) return false;
  try {
    const stored: unknown = JSON.parse(stamp.slice(tab + 1));
    if (
      typeof stored !== "object" ||
      stored === null ||
      !Array.isArray((stored as { r?: unknown }).r)
    )
      return false;
    const raw = (stored as { r: ReadonlyArray<unknown> }).r;
    if (raw.length === 0 || raw.length >= READS_MAX) return false;
    return raw.every((one) => {
      const read = cleanRead(one);
      return (
        read !== undefined &&
        read.k === "service" &&
        read.id === connectionId &&
        read.own === undefined &&
        read.tool === undefined
      );
    });
  } catch {
    return false;
  }
};

export type OutsideMark = {
  readonly turn: Pick<Turn, "orgId" | "wakeupId">;
  readonly source: string;
  readonly reads: ReadonlyArray<OutsideReadItem> | undefined;
  readonly scope: "wakeup" | "wakeup-and-events";
};
/** Set while a read tool runs on a reader (`mcp/readTools.ts`), which writes these after it. */
export const heldOutsideMarks = Context.Reference<Array<OutsideMark> | undefined>(
  "t3/avalon/lead/OutsideContent/heldOutsideMarks",
  { defaultValue: () => undefined },
);

/**
 * Marks the turn outside-read, before the outside text reaches it. The events it claimed carry
 * the stamp too, so a retry that requeues them starts marked. `source` is a key or a whole stamp.
 */
export const markOutside = Effect.fn("AvalonOutsideContent.mark")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  source: string,
  /** What was read; the source's own reads when left out. */
  reads?: ReadonlyArray<OutsideReadItem>,
  scope: "wakeup" | "wakeup-and-events" = "wakeup-and-events",
) {
  const held = yield* heldOutsideMarks;
  if (held !== undefined) {
    held.push({ turn: { orgId: turn.orgId, wakeupId: turn.wakeupId }, source, reads, scope });
    return;
  }
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  yield* Effect.gen(function* () {
    const before = yield* outsideStamp(turn);
    // The first read keeps the key; each later one is named once more, while the list stays short.
    const stamp = outsideSource(before === undefined ? source : stampKey(before), [
      ...(before === undefined ? [] : stampReads(before)),
      ...(reads ?? stampReads(source)),
    ]);
    yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
      VALUES (${turn.orgId}, ${turn.wakeupId}, ${at}, ${stamp})
      ON CONFLICT (org_id, wakeup_id) DO UPDATE SET source = excluded.source`;
    if (scope === "wakeup-and-events")
      yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
        SELECT org_id, event_id, ${stamp} FROM avalon_events
        WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}
        ON CONFLICT (org_id, event_id) DO UPDATE SET outside_from = excluded.outside_from`;
  }).pipe(sql.withTransaction);
});

export const inheritSession = Effect.fn("AvalonOutsideContent.inheritSession")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: string;
  readonly fromWakeupIds: ReadonlyArray<string>;
  /** False: a carried turn of the same chat is stamped only for what it reads itself. */
  readonly outside?: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const wakeupId of input.fromWakeupIds) {
        const stamp =
          input.outside === false
            ? undefined
            : yield* outsideStamp({ orgId: input.orgId, wakeupId });
        if (stamp !== undefined) yield* markOutside(input, stamp, undefined, "wakeup");
        if (yield* turnSensitive(input.orgId, wakeupId)) yield* sensitiveShown(input);
      }
    }),
  );
});

/** The stamp for text a person's coding agent wrote through its key, by the key's name. */
export const codingAgentSource = (name: string) => `${CODING_AGENT_SOURCE}${name}`;

/**
 * The turn is shown what a person's coding agent wrote: outside-read and sensitive-shown at once,
 * so the two marks never differ. Before the text reaches the turn.
 */
export const codingAgentTextShown = Effect.fn("AvalonOutsideContent.codingAgentTextShown")(
  function* (turn: Pick<Turn, "orgId" | "wakeupId">, source: string) {
    const sql = yield* SqlClient.SqlClient;
    yield* Effect.all([markOutside(turn, source), sensitiveShown(turn)], { discard: true }).pipe(
      sql.withTransaction,
    );
  },
);

/** An event an outside-read turn made carries its stamp; a retry or a requeue keeps it. */
export const stampEvent = Effect.fn("AvalonOutsideContent.stampEvent")(function* (
  orgId: AvalonOrgId,
  eventId: string,
  source: string | undefined,
) {
  if (source === undefined) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    VALUES (${orgId}, ${eventId}, ${source}) ON CONFLICT (org_id, event_id) DO NOTHING`;
});

const eventIdsJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
/** `stampEvent` for many events that came the same way, such as every row of an import. */
export const stampEvents = Effect.fn("AvalonOutsideContent.stampEvents")(function* (
  orgId: AvalonOrgId,
  eventIds: ReadonlyArray<string>,
  source: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    SELECT ${orgId}, value, ${source} FROM json_each(${eventIdsJson(eventIds)}) WHERE true
    ON CONFLICT (org_id, event_id) DO NOTHING`;
});

/** Where an entry's change stores its turn's stamp (`AvalonRecords.logChange`). */
export const changeStampKey = (recordId: string, seq: number) => `record-change:${recordId}:${seq}`;

/** The stamp stored under `key`: an event's, or a question's an outside-read turn asked. */
export const storedStamp = Effect.fn("AvalonOutsideContent.storedStamp")(function* (
  orgId: AvalonOrgId,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ source: string }>`SELECT outside_from AS source
    FROM avalon_event_outside WHERE org_id = ${orgId} AND event_id = ${key}`;
  return row?.source;
});

/**
 * The outside-read stamp of the turn that posted `messageId`, only if that turn was already marked
 * when it posted the message (`avalon_wakeup_outside_reads.read_at <= created_at`; `markOutside`
 * preserves the first `read_at`).
 */
export const messageOutsideStamp = Effect.fn("AvalonOutsideContent.messageOutsideStamp")(function* (
  orgId: AvalonOrgId,
  messageId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    createdAt: string;
    readAt: number;
    source: string;
  }>`SELECT m.created_at AS "createdAt", r.read_at AS "readAt", r.source
    FROM avalon_messages m
    JOIN avalon_wakeup_outside_reads r
      ON r.org_id = m.org_id
      AND r.wakeup_id = COALESCE(m.posting_wakeup_id, m.source_wakeup_id)
    WHERE m.org_id = ${orgId} AND m.message_id = ${messageId}
    LIMIT 1`;
  if (row === undefined) return undefined;
  const postedAt = Date.parse(row.createdAt);
  return Number.isFinite(postedAt) && row.readAt <= postedAt ? row.source : undefined;
});

/** Whether a stored message says anything from outside: written after an outside read, or pasted in. */
export const saysOutside = Effect.fn("AvalonOutsideContent.saysOutside")(function* (
  orgId: AvalonOrgId,
  message: { readonly messageId: string; readonly body: string },
) {
  if (pastedPart(message.body.split(/\r?\n/)) !== undefined) return true;
  for (const key of [
    noticeKey(message.messageId),
    `${KEY_MESSAGE_SOURCE_PREFIX}${message.messageId}`,
  ])
    if (yield* storedStamp(orgId, key)) return true;
  return (yield* messageOutsideStamp(orgId, message.messageId)) !== undefined;
});

/** The outside-read stamp of a legacy `avalon_questions` row: its own stamp, else its card's turn. */
export const questionOutsideStamp = Effect.fn("AvalonOutsideContent.questionOutsideStamp")(
  function* (orgId: AvalonOrgId, questionId: string) {
    const stamped = yield* storedStamp(orgId, questionId);
    if (stamped !== undefined) return stamped;
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ messageId: string | null }>`SELECT w.message_id AS "messageId"
    FROM avalon_questions q
    JOIN avalon_widgets w ON w.org_id = q.org_id AND w.widget_id = q.widget_id
    WHERE q.org_id = ${orgId} AND q.question_id = ${questionId} LIMIT 1`;
    return row?.messageId == null ? undefined : yield* messageOutsideStamp(orgId, row.messageId);
  },
);

/** Where a schedule or deferral keeps the stamp that applied when it was made. */
const itemSourceKey = (itemId: string) => `memory-item:${itemId}`;

/**
 * Keeps the stamp the making turn had when it made a schedule or deferral ('' for none), so a
 * read after it is never its source. A retry keeps the first; a replacement writes its own.
 */
export const snapshotSource = Effect.fn("AvalonOutsideContent.snapshotSource")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  itemId: string,
  replaced = false,
  explicitStamp?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const stamp = explicitStamp ?? (yield* outsideStamp(turn)) ?? "";
  yield* replaced
    ? sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
        VALUES (${turn.orgId}, ${itemSourceKey(itemId)}, ${stamp})
        ON CONFLICT (org_id, event_id) DO UPDATE SET outside_from = excluded.outside_from`
    : sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
        VALUES (${turn.orgId}, ${itemSourceKey(itemId)}, ${stamp})
        ON CONFLICT (org_id, event_id) DO NOTHING`;
});

/** Its person read all of the item on a card and tapped: its words are theirs from then on. */
export const clearItemSource = Effect.fn("AvalonOutsideContent.clearItemSource")(function* (
  orgId: AvalonOrgId,
  itemId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    VALUES (${orgId}, ${itemSourceKey(itemId)}, '')
    ON CONFLICT (org_id, event_id) DO UPDATE SET outside_from = ''`;
  yield* recordOutsideLabels(orgId, [{ itemId, outsideSource: null }]);
});

/**
 * The stamp a schedule or deferral was made under: its own snapshot, or for one made before
 * snapshots, the stamp of the event that asked for it.
 */
export const itemSource = Effect.fn("AvalonOutsideContent.itemSource")(function* (
  orgId: AvalonOrgId,
  itemId: string,
  sourceEvent: string | undefined,
) {
  const snapshot = yield* storedStamp(orgId, itemSourceKey(itemId));
  if (snapshot !== undefined) return snapshot === "" ? undefined : snapshot;
  return sourceEvent === undefined ? undefined : yield* storedStamp(orgId, sourceEvent);
});

/**
 * The stamp of each item a chase quotes, by item id: the read it was made after (`itemSource`),
 * or its label. Two reads however many items.
 */
export const chasedItemStamps = Effect.fn("AvalonOutsideContent.chasedItemStamps")(function* (
  orgId: AvalonOrgId,
  items: ReadonlyArray<{ readonly id: string; readonly sourceEvent: string | undefined }>,
) {
  const stamps = new Map<string, string | undefined>();
  if (items.length === 0) return stamps;
  const sql = yield* SqlClient.SqlClient;
  const keys = new Set(
    items.flatMap((item) =>
      item.sourceEvent === undefined
        ? [itemSourceKey(item.id)]
        : [itemSourceKey(item.id), item.sourceEvent],
    ),
  );
  const stored = new Map(
    (yield* sql<{ key: string; source: string }>`SELECT event_id AS key, outside_from AS source
      FROM avalon_event_outside WHERE org_id = ${orgId} AND event_id IN ${sql.in([...keys])}`).map(
      (row) => [row.key, row.source],
    ),
  );
  const labels = new Map(
    (yield* sql<{ id: string; source: string }>`SELECT item_id AS id, outside_source AS source
      FROM avalon_memory_labels
      WHERE org_id = ${orgId} AND item_id IN ${sql.in([...new Set(items.map((item) => item.id))])}
        AND outside_source IS NOT NULL`).map((row) => [row.id, row.source]),
  );
  for (const { id, sourceEvent } of items) {
    const snapshot = stored.get(itemSourceKey(id));
    const made =
      snapshot !== undefined
        ? snapshot === ""
          ? undefined
          : snapshot
        : sourceEvent === undefined
          ? undefined
          : stored.get(sourceEvent);
    stamps.set(id, made ?? labels.get(id));
  }
  return stamps;
});

/** An item's title as a chase quotes it: its addresses masked when it was made after a read. */
export const chaseTitle = Effect.fn("AvalonOutsideContent.chaseTitle")(function* (
  orgId: AvalonOrgId,
  item: {
    readonly id: string;
    readonly title: string;
    readonly source_event?: string | undefined;
  },
) {
  const stamps = yield* chasedItemStamps(orgId, [{ id: item.id, sourceEvent: item.source_event }]);
  return standingTitle(item.title, stamps.get(item.id) !== undefined);
});

const noticeKey = (messageId: string) => `notice-outside:${messageId}`;

/** Keeps on a notice Avalon posts the stamps of the items it quotes (`chatMessagesShown`). */
export const stampNotice = Effect.fn("AvalonOutsideContent.stampNotice")(function* (
  orgId: AvalonOrgId,
  messageId: string,
  stamps: ReadonlyArray<string>,
) {
  const [first] = stamps;
  if (first === undefined) return;
  const stamp = outsideSource(stampKey(first), stamps.flatMap(stampReads));
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    VALUES (${orgId}, ${noticeKey(messageId)}, ${stamp})
    ON CONFLICT (org_id, event_id) DO UPDATE SET outside_from = excluded.outside_from`;
});

/**
 * Marks the turn for chat messages a tool shows it (`avalon_chat_search`, `avalon_chat_read`): one a turn
 * wrote after an outside read, a coding agent's key message, a notice, or a pasted mail or chat.
 * Each such message's label by id, as `docs_search` and `memory_search` give theirs.
 */
export const chatMessagesShown = Effect.fn("AvalonOutsideContent.chatMessagesShown")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  messageIds: ReadonlyArray<string>,
  reader?: string,
  /** The agent's own posts here don't mark: this chat's carried session holds them unmarked too. */
  own?: { readonly agentId: AvalonAgentId; readonly chatId: AvalonChatId },
) {
  const labels = new Map<string, string>();
  if (messageIds.length === 0) return labels;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    messageId: string;
    body: string;
    posted: string | null;
    key: string | null;
    notice: string | null;
  }>`SELECT m.message_id AS "messageId", m.body,
      ${
        own === undefined
          ? sql``
          : sql`CASE WHEN m.chat_id = ${own.chatId} AND m.author_agent_id = ${own.agentId}
        THEN NULL ELSE`
      }
      (SELECT r.source FROM avalon_wakeup_outside_reads r
        WHERE r.org_id = m.org_id AND r.wakeup_id = m.posting_wakeup_id)
      ${own === undefined ? sql`` : sql`END`} AS posted,
      (SELECT o.outside_from FROM avalon_event_outside o WHERE o.org_id = m.org_id
        AND o.event_id = ${KEY_MESSAGE_SOURCE_PREFIX} || m.message_id AND o.outside_from <> '') AS "key",
      (SELECT o.outside_from FROM avalon_event_outside o WHERE o.org_id = m.org_id
        AND o.event_id = ${noticeKey("")} || m.message_id) AS notice
    FROM avalon_messages m WHERE m.org_id = ${turn.orgId} AND m.message_id IN ${sql.in(messageIds)}`;
  const keyed = new Set<string>();
  const marks = new Set<string>();
  for (const row of rows) {
    if (row.key !== null) keyed.add(row.key);
    const others = [
      row.posted,
      row.notice,
      pastedPart(row.body.split(/\r?\n/))?.stamp ?? null,
    ].filter((stamp) => stamp !== null);
    for (const stamp of others) marks.add(stamp);
    const stamps = row.key === null ? others : [row.key, ...others];
    if (stamps.length > 0)
      labels.set(
        row.messageId,
        joinRenderedSources(stamps.map((stamp) => renderSource(stamp, false, reader))),
      );
  }
  for (const stamp of keyed) yield* codingAgentTextShown(turn, stamp);
  for (const stamp of marks) yield* markOutside(turn, stamp, undefined, "wakeup");
  return labels;
});

/**
 * A turn starts outside-read when it shows outside text itself, or when an event it shows, or the
 * event a reminder it shows was asked in, carries a stamp. Run before the prompt is sent; a failure stops the prompt.
 * Returns the stamp it took from an event, the read this turn follows; none for what it shows.
 */
export const inheritOutside = Effect.fn("AvalonOutsideContent.inherit")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: string;
  readonly eventIds: ReadonlyArray<string>;
  /** The prompt itself shows outside text, such as a check-in's mail lines, from here. */
  readonly shows?: string | undefined;
  /** What it shows, such as the check-in's first mail by sender and subject. */
  readonly showsReads?: ReadonlyArray<OutsideReadItem> | undefined;
  /** Schedules and deferrals it runs, each with the stamp it was made under (`itemSource`). */
  readonly items?: ReadonlyArray<{ readonly itemId: string; readonly sourceEvent?: string }>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const events =
    input.eventIds.length === 0
      ? []
      : yield* sql<{ source: string }>`SELECT event_id, outside_from AS source
          FROM avalon_event_outside WHERE org_id = ${input.orgId}
            AND event_id IN ${sql.in(input.eventIds)} AND outside_from <> ''
          UNION ALL
          SELECT e.event_id, origin.outside_from AS source FROM avalon_events e
          JOIN avalon_event_outside origin ON origin.org_id = e.org_id
            AND origin.event_id = ${KEY_MESSAGE_SOURCE_PREFIX} || json_extract(e.json, '$.messageId')
          WHERE e.org_id = ${input.orgId} AND e.tag = 'chat.message'
            AND e.event_id IN ${sql.in(input.eventIds)} AND origin.outside_from <> ''
            AND NOT EXISTS (SELECT 1 FROM avalon_event_outside stamp
              WHERE stamp.org_id = e.org_id AND stamp.event_id = e.event_id AND stamp.outside_from <> '')
          ORDER BY event_id`;
  const stamps = events.map((row) => row.source);
  for (const item of input.items ?? []) {
    const stamp = yield* itemSource(input.orgId, item.itemId, item.sourceEvent);
    if (stamp !== undefined) stamps.push(stamp);
  }
  const reads = stamps.flatMap((stamp) => stampReads(stamp));
  for (const stamp of yield* pastedIn(input.orgId, input.eventIds))
    yield* markOutside(input, stamp, undefined, "wakeup");
  // What a person's coding agent wrote is shown as such, whatever else came in beside it.
  const fromCodingAgent = stamps.some((stamp) => stampKey(stamp).startsWith(CODING_AGENT_SOURCE));
  if (input.shows !== undefined) {
    // The events' own stamps ride with what the prompt shows, so a mixed wake keeps them.
    yield* markOutside(input, input.shows, [
      ...(input.showsReads ?? stampReads(input.shows)),
      ...reads,
    ]);
    if (fromCodingAgent) yield* sensitiveShown(input);
  }
  const first = stamps[0];
  if (first === undefined) return undefined;
  // Every event's reads, so a turn woken by two passed-on requests names both.
  const source = outsideSource(first, reads);
  if (input.shows === undefined)
    yield* fromCodingAgent ? codingAgentTextShown(input, source) : markOutside(input, source);
  yield* stampEvent(input.orgId, followsKey(input.wakeupId), source);
  return source;
});

const followsKey = (wakeupId: string) => `follows:${wakeupId}`;
/** Whether the turn started from an outside read it did not make itself (`inheritOutside`). */
export const followsOutsideRead = Effect.fn("AvalonOutsideContent.followsOutsideRead")(function* (
  orgId: AvalonOrgId,
  wakeupId: string,
) {
  return (yield* storedStamp(orgId, followsKey(wakeupId))) !== undefined;
});

const PAGES_TURNS = 200;
const URL_TOKEN = /(?:^|[\s([<>"'`“‘«*_~])(https?:\/\/[^\s<>'"`“”‘’»]+)/gi;
const BARE_DOMAIN_TOKEN =
  /(?:^|[\s([<>"'`“‘«*_~])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{1,5})?(?:[/?#][^\s<>'"`“”‘’»]*)?)/gi;
const HTML_URL_ATTR = /\b(?:href|src|poster)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi;
const TRAILING_PUNCT = new Set(".,;:!?'\"`”’»>*");
const OPENER_OF: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/** Drops trailing punctuation and each closer with no opener left, counting brackets once. */
const stripTrailing = (raw: string) => {
  const count = new Map<string, number>();
  for (const char of raw) if ("()[]{}".includes(char)) count.set(char, (count.get(char) ?? 0) + 1);
  let end = raw.length;
  while (end > 0) {
    const last = raw[end - 1]!;
    const opener = OPENER_OF[last];
    if (TRAILING_PUNCT.has(last)) end -= 1;
    else if (opener !== undefined && count.get(last)! > (count.get(opener) ?? 0)) {
      count.set(last, count.get(last)! - 1);
      end -= 1;
    } else break;
  }
  return raw.slice(0, end);
};

const decodeHrefEntities = (raw: string) =>
  raw.includes("&")
    ? raw.replace(/&(?:amp|#38|#x26);/gi, "&").replace(/&(?:lt|gt|quot|apos|#39);/gi, (entity) => {
        switch (entity.toLowerCase()) {
          case "&lt;":
            return "<";
          case "&gt;":
            return ">";
          case "&quot;":
            return '"';
          default:
            return "'";
        }
      })
    : raw;

const parseWebAddress = (
  raw: string,
): { readonly key: string; readonly canonical: string } | undefined => {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  url.hash = "";
  const canonical = url.href;
  if (url.pathname.length > 1 && url.pathname.endsWith("/"))
    url.pathname = url.pathname.slice(0, -1);
  return { key: url.href, canonical };
};

/**
 * Canonical web address key for exact-token matching: lowercase scheme/host and default port via
 * `URL`, fragment stripped, and at most one trailing slash removed from a non-root path.
 */
export const normalizeWebAddress = (raw: string): string | undefined => parseWebAddress(raw)?.key;

/**
 * Extracts canonical http(s) URL tokens from text (and optionally HTML `href` values), deduped by
 * `normalizeWebAddress` while preserving the source's trailing slash for fetching.
 * Naturally bounded by the already-bounded size of the text read; no link-count cap.
 */
export const extractWebLinks = (
  text: string,
  options?: { readonly htmlHref?: boolean },
): ReadonlyArray<string> => canonicalLinks(linkTokens(text, options?.htmlHref === true));

const canonicalLinks = (tokens: ReadonlyArray<string>) => {
  const found = new Map<string, string>();
  for (const token of tokens) {
    const parsed = parseWebAddress(token);
    if (parsed !== undefined && !found.has(parsed.key)) found.set(parsed.key, parsed.canonical);
  }
  return [...found.values()];
};

const linkTokens = (text: string, htmlHref: boolean) => {
  const source =
    htmlHref && /\b(?:href|src|poster)\s*=/i.test(text)
      ? text.replace(HTML_URL_ATTR, (whole, doubleQ?: string, singleQ?: string, bare?: string) => {
          const href = decodeHrefEntities((doubleQ ?? singleQ ?? bare ?? "").trim());
          return /^https?:\/\//i.test(href) ? ` ${href} ` : whole;
        })
      : text;
  return Array.from(source.matchAll(URL_TOKEN), (match) => stripTrailing(match[1]!));
};

/**
 * Extracts schemeless domains (and optional path/query) typed without `https://`, skipping email
 * addresses (`user@host`) and returning canonical `https://` URLs deduped by `normalizeWebAddress`.
 */
const extractBareDomains = (text: string): ReadonlyArray<string> =>
  canonicalLinks(bareTokens(text));

const bareTokens = (text: string) => {
  const tokens: Array<string> = [];
  for (const match of text.matchAll(BARE_DOMAIN_TOKEN)) {
    const full = match[0]!;
    const token = match[1]!;
    const afterIndex = match.index + full.length;
    const after = text[afterIndex];
    if (after === "@" || (after !== undefined && /[a-z0-9_-]/i.test(after))) continue;
    if (after === ".") {
      const next = text[afterIndex + 1];
      if (next !== undefined && /[a-z0-9_-]/i.test(next)) continue;
    }
    tokens.push(`https://${stripTrailing(token)}`);
  }
  return tokens;
};

/** The addresses `text` names as the opening check reads them: links, HTML `href`s and bare domains. */
const addressesIn = (text: string) => ({
  links: extractWebLinks(text, { htmlHref: true }),
  bare: extractBareDomains(text),
});

/** A host as the URL parser opens it, so `a.example.` and `a.example` are one host. */
export const webHostKey = (host: string) => {
  let end = host.length;
  while (host[end - 1] === ".") end -= 1;
  return host.slice(0, end);
};

/**
 * Every host an address in `text` has, as `matchWebAddressInText` reads them (`webHostKey`): it
 * finds nothing for a host not in this set, so a caller may skip that text.
 */
export const addressHostsIn = (text: string): ReadonlySet<string> => {
  const { links, bare } = addressesIn(text);
  return new Set(
    [...links, ...bare].flatMap((link) => {
      const host = URL.parse(link)?.hostname;
      return host === undefined || host === "" ? [] : [webHostKey(host)];
    }),
  );
};

const matchWebAddressInText = (
  text: string,
  host: string,
  wantedKey: string,
  wantedProtocol: string,
  allowBare: boolean,
): string | undefined => {
  if (!text.toLowerCase().includes(host)) return undefined;
  const { links, bare } = addressesIn(text);
  for (const link of links) {
    if (normalizeWebAddress(link) === wantedKey) return link;
  }
  if (allowBare) {
    for (const link of bare) {
      if (normalizeWebAddress(link) === wantedKey) return link;
      if (wantedProtocol === "http:") {
        const asHttp = `http://${link.slice("https://".length)}`;
        if (normalizeWebAddress(asHttp) === wantedKey) return asHttp;
      }
    }
  }
  return undefined;
};

/** Per wake-up, `normalizeWebAddress` -> canonical recorded URL it read: newest 200 turns. */
const pagesSeen = new Map<string, Map<string, string>>();
const turnKey = (turn: Pick<Turn, "orgId" | "wakeupId">) => `${turn.orgId} ${turn.wakeupId}`;

const PAGE_CONTINUES_PER_TURN = 200;
type StoredPageContinue = {
  readonly pages: ReadonlySet<string>;
  readonly position: string;
};
/** Per wake-up, server-issued `web_page` continuation tokens bound to their exact page address. */
const pageContinues = new Map<string, Map<string, StoredPageContinue>>();

const mintPageContinueToken = () => {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

/** Stores a server-issued continuation position for `addresses` in `turn` and returns its opaque token. */
export const issuePageContinue = (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  addresses: ReadonlyArray<string>,
  position: string,
) =>
  Effect.sync(() => {
    const key = turnKey(turn);
    const tokens = pageContinues.get(key) ?? new Map<string, StoredPageContinue>();
    pageContinues.delete(key);
    pageContinues.set(key, tokens);
    const pages = new Set<string>();
    for (const address of addresses) {
      const normalized = normalizeWebAddress(stripWebFragment(address.trim()));
      if (normalized !== undefined) pages.add(normalized);
    }
    const token = mintPageContinueToken();
    tokens.set(token, { pages, position });
    for (const oldToken of tokens.keys()) {
      if (tokens.size <= PAGE_CONTINUES_PER_TURN) break;
      tokens.delete(oldToken);
    }
    for (const oldTurn of pageContinues.keys()) {
      if (pageContinues.size <= PAGES_TURNS) break;
      pageContinues.delete(oldTurn);
    }
    return token;
  });

/** Looks up a server-issued continuation token for `address` in `turn`; undefined if unknown or foreign. */
export const resolvePageContinue = (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  address: string,
  token: string,
) =>
  Effect.sync(() => {
    const normalized = normalizeWebAddress(stripWebFragment(address.trim()));
    if (normalized === undefined) return undefined;
    const entry = pageContinues.get(turnKey(turn))?.get(token.trim());
    return entry !== undefined && entry.pages.has(normalized) ? entry.position : undefined;
  });

/** Pages the turn read, and the links they gave, which it may open after outside text. */
export const rememberPages = (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  addresses: ReadonlyArray<string>,
) =>
  Effect.sync(() => {
    const key = turnKey(turn);
    const seen = pagesSeen.get(key) ?? new Map<string, string>();
    pagesSeen.delete(key);
    pagesSeen.set(key, seen);
    for (const address of addresses) {
      const parsed = parseWebAddress(address);
      if (parsed !== undefined && !seen.has(parsed.key)) seen.set(parsed.key, parsed.canonical);
    }
    for (const old of pagesSeen.keys()) {
      if (pagesSeen.size <= PAGES_TURNS) break;
      pagesSeen.delete(old);
    }
  });

/** Extracts links from outside text shown to `turn` and stores them as seen. */
export const rememberTextLinks = (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  texts: ReadonlyArray<string | null | undefined>,
) =>
  Effect.suspend(() => {
    const found: Array<string> = [];
    for (const text of texts) {
      if (text === null || text === undefined || text === "") continue;
      for (const link of extractWebLinks(text, { htmlHref: true })) found.push(link);
    }
    return found.length === 0 ? Effect.void : rememberPages(turn, found);
  });

/** The recorded canonical URL if this turn read it or saw it linked, else undefined. */
const seenPageOf = (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  address: string,
): string | undefined => {
  const page = normalizeWebAddress(address);
  return page === undefined ? undefined : pagesSeen.get(turnKey(turn))?.get(page);
};

const unquote = (line: string) => line.replace(/^[ \t]*(?:>[ \t]*)+/, "");
// CommonMark: a backtick fence's info string cannot contain a backtick.
const FENCE_LINE = /^[ \t]*(`{3,}(?![^`]*`)|~{3,})/;

// Unquoted, unbolded, with French `De :` spacing and no-break spaces read as plain ones.
const unwrapHeaderLine = (line: string) =>
  unquote(line)
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(/^([^:：\r\n]{1,30}?)[ \t]+([:：])/, "$1$2")
    .replace(/^(\*{1,2}|_{1,2})([^:*_：\r\n]+)\1[ \t]*([:：])/, "$2$3")
    .replace(/^(\*{1,2}|_{1,2})([^:*_：\r\n]+[:：])[ \t]*\1/, "$2");

const FORWARDED_DIVIDER =
  /^[ \t]*-{2,}[ \t]*(?:original message|forwarded message|begin forwarded message|weitergeleitete nachricht|urspr(?:ü|u)ngliche nachricht|message transf(?:é|e)r(?:é|e)|message d['’]origine|mensaje reenviado|mensaje original|mensagem encaminhada|mensagem original|przekazana wiadomo(?:ś|s)(?:ć|c)|wiadomo(?:ś|s)(?:ć|c) oryginalna|vidarebefordrat meddelande|ursprungligt meddelande|пересланное сообщение|исходное сообщение|転送(?:された)?メッセージ|元のメッセージ|转发的邮件|轉寄的郵件|原始[邮郵]件|전달된 메(?:일|시지)|원본 메시지)[ \t]*-*[ \t]*$/i;
const FORWARDED_INTRO =
  /^[ \t]*(?:(?:begin[ \t]+)?forwarded message|weitergeleitete nachricht|(?:d(?:é|e)but du )?message (?:transf(?:é|e)r(?:é|e)|r(?:é|e)exp(?:é|e)di(?:é|e))|mensaje reenviado|mensagem encaminhada|przekazana wiadomo(?:ś|s)(?:ć|c)|vidarebefordrat meddelande|пересланное сообщение|転送(?:された)?メッセージ|转发的邮件|轉寄的郵件|전달된 메(?:일|시지))[:：][ \t]*$/i;

// Common mail header names across the app's 11 languages (en, de, es, fr, ja, ko, pl, pt-BR, ru, sv, zh).
const HEADER_FROM =
  /^(?:from|von|de|od|från|от|от кого|差出人|送信者|发件人|寄件[人者]|보낸\s*사람|발신자)(?::(?:[ \t]|$)|：)/i;
const HEADER_TO =
  /^(?:to|an|para|à|do|till|кому|宛先|收件[人者]|받는\s*사람|수신자)(?::(?:[ \t]|$)|：)/i;
const HEADER_SUBJECT =
  /^(?:subject|betreff|asunto|objet|assunto|temat|ämne|тема|件名|主[题旨]|제목)(?::(?:[ \t]|$)|：)/i;
const HEADER_DATE =
  /^(?:date|sent|datum|gesendet|fecha|enviado(?:\s+(?:el|em))?|envoyé(?:\s+le)?|data|wysłano|skickat|дата|отправлено|日時|日付|送信日時|日期|发送时间|傳送時間|寄件日期|날짜|보낸\s*날짜)(?::(?:[ \t]|$)|：)/i;
const HEADER_REPLY_TO =
  /^(?:reply-to|antworten an|répondre à|responder a|ответить)(?::(?:[ \t]|$)|：)/i;
const HEADER_EXTRA = /^(?:cc|bcc|kopie|cco|dw|udw|копия|kopia|抄送|密送|참조)(?::(?:[ \t]|$)|：)/i;

// An `On … wrote:` line, read in one pass: its opener, then the language's verb, before the colon
// that ends the line. No `.` in a pattern spans a line break, so neither does the line between.
const ON_START = /^[ \t]*(on|am|le|el|em|den)\b/i;
const ON_VERB: Readonly<Record<string, RegExp>> = {
  am: /\bschrieb\b/gi,
  le: /\ba\s+écrit\b/gi,
  // `\b` never holds after `ó`.
  el: /\bescribió(?![\p{L}\p{N}_])/giu,
  em: /\bescreveu\b/gi,
  den: /\bskrev\b/gi,
};
// pl, ru, ja, zh and ko put the verb last; a date or address on the line tells it from prose.
const VERB_LAST =
  /(?<=[^])(?:napisał\(a\)|napisała|napisał|пишет|написал(?:а)?|書きました|写道|寫道|작성)$/iu;
const WROTE_VERB = /wrote|schrieb|a\s+écrit|escribió|escreveu|skrev/gi;
const LINE_BREAK = /[\n\r\u2028\u2029]/g;

/** Where the `:` or `：` that ends `line` (spaces and tabs after it aside) is, else -1. */
const endingColon = (line: string) => {
  let end = line.length;
  while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end -= 1;
  return end > 0 && (line[end - 1] === ":" || line[end - 1] === "：") ? end - 1 : -1;
};
/** The first and last line break in `line` from `start` up to `end`, or none. */
const breaksBetween = (line: string, start: number, end: number) => {
  let first = Infinity;
  let last = -1;
  LINE_BREAK.lastIndex = start;
  for (let found = LINE_BREAK.exec(line); found !== null && found.index < end;) {
    first = Math.min(first, found.index);
    last = found.index;
    found = LINE_BREAK.exec(line);
  }
  return { first, last };
};
/** Whether `verb` starts after `start` and ends by `end`, with every break from `start` inside it. */
const verbSpanning = (line: string, verb: RegExp, start: number, end: number) => {
  const breaks = breaksBetween(line, start, end);
  verb.lastIndex = start + 1;
  for (let found = verb.exec(line); found !== null && found.index <= breaks.first;) {
    const after = found.index + found[0].length;
    if (after > end) return false;
    if (after > breaks.last) return true;
    found = verb.exec(line);
  }
  return false;
};
const isOnWroteLine = (line: string) => {
  const colon = endingColon(line);
  const opener = ON_START.exec(line);
  if (colon < 0 || opener === null) return false;
  const word = opener[1]!.toLowerCase();
  const from = opener[0].length;
  if (word !== "on") return verbSpanning(line, ON_VERB[word]!, from, colon);
  const verb = colon - "wrote".length;
  return (
    verb > from &&
    line.slice(verb, colon).toLowerCase() === "wrote" &&
    !/\w/.test(line[verb - 1]!) &&
    breaksBetween(line, from, colon).last < 0
  );
};
const isWroteLineVerbLast = (line: string) => {
  const colon = endingColon(line);
  if (colon < 0 || /[\r\n]/.test(line) || !/[\d@]/.test(line)) return false;
  let end = colon;
  while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end -= 1;
  return VERB_LAST.test(line.slice(0, end));
};
const isWroteEnd = (line: string) => {
  const colon = endingColon(line);
  if (colon < 0) return false;
  let stop = colon - 1;
  while (stop >= 0 && !":：\r\n".includes(line[stop]!)) stop -= 1;
  WROTE_VERB.lastIndex = 0;
  for (let found = WROTE_VERB.exec(line); found !== null; found = WROTE_VERB.exec(line)) {
    const after = found.index + found[0].length;
    if (after > colon) return false;
    if (after > stop) return true;
  }
  return false;
};

export const stripWebFragment = (address: string) => {
  const hash = address.indexOf("#");
  return hash < 0 ? address : address.slice(0, hash);
};

const mailHeaderKind = (
  line: string,
): "from" | "to" | "subject" | "date" | "reply-to" | "extra" | undefined => {
  const unwrapped = unwrapHeaderLine(line);
  if (HEADER_FROM.test(unwrapped)) return "from";
  if (HEADER_DATE.test(unwrapped)) return "date";
  if (HEADER_REPLY_TO.test(unwrapped)) return "reply-to";
  if (HEADER_TO.test(unwrapped)) return "to";
  if (HEADER_SUBJECT.test(unwrapped)) return "subject";
  if (HEADER_EXTRA.test(unwrapped)) return "extra";
  return undefined;
};

const HEADER_BIT = { from: 1, to: 2, subject: 4, date: 8, "reply-to": 16, extra: 0 } as const;
const STRONG_HEADERS = HEADER_BIT.from | HEADER_BIT.date | HEADER_BIT["reply-to"];

/** For each line of a message, whether a block of mail headers starts there. */
const mailHeaderBlockStarts = (lines: ReadonlyArray<string>) => {
  const kinds = lines.map(mailHeaderKind);
  const blank = lines.map((line) => unquote(line).trim() === "");
  // The headers met reading on from each line, after a header line or after one blank line: a
  // block ends at a line that is no header or at a second blank one. Built backwards in one pass.
  const afterHeader = new Uint8Array(lines.length + 1);
  const afterBlank = new Uint8Array(lines.length + 1);
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const kind = kinds[at];
    if (blank[at]) afterHeader[at] = afterBlank[at + 1]!;
    else if (kind !== undefined)
      afterHeader[at] = afterBlank[at] = HEADER_BIT[kind] | afterHeader[at + 1]!;
  }
  return (start: number) => {
    const first = kinds[start];
    if (first === undefined || first === "extra") return false;
    // A From: line that begins a block is mail: the message's first line, or after a blank line or a
    // `---` separator. A forwarded banner before it already starts the pasted part on its own.
    if (first === "from" && (start === 0 || /^(?:-{3,})?$/.test(unquote(lines[start - 1]!).trim())))
      return true;
    // Otherwise require at least two distinct headers (allowing blank lines between them) with at
    // least one strong header (`date`/`sent`/`reply-to`), so a plain `To:`/`Subject:` draft stays clean.
    const met = HEADER_BIT[first] | afterHeader[start + 1]!;
    return (met & STRONG_HEADERS) !== 0 && (met & (met - 1)) !== 0;
  };
};

const isOnWroteAt = (lines: ReadonlyArray<string>, start: number): boolean => {
  const line = unquote(lines[start]!);
  if (isOnWroteLine(line) || isWroteLineVerbLast(line)) return true;
  const next = lines[start + 1] === undefined ? undefined : unquote(lines[start + 1]!);
  return next !== undefined && ON_START.test(line) && next.trim() !== "" && isWroteEnd(next);
};

const PASTED_MAIL = outsideSource("pasted-mail", [{ k: "mail" }]);
const PASTED_CHAT = outsideSource("pasted-chat", [{ k: "pasted-chat" }]);

// Bracketed dated exports, comma-dated WhatsApp exports, Telegram headers and dividers taint at once.
// Comma-less dated lines, time-only and name-and-time headers, colon-less Teams headers and Slack
// pairs need a second speaker header or prior typed text so single-block reminders/notes stay typed.
const CHAT_DIVIDER =
  /^(?:[-–—]{2,}\s*)?(?:forwarded|copied) from [\p{L}\p{N}#@][\p{L}\p{N}._&@#-]{0,60}(?: [\p{L}\p{N}._&@#-]{1,60}){0,2}[:：]?(?:\s+[-–—]{2,})?$/iu;
const CHAT_FULL_DATE = /\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}/.source;
const CHAT_SHORT_DATE = /\d{1,2}[/.-]\d{1,2}/.source;
const CHAT_REL_DAY = /(?:today|yesterday)/.source;
const CHAT_DATE = String.raw`${CHAT_FULL_DATE},?\s+`;
const CHAT_DATE_COMMA = String.raw`${CHAT_FULL_DATE},\s+`;
const TEAMS_DATE = String.raw`(?:${CHAT_FULL_DATE}|${CHAT_SHORT_DATE}|${CHAT_REL_DAY}),?\s+`;
const CHAT_TIME = /\d{1,2}:\d{2}(?::\d{2})?(?: ?(?:[ap]m|[ap]\. ?m\.))?(?![A-Za-z0-9])/.source;
const SPEAKER = /[^\s:[\]][^:[\]]{0,99}/.source;
const CHAT_NAME =
  /[\p{L}\p{N}@+][\p{L}\p{N}._'’()&+,-]{0,40}(?:[ \t]+[\p{L}\p{N}._'’()&+,-]{1,40}){0,5}/u.source;
const DATED_CHAT = new RegExp(
  String.raw`^(?:\[${TEAMS_DATE}${CHAT_TIME}\]\s+${SPEAKER}:|${CHAT_DATE_COMMA}${CHAT_TIME}\s+[-–]\s+${SPEAKER}:|${SPEAKER},\s+\[${CHAT_DATE}${CHAT_TIME}\](?:\s*:)?$)`,
  "iu",
);
const TEAMS_COLONLESS = new RegExp(
  String.raw`^\[${TEAMS_DATE}${CHAT_TIME}\]\s+${CHAT_NAME}$`,
  "iu",
);
const TIMED_CHAT = new RegExp(
  String.raw`^(?:${CHAT_DATE}${CHAT_TIME}\s+[-–]\s+${SPEAKER}:|\[${CHAT_TIME}\]\s+${SPEAKER}:|${SPEAKER}\s+\[${CHAT_TIME}\](?:\s*:|$))`,
  "i",
);
const SLACK_SPEAKER = new RegExp(String.raw`^${CHAT_NAME}$`, "u");
const SLACK_TIME_LINE = new RegExp(String.raw`^(?:${CHAT_REL_DAY}\s+at\s+)?${CHAT_TIME}$`, "i");
// Copied Slack messages part the name from the time by two spaces or a tab; a typed line uses one.
const NAME_TIME_LINE = new RegExp(
  String.raw`^${CHAT_NAME}(?:[ ]{2,}|[ ]*\t)[ \t]*(?:${CHAT_REL_DAY}\s+at\s+)?${CHAT_TIME}$`,
  "iu",
);
const normalizeChatLine = (line: string) =>
  unwrapHeaderLine(line)
    .replace(/\p{Bidi_Control}/gu, "")
    .replace(/[\u00a0\u202f]/g, " ");

/** Whether a fence opened on a line has its closing line further down. */
const closingFences = (lines: ReadonlyArray<string>) => {
  const after = Array.from<{ readonly "`": number; readonly "~": number }>({
    length: lines.length,
  });
  let longest = { "`": 0, "~": 0 };
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    after[i] = longest;
    const bare = FENCE_LINE.exec(lines[i]!)?.[1];
    if (bare === undefined || lines[i]!.trim() !== bare) continue;
    longest = {
      "`": bare[0] === "`" ? Math.max(longest["`"], bare.length) : longest["`"],
      "~": bare[0] === "~" ? Math.max(longest["~"], bare.length) : longest["~"],
    };
  }
  return (at: number, mark: string) => after[at]![mark[0] as "`" | "~"] >= mark.length;
};

/** A name and time header with words under it: a typed list of times has another one there. */
const isNameTimeHeader = (chat: string, lines: ReadonlyArray<string>, at: number) => {
  const isHeader = (line: string) => line.length <= 120 && NAME_TIME_LINE.test(line);
  if (!isHeader(chat)) return false;
  const under = lines.slice(at + 1, at + 4).find((line) => line.trim() !== "");
  return under !== undefined && !isHeader(normalizeChatLine(under));
};

const pastedPart = (lines: ReadonlyArray<string>) => {
  const startsMailHeaders = mailHeaderBlockStarts(lines);
  const fenceCloses = closingFences(lines);
  let timed: number | undefined;
  let seenTyped = false;
  let fence: { readonly char: string; readonly length: number } | undefined;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fence !== undefined) {
      const close = FENCE_LINE.exec(line)?.[1];
      if (
        close !== undefined &&
        close[0] === fence.char &&
        close.length >= fence.length &&
        line.trim() === close
      )
        fence = undefined;
      continue;
    }
    const open = FENCE_LINE.exec(line)?.[1];
    if (open !== undefined && fenceCloses(i, open)) {
      timed = undefined;
      seenTyped = true;
      fence = { char: open[0]!, length: open.length };
      continue;
    }
    const stripped = unwrapHeaderLine(line);
    if (
      FORWARDED_DIVIDER.test(stripped) ||
      FORWARDED_INTRO.test(stripped) ||
      startsMailHeaders(i) ||
      isOnWroteAt(lines, i)
    ) {
      return { start: i, stamp: PASTED_MAIL };
    }
    const chat = stripped.replace(/\p{Bidi_Control}/gu, "").replace(/[\u00a0\u202f]/g, " ");
    if (CHAT_DIVIDER.test(chat) && i + 1 < lines.length) return { start: i, stamp: PASTED_CHAT };
    if (DATED_CHAT.test(chat)) return { start: timed ?? i, stamp: PASTED_CHAT };
    const isSlackPair =
      chat.length <= 64 &&
      i + 2 < lines.length &&
      SLACK_SPEAKER.test(chat) &&
      SLACK_TIME_LINE.test(normalizeChatLine(lines[i + 1]!));
    if (isSlackPair || TEAMS_COLONLESS.test(chat)) {
      if (timed !== undefined) return { start: timed, stamp: PASTED_CHAT };
      if (seenTyped) return { start: i, stamp: PASTED_CHAT };
      timed = i;
      if (isSlackPair) i += 1;
      continue;
    }
    if (TIMED_CHAT.test(chat) || isNameTimeHeader(chat, lines, i)) {
      if (timed !== undefined) return { start: timed, stamp: PASTED_CHAT };
      timed = i;
      continue;
    }
    if (!seenTyped && timed === undefined && chat !== "") seenTyped = true;
  }
  return undefined;
};

export const splitTypedText = (body: string) => {
  const lines = body.split(/\r?\n/);
  const pasted = pastedPart(lines);
  return {
    typedText: lines.slice(0, pasted?.start).join("\n"),
    quotedText: pasted ? lines.slice(pasted.start).map(unquote).join("\n") : "",
    hasQuoted: pasted !== undefined,
  };
};

// Fixed-width tests on whitespace-split tokens keep this linear on any input.
const OWN_SPLIT = /[\s,;:()<>"'[\]]+/u;
const OWN_MARK = /@|[\p{L}\p{N}]\.[\p{L}\p{N}]|\d{3}/u;
const OWN_WORD = /[\p{L}\p{N}]{4,}/gu;
const stem = (word: string) => word.slice(0, 5);
/**
 * Whether wording an agent wrote is the person's own ask, not an idea from text it read: every
 * address, host and number in it is one they typed, and at least `share` of its words are theirs
 * (by their first five letters, so "summary" covers "summarise").
 */
export const askedInOwnWords = (typed: string, texts: ReadonlyArray<string>, share = 1 / 2) => {
  const said = typed.toLowerCase();
  const asked = texts.join("\n").toLowerCase();
  const marks = asked
    .split(OWN_SPLIT)
    .map((token) => {
      let end = token.length;
      while (end > 0 && ".!?-".includes(token[end - 1]!)) end -= 1;
      return token.slice(0, end);
    })
    .filter((token) => OWN_MARK.test(token));
  if (marks.some((mark) => !said.includes(mark))) return false;
  const theirs = new Set((said.match(OWN_WORD) ?? []).map(stem));
  const words = (asked.match(OWN_WORD) ?? []).map(stem);
  return words.filter((word) => theirs.has(word)).length >= words.length * share;
};

const EACH_WORD = /[\p{L}\p{M}\p{N}]+/gu;
/** Words that ask for nothing by themselves, so an agent may put them around what was agreed. */
const AROUND = new Set(
  "a an and are at by can could for hello hi in is it just of on please remind the this to you your"
    .split(" ")
    .map(stem),
);
const TURNS_ROUND = ["no", "not", "never", "without"];
const everyWord = (text: string) =>
  (
    text
      .toLowerCase()
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/n't\b|\bcannot\b/g, " not")
      .replace(/'s\b/g, "")
      .match(EACH_WORD) ?? []
  ).map((word) => (word.length < 4 || /\p{N}/u.test(word) ? word : stem(word)));
/**
 * Whether a text for someone else says only what a person agreed to: no word, name or number of its
 * own, however short, and no "not" left out. Anything else waits for their tap.
 */
export const saysOnly = (agreed: string, text: string) => {
  const theirs = new Set(everyWord(agreed));
  const words = everyWord(text);
  return (
    words.length > 0 &&
    words.every((word) => theirs.has(word) || AROUND.has(word)) &&
    TURNS_ROUND.every((word) => !theirs.has(word) || words.includes(word)) &&
    askedInOwnWords(agreed, [text])
  );
};

const pastedIn = Effect.fnUntraced(function* (orgId: AvalonOrgId, eventIds: ReadonlyArray<string>) {
  const stamps = new Set<string>();
  if (eventIds.length === 0) return stamps;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string }>`SELECT m.body FROM avalon_events e
    JOIN avalon_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
    WHERE e.org_id = ${orgId} AND e.event_id IN ${sql.in(eventIds)} AND e.tag = 'chat.message'`;
  for (const row of rows) {
    const pasted = pastedPart(row.body.split(/\r?\n/));
    if (pasted) stamps.add(pasted.stamp);
  }
  return stamps;
});

// Mark before handing out even a path: the provider may open it without a file tool. Audio too: a
// company chat's own microphone only types words, so an audio file is always one from elsewhere.
export const markChatAttachments = Effect.fn("AvalonOutsideContent.markChatAttachments")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  files: ReadonlyArray<AvalonAttachment>,
) {
  if (files.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const ids = [...new Set(files.map((file) => file.id))];
  // Forwarded, relayed or sent through a key, a file is someone else's.
  const senders = yield* sql<{ personId: string; sent: number }>`SELECT
      m.author_person_id AS "personId", COUNT(*) AS sent
    FROM avalon_message_attachments a
    JOIN avalon_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id
    WHERE a.org_id = ${turn.orgId} AND a.attachment_id IN ${sql.in(ids)}
      AND m.author_person_id IS NOT NULL AND m.relay_json IS NULL
      AND ${sql.literal(typedSql("m"))}
    GROUP BY m.author_person_id`;
  const [one] = senders;
  const own = senders.length === 1 && one!.sent === ids.length ? { own: one!.personId } : {};
  yield* markOutside(turn, "attachment", [{ k: "attachment", ...own }], "wakeup");
});

/** The files that came with an owner's or co-owner's own message in this turn, by id. */
export const filesSentHere = Effect.fn("AvalonOutsideContent.filesSentHere")(function* (
  turn: Turn,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT a.attachment_id AS id FROM avalon_events e
    JOIN avalon_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
    JOIN avalon_message_attachments a ON a.org_id = m.org_id AND a.message_id = m.message_id
    JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'chat.message'
      AND m.status = 'posted' AND m.relay_json IS NULL AND p.removed_at IS NULL
      AND ${sql.literal(typedSql("m"))} AND ${sql.literal(isOwnerLevelSql("p"))}
    ORDER BY a.attachment_id`;
  return new Set(rows.map((row) => row.id));
});

/** Chat messages that woke this turn, split into the person's own text and any pasted mail or chat. */
const wakingMessages = Effect.fnUntraced(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ messageId: string; body: string; typed: number }>`SELECT
      m.message_id AS "messageId", m.body,
      CASE WHEN ${typedBy(sql, "m", sql.literal("json_extract(e.json, '$.provenance.personId')"), sql.literal("json_extract(e.json, '$.chatId')"))}
        AND m.kind = 'text' THEN 1 ELSE 0 END AS typed
    FROM avalon_events e
    JOIN avalon_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'chat.message'`;
  return rows.map((row) => ({
    messageId: row.messageId,
    ...splitTypedText(row.body),
    typed: row.typed === 1,
  }));
});

const typedMatch = (
  messages: ReadonlyArray<{ readonly typed: boolean; readonly typedText: string }>,
  matchText: (text: string, allowBare: boolean) => string | undefined,
): string | undefined => {
  for (const message of messages) {
    if (!message.typed) continue;
    const found = matchText(message.typedText, true);
    if (found !== undefined) return found;
  }
  return undefined;
};

type WebAddressDecision =
  | { readonly _tag: "open"; readonly url: string; readonly matched: boolean }
  | { readonly _tag: "refused" };

/**
 * Shared address rule for fetching a web page (`web_page`, Claude `WebFetch`, ACP `fetch`).
 * Once the turn is outside-read (a tool read it, or pasted mail woke it: `inheritOutside`),
 * an address opens if a person typed or pasted it (including a bare domain), this turn read or was
 * shown it verbatim, or it appears verbatim in company material this turn can read.
 */
export const webAddressForFetch = Effect.fn("AvalonOutsideContent.webAddressForFetch")(function* (
  turn: Turn,
  address: string,
  options?: {
    readonly outside?: boolean;
    readonly seenScope?: Pick<Turn, "orgId" | "wakeupId"> | undefined;
    /** Leaves out what the turn read or was shown: no person chose a link outside text holds. */
    readonly seen?: false;
  },
): Effect.fn.Return<WebAddressDecision, SqlError, SqlClient.SqlClient> {
  const clean = stripWebFragment(address.trim());
  const seenPage = (scope: Pick<Turn, "orgId" | "wakeupId">, page: string) =>
    options?.seen === false ? undefined : seenPageOf(scope, page);
  const seen =
    (options?.seenScope === undefined ? undefined : seenPage(options.seenScope, clean)) ??
    seenPage(turn, clean);
  if (seen !== undefined) return { _tag: "open", url: seen, matched: true };
  const outside = options?.outside ?? (yield* outsideRead(turn));
  if (outside) {
    const messages = yield* wakingMessages(turn);
    const quotedTexts = messages
      .filter((message) => message.typed && message.hasQuoted)
      .map((message) => message.quotedText);
    if (quotedTexts.length > 0) yield* rememberTextLinks(turn, quotedTexts);
    const parsed = parseWebAddress(clean);
    if (parsed === undefined) return { _tag: "refused" };
    const wantedUrl = new URL(parsed.key);
    const host = wantedUrl.hostname.toLowerCase();
    const matchText = (text: string, allowBare: boolean) =>
      matchWebAddressInText(text, host, parsed.key, wantedUrl.protocol, allowBare);
    const matched =
      typedMatch(messages, matchText) ??
      (options?.seenScope === undefined ? undefined : seenPage(options.seenScope, clean)) ??
      seenPage(turn, clean) ??
      (yield* Effect.promise(() => import("./storedWebAddresses.ts")).pipe(
        Effect.flatMap(({ findStoredWebAddress }) =>
          findStoredWebAddress(
            turn,
            { host, matchText, splitMessage: splitTypedText },
            new Set(messages.map((message) => message.messageId)),
          ),
        ),
      ));
    return matched === undefined
      ? { _tag: "refused" }
      : { _tag: "open", url: matched, matched: true };
  }
  return { _tag: "open", url: clean, matched: false };
});

/**
 * What a shared turn may still call once it read a repo (`avalon_github_read` marks it): reading,
 * and answering in the chat the turn answers. Nothing here carries text to another person or
 * chat, writes what someone else sees, starts work, or posts to GitHub but the asked review.
 */
const REPO_READ_TOOLS: ReadonlySet<string> = new Set([
  // Only to the chat the turn answers (`SharedTools` inTurnChat).
  "avalon_chat_post",
  "avalon_ask",
  // An emoji on a message there; no text.
  "avalon_react",
  // Numbers the agent writes, drawn in the turn's own chat.
  "avalon_chart",
  // Reads only, into this turn.
  "avalon_github_read",
  "avalon_chat_read",
  "avalon_leads",
  "avalon_computer",
  "people_read",
  "memory_search",
  "memory_read",
  "space_map",
  "space_find",
  "pulse_read",
  "doc_read",
  "docs_search",
  "doc_history",
  // Only the review someone asked for, on its pull request, whose repo is all the reader reads then.
  "avalon_github_diff",
  "avalon_github_review",
  "avalon_github_comment",
]);

/** The refusal for `name` once the turn read a repo for someone, or undefined. */
export const repoReadRefusal = Effect.fn("AvalonOutsideContent.repoRead")(
  function* (turn: Pick<Turn, "orgId" | "wakeupId">, name: string) {
    const stamp = yield* outsideStamp(turn);
    const read =
      stamp === undefined ? undefined : stampReads(stamp).find((one) => one.k === "repo");
    if (read?.k !== "repo" || REPO_READ_TOOLS.has(name)) return undefined;
    return REPO_READ_REFUSAL(read.for);
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon repo-read check failed; refusing", { cause }).pipe(
      Effect.as<string | undefined>(REPO_READ_REFUSAL(undefined)),
    ),
  ),
);

/** Whether `name` may run with these arguments once the turn has read outside text. */
export const outsideToolAllowed = Effect.fn("AvalonOutsideContent.allowed")(
  function* (turn: Turn, name: string, args: unknown) {
    if (!(yield* outsideRead(turn))) return true;
    const policy: OutsideToolPolicy | undefined = Object.hasOwn(OUTSIDE_TOOLS, name)
      ? OUTSIDE_TOOLS[name as keyof typeof OUTSIDE_TOOLS]
      : undefined;
    if (policy === undefined || policy === "refused") return false;
    if (policy === "allowed") return true;
    return yield* policy(turn, args);
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon outside-content check failed; refusing", { cause }).pipe(
      Effect.as(false),
    ),
  ),
);

const LEADING_HEADING = /^#{1,6}[ \t]+/;
const MIN_UNIT_WORD_CHARS = 5;
const DIGIT_RUN = /\d{3,}/;

const normalizeOutsideText = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

const stripHeadingMarker = (line: string) => line.trim().replace(LEADING_HEADING, "");

const isMeaningfulUnit = (normalized: string) =>
  normalized.length > 0 &&
  ((normalized.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= MIN_UNIT_WORD_CHARS ||
    DIGIT_RUN.test(normalized));

const outsideTextUnits = (text: string): ReadonlyArray<string> => {
  const units = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const normalized = normalizeOutsideText(stripHeadingMarker(line));
    if (isMeaningfulUnit(normalized)) units.add(normalized);
  }
  for (const paragraph of text.split(/\r?\n\s*\r?\n+/)) {
    const cleaned = paragraph.split(/\r?\n/).map(stripHeadingMarker).join(" ");
    const normalized = normalizeOutsideText(cleaned);
    if (isMeaningfulUnit(normalized)) units.add(normalized);
  }
  return [...units];
};

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

// Each run of word characters fenced by two marks, so a plain substring search finds a unit only
// where it starts and ends on a word edge, as the unit check needs.
const fencedWords = (text: string) => {
  let out = "";
  let inWord = false;
  for (let at = 0; at < text.length; at += 1) {
    const word = isWordChar(text[at]);
    if (word !== inWord) out += word ? "\u0000" : "\u0001";
    out += text[at];
    inWord = word;
  }
  return inWord ? `${out}\u0001` : out;
};

/** Whether any of `needles` occurs in any of `hays`, in time linear in their lengths (Aho-Corasick). */
const containsAny = (hays: Iterable<string>, needles: Iterable<string>) => {
  const words = [...new Set(needles)].filter((word) => word !== "");
  if (words.length === 0) return false;
  const nodes = words.reduce((sum, word) => sum + word.length, 1);
  // A node's first child is kept inline; any further child is in `more`.
  const firstUnit = new Int32Array(nodes).fill(-1);
  const firstChild = new Int32Array(nodes);
  const more = new Map<number, number>();
  const parent = new Int32Array(nodes);
  const unitOf = new Int32Array(nodes);
  const ends = new Uint8Array(nodes);
  const fail = new Int32Array(nodes);
  const childOf = (node: number, unit: number) =>
    firstUnit[node] === unit ? firstChild[node]! : (more.get(node * 0x10000 + unit) ?? -1);
  let size = 1;
  const at = new Int32Array(words.length);
  // Built a level at a time, so each node's id is above every shallower node's.
  for (let depth = 0, live = words.map((_, i) => i); live.length > 0; depth += 1) {
    const longer: Array<number> = [];
    for (const i of live) {
      const from = at[i]!;
      const unit = words[i]!.charCodeAt(depth);
      let node = childOf(from, unit);
      if (node === -1) {
        node = size;
        size += 1;
        parent[node] = from;
        unitOf[node] = unit;
        if (firstUnit[from] === -1) {
          firstUnit[from] = unit;
          firstChild[from] = node;
        } else more.set(from * 0x10000 + unit, node);
      }
      at[i] = node;
      if (depth + 1 < words[i]!.length) longer.push(i);
      else ends[node] = 1;
    }
    live = longer;
  }
  const step = (from: number, unit: number) => {
    let node = from;
    let next = childOf(node, unit);
    while (next === -1 && node !== 0) {
      node = fail[node]!;
      next = childOf(node, unit);
    }
    return next === -1 ? 0 : next;
  };
  for (let node = 1; node < size; node += 1) {
    if (parent[node] !== 0) fail[node] = step(fail[parent[node]!]!, unitOf[node]!);
    ends[node] = ends[node]! | ends[fail[node]!]!;
  }
  for (const hay of hays) {
    let node = 0;
    for (let i = 0; i < hay.length; i += 1) {
      node = step(node, hay.charCodeAt(i));
      if (ends[node] === 1) return true;
    }
  }
  return false;
};

/**
 * Whether any substantive line or paragraph of previously stamped text survives in the new value(s)
 * after stripping leading `#` markers, collapsing whitespace, and lowercasing (units need >= 5 word
 * chars or a 3+ digit run). Shared across memory, records, project notes, and docs on agent writes.
 */
export const stampedTextSurvives = (
  stamped: string | ReadonlyArray<string>,
  next: string | ReadonlyArray<string>,
): boolean => {
  const stampedList = typeof stamped === "string" ? [stamped] : stamped;
  const nextList = typeof next === "string" ? [next] : next;
  const nextNormalized = nextList.map(normalizeOutsideText).filter((value) => value.length > 0);
  if (nextNormalized.length === 0) return false;
  return (
    containsAny(
      nextNormalized.map(fencedWords),
      stampedList.flatMap(outsideTextUnits).map(fencedWords),
    ) || markedHostSurvives(stampedList, nextList)
  );
};

// Survival reads more than opening does: keeping a mark it needn't costs a label, never an open.
// Entities and defanged forms are undone, and a host is read after any character, `//host` too.
const looseText = (text: string) =>
  text
    .replace(/&#(\d+);?|&#x([0-9a-f]+);?|&(colon|sol|period|amp);/gi, (whole, dec, hex, named) => {
      const code =
        dec === undefined ? (hex === undefined ? undefined : parseInt(hex, 16)) : Number(dec);
      if (code !== undefined) return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      return { colon: ":", sol: "/", period: ".", amp: "&" }[String(named).toLowerCase()] ?? whole;
    })
    .replace(/\bh(?:xx|\*\*)p(s?)/gi, "http$1")
    .replace(/[[({]\s*(?:\.|dot)\s*[\])}]/gi, ".")
    .replace(/\[:\]/g, ":")
    .toLowerCase();
const LOOSE_HOST = /\/\/([^\s/?#\\"'<>|()[\]{},;`]+)(?:\s([a-z0-9-]+(?:\.[a-z0-9-]+)*))?/g;
const LOOSE_RUN = /[a-z0-9.-]+/g;
const LOOSE_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LOOSE_TOP = /^[a-z]{2,63}$/;
/** Bare hosts in loose text: in each run of host characters, whole labels up to the last all-letter one. */
const looseBareHosts = (loose: string) => {
  const hosts: Array<string> = [];
  for (const [run] of loose.matchAll(LOOSE_RUN)) {
    const labels = run.split(".");
    let start = 0;
    let top = -1;
    for (let at = 0; at <= labels.length; at += 1) {
      if (at < labels.length && LOOSE_LABEL.test(labels[at]!)) {
        if (at > start && LOOSE_TOP.test(labels[at]!)) top = at;
        continue;
      }
      if (top > start) hosts.push(labels.slice(start, top + 1).join("."));
      start = at + 1;
      top = -1;
    }
  }
  return hosts;
};
const looseHost = (token: string) => {
  const host = token.slice(token.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  const parsed = URL.parse(`https://${host}`)?.hostname;
  return [host, ...(parsed === undefined ? [] : [parsed])]
    .map(webHostKey)
    .filter((one) => one !== "");
};
/** The hosts marked text names, read loosely: `addressHostsIn` and every host-like spelling. */
const markedHostsIn = (text: string) => {
  const loose = looseText(text);
  const hosts = new Set(addressHostsIn(text));
  for (const match of loose.matchAll(LOOSE_HOST)) {
    for (const host of looseHost(match[1]!)) hosts.add(host);
    // A host split by one space or line break, as a wrapped line leaves it.
    if (match[2] !== undefined) for (const host of looseHost(match[1]! + match[2])) hosts.add(host);
  }
  for (const host of looseBareHosts(loose)) hosts.add(webHostKey(host));
  return hosts;
};

const squashed = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
// What a person tidying a host takes out: entities nothing here decodes, the word "dot", and
// `%XX` escapes. Tags such as `<wbr>` too, but only in a second reading: a host may sit inside a
// tag, an autolink, or prose between a stray `<` and `>`.
const HTML_TAG = /<(?:\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?|![^<>]*)>/gi;
const tidiedText = (text: string) =>
  looseText(text)
    .replace(/&[a-z][a-z0-9]*;|\bdot\b/g, "")
    .replace(/(?:%[0-9a-f]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
/** The host of an address as written: after the scheme and any user, before the path and port. */
const writtenHost = (token: string) => {
  const rest = token.replace(/^[a-z]+:[/\\]*/i, "");
  const authority = rest.slice(0, rest.search(/[/?#\\]|$/));
  return authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
};
/** Each host the opening check opens in `text`, as written, as parsed and in Unicode, `squashed`. */
const openedHostSpellings = (text: string) => {
  const spellings = new Set<string>();
  for (const token of [...linkTokens(text, true), ...bareTokens(text)]) {
    const host = parseWebAddress(token) === undefined ? "" : (URL.parse(token)?.hostname ?? "");
    if (host === "") continue;
    for (const one of [writtenHost(token), host, NodeURL.domainToUnicode(host)])
      spellings.add(squashed(one));
  }
  spellings.delete("");
  return spellings;
};

/**
 * Whether a person's edit of marked text keeps the mark (docs, records, notes, files): an address
 * the opening check reads in the new text has its host's letters and digits in the marked text, or
 * a host the marked text named (`markedHostsIn`) is still in the new text, however it is reworded.
 */
export const markedHostSurvives = (
  stamped: string | ReadonlyArray<string>,
  next: string | ReadonlyArray<string>,
): boolean => {
  const nextText = typeof next === "string" ? next : next.join("\n");
  const stampedList = typeof stamped === "string" ? [stamped] : stamped;
  const marked = stampedList.flatMap((source) => [
    squashed(source),
    squashed(tidiedText(source)),
    squashed(tidiedText(source.replace(HTML_TAG, ""))),
    // And with anything between `<` and `>` gone, tag-shaped or not: `host<1>.example`.
    squashed(tidiedText(source.replace(/<[^<>]*>/g, ""))),
  ]);
  if (containsAny(marked, openedHostSpellings(nextText))) return true;
  const nextHosts = addressHostsIn(nextText);
  const hosts = stampedList.flatMap((source) => [...markedHostsIn(source)]);
  return hosts.some((host) => nextHosts.has(host)) || containsAny([looseText(nextText)], hosts);
};

/**
 * The one definition of a person's own direct hand edit across memory, records, project notes, and
 * docs: a person acting in the app without a coding-agent key.
 */
export const isDirectPersonHandEdit = (actorKind: string, throughKey: boolean): boolean =>
  actorKind === "person" && !throughKey;

/**
 * Renders an item's outside-source label for an agent, records that the agent saw this labelled
 * item (so later edits cannot erase the label), and marks the reading turn outside-read so the
 * mark follows the text to every reader.
 */
export const renderLabelledForAgent = Effect.fn("AvalonOutsideContent.renderLabelledForAgent")(
  function* (input: {
    readonly turn: Pick<Turn, "orgId" | "agentId" | "wakeupId">;
    readonly kind: LabelledItemKind;
    readonly id: string;
    readonly stamp: string;
    readonly detailed: boolean;
    readonly reader?: string | undefined;
  }) {
    yield* markLabelledRead(input.turn, input.kind, input.id);
    yield* markOutside(input.turn, input.stamp, undefined, "wakeup");
    return renderSource(input.stamp, input.detailed, input.reader);
  },
);

/** What a standing prompt section shows for a web address in a title written after an outside read. */
export const ADDRESS_IN_TITLE = "[address: open the item to see it]";
const NUMERIC_PART = "(?:0x[0-9a-f]*|\\d+)";
// The URL parser reads a backslash as a slash in a web address. A port masks the rest of its word.
const PATH_OR_PORT = "(?:(?::\\d+|[/?#\\\\])\\S*)";
// Host and scheme words start only where a run of their characters starts, and that run may hold
// empty or hyphen-edged labels, so each run is read once: linear in the title.
const TITLE_ADDRESS = new RegExp(
  [
    "(?<![a-z0-9+.-])[a-z0-9+.-]+:\\/\\/\\S*",
    "\\b(?:data|mailto):\\S+",
    `\\[[0-9a-f.]*:[0-9a-f:.]*\\]${PATH_OR_PORT}?`,
    `(?<![\\p{L}\\p{M}\\p{N}\\p{S}.-])\\.*(?:[\\p{L}\\p{M}\\p{N}\\p{S}-]+\\.+)+\\p{L}[\\p{L}\\p{M}\\p{N}-]*[\\p{L}\\p{M}\\p{N}]\\.?${PATH_OR_PORT}?`,
    // IPv4 as the URL parser reads it: four numbers in any base, a hex number with a path or
    // port, or one big decimal (2130706433) or octal number with a path or port. Shorter
    // decimals stay prices.
    `\\b${NUMERIC_PART}(?:\\.${NUMERIC_PART}){3}\\b\\.?${PATH_OR_PORT}?`,
    `\\b(?=(?:[x0-9a-f]*\\.){0,2}0x)(?:${NUMERIC_PART}\\.){0,2}${NUMERIC_PART}\\.?${PATH_OR_PORT}`,
    `\\b(?:\\d{8,10}|0[0-7]{10,12})\\.?${PATH_OR_PORT}`,
  ].join("|"),
  "giu",
);
// The URL parser folds a host by NFKC, composing a letter with its combining marks, and reads
// these as the dot between labels (UTS #46); it decodes `%XX` in a host and drops ignorable
// characters. The copy does the same, each of its units mapped back to the title span it came from.
const LABEL_DOT = /^[。．｡]$/u;
const PERCENT_RUN = /(?:%[0-9a-f]{2})+/iy;
// Bounded: a longer run of marks is read in pieces, so one run costs its length once.
const WITH_MARKS = /[^]\p{M}{0,30}/uy;
const IGNORED_IN_HOST = /^\p{Default_Ignorable_Code_Point}$/u;
const asHostCopy = (title: string) => {
  let copy = "";
  const from: Array<number> = [];
  const to: Array<number> = [];
  const emit = (text: string, start: number, end: number) => {
    for (const one of text.normalize("NFKC")) {
      if (IGNORED_IN_HOST.test(one)) continue;
      const out = LABEL_DOT.test(one) ? "." : one;
      copy += out;
      // One entry per UTF-16 unit, since match indexes count units, not code points.
      for (let unit = 0; unit < out.length; unit += 1) {
        from.push(start);
        to.push(end);
      }
    }
  };
  let at = 0;
  while (at < title.length) {
    PERCENT_RUN.lastIndex = at;
    const run = PERCENT_RUN.exec(title)?.[0];
    let decoded: string | undefined;
    try {
      decoded = run === undefined ? undefined : decodeURIComponent(run);
    } catch {
      decoded = undefined;
    }
    if (run !== undefined) {
      // A run that isn't UTF-8 is no host: kept as written, read once.
      if (decoded === undefined)
        for (let unit = 0; unit < run.length; unit += 1) emit(run[unit]!, at + unit, at + unit + 1);
      else emit(decoded, at, at + run.length);
      at += run.length;
      continue;
    }
    WITH_MARKS.lastIndex = at;
    const cluster = WITH_MARKS.exec(title)![0];
    emit(cluster, at, at + cluster.length);
    at += cluster.length;
  }
  return { copy, from, to };
};
/**
 * A text for a standing prompt section: whole, but when written after an outside read, each web
 * address or host-like word in it reads `ADDRESS_IN_TITLE`. The stored text is untouched.
 */
export const standingTitle = (title: string, afterOutside: boolean) => {
  if (!afterOutside) return title;
  const { copy, from, to } = asHostCopy(title);
  let shown = "";
  let done = 0;
  for (const match of copy.matchAll(TITLE_ADDRESS)) {
    shown += title.slice(done, Math.max(done, from[match.index]!)) + ADDRESS_IN_TITLE;
    done = Math.max(done, to[match.index + match[0].length - 1]!);
  }
  return shown + title.slice(done);
};

/**
 * Records read-backs for any outside-labelled docs whose titles/snippets were shown to
 * an agent in a prompt section (Playbooks, What we sell, events) or tool result.
 * Never writes `avalon_wakeup_outside_reads`, so the turn stays unmarked (0c-label only). Returns the
 * ids and keys of those records, whose titles the section shows through `standingTitle`.
 */
export const markLabelledDocsShown = Effect.fn("AvalonOutsideContent.markLabelledDocsShown")(
  function* (
    turn: Pick<Turn, "orgId" | "agentId">,
    shown: {
      readonly recordIds?: ReadonlyArray<string>;
      readonly keys?: ReadonlyArray<string>;
    },
  ) {
    const recordIds = [...new Set(shown.recordIds ?? [])];
    const keys = [...new Set(shown.keys ?? [])];
    if (recordIds.length === 0 && keys.length === 0) return new Set<string>();
    const sql = yield* SqlClient.SqlClient;
    const named = [
      ...(recordIds.length === 0 ? [] : [sql`r.record_id IN ${sql.in(recordIds)}`]),
      ...(keys.length === 0 ? [] : [sql`r.key IN ${sql.in(keys)}`]),
    ];
    const matched = yield* sql<{ recordId: string; key: string }>`
      SELECT r.record_id AS "recordId", r.key
      FROM avalon_docs r
      WHERE r.org_id = ${turn.orgId} AND ${sql.or(named)}
        AND EXISTS (
          SELECT 1 FROM avalon_doc_versions v
          WHERE v.org_id = r.org_id AND v.record_id = r.record_id
            AND v.outside_source IS NOT NULL
            AND v.version = (SELECT MAX(w.version) FROM avalon_doc_versions w
              WHERE w.org_id = v.org_id AND w.record_id = v.record_id)
        )`;
    for (const row of matched) yield* markLabelledRead(turn, "doc", row.recordId);
    return new Set(matched.flatMap((row) => [row.recordId, row.key]));
  },
);

/**
 * Whether EVERY event claimed by this agent wakeup is a person's own typed chat message (never a
 * relay, hand-off, coding-agent key send, routine, or mixed turn). Used across memory, records,
 * project notes, and docs before allowing an agent write to clear an outside-source label.
 */
export const turnAllTypedByPerson = Effect.fn("AvalonOutsideContent.turnAllTypedByPerson")(
  function* (turn: Pick<Turn, "orgId" | "wakeupId">, sourceEventId?: string, allowTap = false) {
    const sql = yield* SqlClient.SqlClient;
    const ownTyped = `${typedSql("m")} AND m.status = 'posted' AND m.relay_json IS NULL`;
    const events = yield* sql<{ eventId: string; typed: number }>`SELECT
      e.event_id AS "eventId",
      (json_extract(e.json, '$.origin') IS NULL AND EXISTS (
        SELECT 1 FROM avalon_messages m WHERE m.org_id = e.org_id
          AND m.chat_id = json_extract(e.json, '$.chatId')
          AND m.message_id = json_extract(e.json, '$.messageId')
          AND ((e.tag = 'chat.message' AND m.kind = 'text')
            OR (${allowTap ? 1 : 0} AND e.tag = 'widget.action' AND m.kind = 'widget_action'))
          AND ${sql.literal(ownTyped)}
      )) AS typed
    FROM avalon_events e
    WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId}`;
    return (
      events.length > 0 &&
      events.every((event) => event.typed === 1) &&
      (sourceEventId === undefined || events.some((event) => event.eventId === sourceEventId))
    );
  },
);

/**
 * Whether this person asked in this turn, in their own words: they typed, and whatever else woke
 * the agent with it is a tap or an answered card of theirs. Never a hand-off, rule or reminder.
 */
export const turnAskedBy = Effect.fn("AvalonOutsideContent.turnAskedBy")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* sql<{ typed: number; theirs: number }>`SELECT
      e.tag = 'chat.message' AND m.kind = 'text' AS typed,
      (e.tag IN ('chat.message', 'widget.action') AND m.message_id IS NOT NULL)
        OR (e.tag = 'deferral.due' AND EXISTS (SELECT 1 FROM avalon_asks a WHERE a.org_id = e.org_id
          AND a.agent_id = e.agent_id AND a.ask_id = json_extract(e.json, '$.subject.askId')
          AND a.ending = 'answered' AND json_extract(a.answer_json, '$.personId') = ${personId}))
        AS theirs
    FROM avalon_events e
    LEFT JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.chat_id = json_extract(e.json, '$.chatId')
      AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.author_person_id = ${personId} AND m.status = 'posted' AND m.relay_json IS NULL
      AND (m.kind = 'widget_action') = (e.tag = 'widget.action') AND ${sql.literal(typedSql("m"))}
    WHERE e.org_id = ${turn.orgId} AND e.wakeup_id = ${turn.wakeupId}
      AND json_extract(e.json, '$.origin') IS NULL
    UNION ALL SELECT 0, 0 FROM avalon_events e WHERE e.org_id = ${turn.orgId}
      AND e.wakeup_id = ${turn.wakeupId} AND json_extract(e.json, '$.origin') IS NOT NULL`;
  return events.some((one) => one.typed === 1) && events.every((one) => one.theirs === 1);
});

/**
 * The stamp a replacement of marked text is saved under (a schedule, a deferral, a numbers feed):
 * the turn's own, plus the replaced text's unless the person's own typed words replaced it and
 * none of the old wording survives (`stampedTextSurvives`). Text it can't read back keeps the mark.
 */
export const replacementStamp = Effect.fn("AvalonOutsideContent.replacementStamp")(function* (
  turn: Pick<Turn, "orgId" | "wakeupId">,
  sourceEventId: string | undefined,
  next: ReadonlyArray<string>,
  prior: { readonly stamp: string; readonly texts: ReadonlyArray<string> } | undefined,
) {
  const turnStamp = yield* outsideStamp(turn);
  if (prior === undefined) return turnStamp;
  const replacedByPerson =
    turnStamp === undefined &&
    prior.texts.some((text) => text !== "") &&
    (yield* turnAllTypedByPerson(turn, sourceEventId)) &&
    !stampedTextSurvives(
      prior.texts.filter((text) => text !== ""),
      next,
    );
  if (replacedByPerson) return undefined;
  if (turnStamp === undefined) return prior.stamp;
  return outsideSource(stampKey(turnStamp), [...stampReads(turnStamp), ...stampReads(prior.stamp)]);
});
