import type {
  AvalonAgentId,
  AvalonConnection,
  AvalonConnectionId,
  AvalonConnectionPreset,
  AvalonConnectionReach,
  AvalonConnectionState,
  AvalonConnectionTool,
  AvalonConnectionToolDefinition,
  AvalonConnectionToolMode,
  AvalonMailAddress,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
  ThreadId,
} from "@t3tools/contracts";
import { AVALON_CHOICE_CARD_TTL_MS, AvalonChatError, STORED_ID } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { turnAsker } from "../lead/Audience.ts";
import { renderSource } from "../lead/OutsideContent.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { holders, holds } from "../people/handoverRows.ts";
import { shortHash } from "../shortHash.ts";
import { cutText } from "../text.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import { sealPlans, type ConnectionNotePlan } from "../widgets/cardPlans.ts";
import {
  activeOwnerAudience,
  requiresOwnerLevelTool,
  teammateConfirmDecision,
  toolHold,
  toolMarksView,
} from "./marking.ts";
import * as Operations from "../operations/Operations.ts";

export type ConnectionRow = {
  readonly connectionId: AvalonConnectionId;
  readonly preset: AvalonConnectionPreset | null;
  readonly label: string;
  readonly kind: "remote" | "builtin";
  readonly url: string | null;
  readonly urlHost: string;
  readonly auth: "none" | "key" | "oauth";
  readonly authHeader: string | null;
  readonly reach: AvalonConnectionReach;
  readonly state: AvalonConnectionState;
  readonly accountLabel: string | null;
  /** Moves on a sign-in whose account Avalon couldn't confirm; a send card keeps the one it saw. */
  readonly signInGen: number;
  readonly note: string | null;
  readonly sendAsJson: string | null;
  readonly protocolVersion: string | null;
  readonly instructionsText: string | null;
  readonly instructionsDigest: string | null;
  readonly instructionsAcceptedText: string | null;
  readonly instructionsAcceptedDigest: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly listedAt: number | null;
  readonly lastOkAt: number | null;
  readonly lastError: string | null;
  readonly pausedAt: number | null;
  readonly removedAt: number | null;
  /** Company remote connections: 0 restricts the whole connection to owner-level asks; 1/null allows teammates. */
  readonly teammatesAllowed?: number | null;
  /** Whose own mailbox this is; null is the company's. */
  readonly personId?: string | null;
  /** A company mailbox a turn reaches for its calendar alone (`turnMailboxes`), never stored. */
  readonly calendarOnly?: true;
  /** The one host inside the owner's own network an owner allowed it to reach. */
  readonly insideHost?: string | null;
};

export type ToolRow = {
  readonly connectionId: AvalonConnectionId;
  readonly name: string;
  readonly definitionJson: string;
  readonly acceptedJson: string | null;
  readonly pinDigest: string;
  readonly acceptedDigest: string | null;
  readonly mode: AvalonConnectionToolMode;
  readonly suggestedMode: AvalonConnectionToolMode;
  readonly openWorld: number;
  readonly firstSeenAt: number;
  readonly changedAt: number | null;
  readonly acceptedAt: number | null;
  readonly removedAt: number | null;
  readonly marksJson: string | null;
  readonly ownerMarksJson: string | null;
};

/**
 * A connection's address in one spelling, for telling whether two are the same place: lower-case
 * host, no default port, no trailing slash, empty query or fragment. A different path, port or
 * non-empty query is a different place.
 */
export const addressKey = (address: string) => {
  const url = new URL(address);
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}${url.search}`;
};

/** The host (and any port but the default) a connection's address names: one vendor's servers. */
export const addressHost = (address: string) => new URL(address).host;

/** A call on a paused connection is refused, and logged, with this. */
export const pausedRefusal = (label: string) =>
  `The owner paused ${label}. Only the owner can resume it.`;
/** Single policy switch: whether teammates may reach a company remote connection at all. */
export const connectionAllowsTeammates = (
  row: Pick<ConnectionRow, "kind" | "personId" | "teammatesAllowed">,
) => row.kind === "remote" && row.personId == null && row.teammatesAllowed !== 0;

/** Only an ordinary shared tool set to Ask can go to Connections holders. Read it again on each tap and dispatch. */
export const connectionAskForHolders = Effect.fn("AvalonConnectionRows.connectionAskForHolders")(
  function* (
    orgId: AvalonOrgId,
    target: { readonly askId: string } | { readonly widgetId: string },
  ) {
    const sql = yield* SqlClient.SqlClient;
    const [tool] = yield* sql<Pick<ToolRow, "marksJson" | "ownerMarksJson" | "pinDigest">>`
    SELECT t.marks_json AS "marksJson", t.owner_marks_json AS "ownerMarksJson", t.pin_digest AS "pinDigest"
    FROM avalon_connection_asks a
    JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id
    JOIN avalon_connection_tools t ON t.org_id = a.org_id AND t.connection_id = a.connection_id
      AND t.tool_name = a.tool_name AND t.pin_digest = a.pin_digest
    WHERE a.org_id = ${orgId} AND ${"askId" in target ? sql`a.ask_id = ${target.askId}` : sql`a.widget_id = ${target.widgetId}`}
      AND c.kind = 'remote' AND c.person_id IS NULL AND c.teammates_allowed = 1
      AND c.removed_at IS NULL AND t.removed_at IS NULL AND t.mode = 'ask'`;
    return (
      tool !== undefined &&
      !teammateConfirmDecision(tool.marksJson).hold &&
      !requiresOwnerLevelTool(tool.marksJson, false, tool.ownerMarksJson, tool.pinDigest)
    );
  },
);

/** A person's own service connection, with a key or none; their other own rows are mailboxes. */
export const isOwnService = (row: ConnectionRow) => row.personId != null && row.kind === "remote";
/** Callable: on and not removed (changed tools stay callable and are re-marked). */
export const callable = (tool: ToolRow) => tool.mode !== "off" && tool.removedAt === null;
/** Changed since the owner accepted it; a tool never accepted is new, not changed. */
export const changed = (tool: ToolRow) =>
  tool.removedAt === null && tool.acceptedDigest !== null && tool.pinDigest !== tool.acceptedDigest;

const connectionColumns = (sql: SqlClient.SqlClient) => sql`connection_id AS "connectionId",
  preset, label, kind, url, url_host AS "urlHost", auth, auth_header AS "authHeader", reach,
  state, account_label AS "accountLabel", sign_in_gen AS "signInGen", note, send_as_json AS "sendAsJson",
  protocol_version AS "protocolVersion",
  instructions_text AS "instructionsText", instructions_digest AS "instructionsDigest",
  instructions_accepted_text AS "instructionsAcceptedText",
  instructions_accepted_digest AS "instructionsAcceptedDigest", created_at AS "createdAt",
  updated_at AS "updatedAt", listed_at AS "listedAt", last_ok_at AS "lastOkAt",
  last_error AS "lastError", paused_at AS "pausedAt", removed_at AS "removedAt",
  teammates_allowed AS "teammatesAllowed", person_id AS "personId", inside_host AS "insideHost"`;

const toolColumns = (sql: SqlClient.SqlClient) => sql`connection_id AS "connectionId",
  tool_name AS name, definition_json AS "definitionJson", accepted_json AS "acceptedJson",
  pin_digest AS "pinDigest", accepted_digest AS "acceptedDigest", mode,
  suggested_mode AS "suggestedMode", open_world AS "openWorld", first_seen_at AS "firstSeenAt",
  changed_at AS "changedAt", accepted_at AS "acceptedAt", removed_at AS "removedAt",
  marks_json AS "marksJson", owner_marks_json AS "ownerMarksJson"`;

/** The company's live connections; a person's own mailbox is never among them. */
export const liveConnections = Effect.fn("AvalonConnectionRows.live")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<ConnectionRow>`SELECT ${connectionColumns(sql)} FROM avalon_connections
    WHERE org_id = ${orgId} AND removed_at IS NULL AND person_id IS NULL
    ORDER BY created_at, connection_id`;
});

/** `personId`'s own live mailbox connections, oldest first. */
export const personConnections = Effect.fn("AvalonConnectionRows.person")(function* (
  orgId: AvalonOrgId,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<ConnectionRow>`SELECT ${connectionColumns(sql)} FROM avalon_connections
    WHERE org_id = ${orgId} AND removed_at IS NULL AND person_id = ${personId}
    ORDER BY created_at, connection_id`;
});

/** Every person's own live mailbox, for the owner level's Connections page: whose and which. */
export const peopleMailboxes = Effect.fn("AvalonConnectionRows.peopleMailboxes")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<ConnectionRow>`SELECT ${connectionColumns(sql)} FROM avalon_connections
    WHERE org_id = ${orgId} AND removed_at IS NULL AND person_id IS NOT NULL
    ORDER BY person_id, created_at, connection_id`;
});

export const connectionById = Effect.fn("AvalonConnectionRows.byId")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<ConnectionRow>`SELECT ${connectionColumns(sql)} FROM avalon_connections
    WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND removed_at IS NULL
    ORDER BY connection_id`;
  return row;
});

/** A connection by id, removed or not: what a card made before its removal still names. */
export const connectionEverById = Effect.fn("AvalonConnectionRows.everById")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<ConnectionRow>`SELECT ${connectionColumns(sql)} FROM avalon_connections
    WHERE org_id = ${orgId} AND connection_id = ${connectionId} ORDER BY connection_id`;
  return row;
});

export const toolsOf = Effect.fn("AvalonConnectionRows.tools")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<ToolRow>`SELECT ${toolColumns(sql)} FROM avalon_connection_tools
    WHERE org_id = ${orgId} AND connection_id = ${connectionId} ORDER BY tool_name`;
});

/**
 * The live connection an agent named: by id, else by label, account or service, ignoring case.
 * Several matches are `ambiguous`, so a guess never picks one.
 */
export const resolveConnection = Effect.fn("AvalonConnectionRows.resolve")(function* (
  orgId: AvalonOrgId,
  name: string,
) {
  return resolveAmong(yield* liveConnections(orgId), name);
});

/** `resolveConnection` among `live`: the connections a turn may use (`turnMailbox.ts`). */
export const resolveAmong = (live: ReadonlyArray<ConnectionRow>, name: string) => {
  const byId = live.find((row) => row.connectionId === name);
  if (byId !== undefined) return { _tag: "found" as const, row: byId };
  const wanted = name.trim().toLowerCase();
  const matches = live.filter(
    (row) =>
      row.label.toLowerCase() === wanted ||
      row.accountLabel?.toLowerCase() === wanted ||
      row.preset === wanted,
  );
  if (matches.length === 1) return { _tag: "found" as const, row: matches[0]! };
  return { _tag: matches.length === 0 ? ("missing" as const) : ("ambiguous" as const), live };
};

/**
 * A mail account's From addresses as last read from its mail service, default first; before they were read,
 * just the account's own address.
 */
export const sendAsOf = (
  row: Pick<ConnectionRow, "kind" | "accountLabel" | "sendAsJson">,
): ReadonlyArray<AvalonMailAddress> => {
  if (row.kind !== "builtin") return [];
  const listed: unknown = row.sendAsJson === null ? [] : JSON.parse(row.sendAsJson);
  const addresses = (Array.isArray(listed) ? listed : []).flatMap((one: unknown) => {
    const address = text(field(one, "address"));
    return address === null
      ? []
      : [{ address, name: text(field(one, "name")), isDefault: field(one, "isDefault") === true }];
  });
  if (addresses.length > 0) return addresses;
  return row.accountLabel === null
    ? []
    : [{ address: row.accountLabel, name: null, isDefault: true }];
};

const field = (value: unknown, name: string) =>
  Predicate.hasProperty(value, name) ? value[name] : undefined;
const text = (value: unknown) => (typeof value === "string" ? value : null);

const definition = (json: string | null): AvalonConnectionToolDefinition | null => {
  if (json === null) return null;
  const tool: unknown = JSON.parse(json);
  return {
    name: String(field(tool, "name")),
    title: text(field(tool, "title")),
    description: text(field(tool, "description")),
    inputSchema: field(tool, "inputSchema"),
    annotations: field(tool, "annotations") ?? null,
  };
};

export const toolView = (
  row: ToolRow,
  alwaysAsk = false,
  hideAudience = false,
): AvalonConnectionTool => {
  const marks = toolMarksView(row.marksJson, row.ownerMarksJson, row.pinDigest);
  const hold = toolHold({ ...row, alwaysAsk });
  const mustAsk =
    alwaysAsk || (marks?.source !== "code" && teammateConfirmDecision(row.marksJson).hold);
  const audienceOverride = activeOwnerAudience(row.ownerMarksJson, row.pinDigest);
  const audience = hideAudience
    ? undefined
    : requiresOwnerLevelTool(row.marksJson, false, row.ownerMarksJson, row.pinDigest)
      ? ("owner_only" as const)
      : ("teammates" as const);
  return {
    connectionId: row.connectionId,
    name: row.name,
    definition: definition(row.definitionJson)!,
    accepted: definition(row.acceptedJson),
    pinDigest: row.pinDigest,
    mode: mustAsk && row.mode === "read" ? "ask" : row.mode,
    suggestedMode: mustAsk ? "ask" : row.suggestedMode,
    ...(marks === undefined ? {} : { marks }),
    ...(hold === undefined ? {} : { hold }),
    ...(audience === undefined ? {} : { audience }),
    ...(Option.isSome(audienceOverride) && !hideAudience ? { audienceOwnerSet: true } : {}),
    ...(mustAsk ? { alwaysAsk: true } : {}),
    openWorld: row.openWorld === 1,
    changed: changed(row),
    firstSeenAt: row.firstSeenAt,
    changedAt: row.changedAt,
    acceptedAt: row.acceptedAt,
    removedAt: row.removedAt,
  };
};

export const connectionView = (
  row: ConnectionRow,
  tools: ReadonlyArray<ToolRow>,
): AvalonConnection => ({
  connectionId: row.connectionId,
  preset: row.preset,
  label: row.label,
  kind: row.kind,
  url: row.url,
  urlHost: row.urlHost,
  auth: row.auth,
  reach: row.reach,
  ...(row.kind === "remote" && row.personId == null
    ? { teammatesAllowed: row.teammatesAllowed !== 0 }
    : {}),
  ...(row.insideHost == null ? {} : { reachesInside: true as const }),
  state: row.state,
  paused: row.pausedAt !== null,
  accountLabel: row.accountLabel,
  note: row.note,
  ...(row.kind === "builtin" ? { sendAs: sendAsOf(row) } : {}),
  protocolVersion: row.protocolVersion,
  instructions: row.instructionsText,
  instructionsDigest: row.instructionsDigest,
  acceptedInstructions: row.instructionsAcceptedText,
  changedTools: tools.filter(changed).length,
  readTools: tools.filter((tool) => callable(tool) && tool.mode === "read").length,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  listedAt: row.listedAt,
  lastOkAt: row.lastOkAt,
  lastError: row.lastError,
});

const TOOL_NAME = /^[\w.-]{1,64}$/;
const PROMPT_TOOLS = 8;

/**
 * The owner-only prompt's line on what is connected: each live connection's label, account,
 * the tools agents may read with and those that act on the owner's Confirm, up to eight names
 * each. `undefined` with none.
 */
export const promptLine = Effect.fn("AvalonConnectionRows.promptLine")(function* (
  orgId: AvalonOrgId,
) {
  const rows = yield* liveConnections(orgId);
  if (rows.length === 0) return undefined;
  const parts = yield* Effect.forEach(rows, (row) =>
    toolsOf(orgId, row.connectionId).pipe(
      Effect.map((tools) => {
        const read = tools.filter((tool) => callable(tool) && tool.mode === "read");
        // Names are the server's: only plain identifiers reach the prompt unquoted.
        const names = read.map((tool) => tool.name).filter((name) => TOOL_NAME.test(name));
        const shown = names.slice(0, PROMPT_TOOLS).join(", ");
        const more = names.length > PROMPT_TOOLS ? ", …" : "";
        const account =
          row.accountLabel === null || row.accountLabel === row.label
            ? ""
            : ` ${JSON.stringify(row.accountLabel)}`;
        const aliases = sendAsOf(row)
          .map((one) => one.address)
          .filter((address) => address !== row.accountLabel);
        // The note is the owner's own words; addresses are the mail service's, as plain JSON strings.
        const who = `${JSON.stringify(row.label)}${account}${aliases.length === 0 ? "" : ` sends as ${aliases.map((one) => JSON.stringify(one)).join(", ")}`}${row.note === null ? "" : `, owner's note ${JSON.stringify(row.note)}`}`;
        const acts = tools
          .filter((tool) => callable(tool) && tool.mode === "ask")
          .map((tool) => tool.name)
          .filter((name) => TOOL_NAME.test(name));
        const confirm =
          acts.length === 0
            ? ""
            : `; with the owner's Confirm on a card: ${acts.slice(0, PROMPT_TOOLS).join(", ")}${acts.length > PROMPT_TOOLS ? ", …" : ""}`;
        return row.pausedAt !== null || row.state === "needs_sign_in" || row.state === "error"
          ? `${who} (not reachable now)`
          : `${who} (read: ${read.length} tools${read.length === 0 ? "" : `: ${shown}${more}`}${confirm})`;
      }),
    ),
  );
  return `The company's connected services (each is the company's, whatever name or address it carries), reached with avalon_connection_tools and avalon_connection_call: ${parts.join("; ")}.`;
});

type ReadAccount = { readonly account: string; readonly service: string };
/** Accounts by their mail service, in name order: "a, b (Google), c (Microsoft)". */
const byService = (accounts: ReadonlyArray<ReadAccount>) => {
  const groups = new Map<string, Array<string>>();
  for (const one of accounts)
    groups.set(one.service, [...(groups.get(one.service) ?? []), one.account]);
  return [...groups]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([service, names]) => `${names.toSorted().join(", ")} (${service})`)
    .join(", ");
};
/** The first line of a read across accounts: what it read, and the turn's other mail it did not. */
export const readLine = (read: ReadonlyArray<ReadAccount>, left: ReadonlyArray<ReadAccount>) =>
  [
    read.length === 0 ? "" : `Read: ${byService(read)}.`,
    left.length === 0
      ? ""
      : `Not read: ${byService(left)}: ${left.length === 1 ? "name it, or connection mail, to read it too." : "name one, or connection mail, to read them too."}`,
  ]
    .filter((part) => part !== "")
    .join(" ");

/**
 * Whether the ask's entry is that of a file it carries. Only then does the entry closing stop the
 * mail: a mail tied to a task by its turn goes as it would have.
 */
/**
 * Whether a proposal still waits on its Confirm card: it is open, its card is neither closed nor
 * past a day's life (a card from before asks), and the ask its card is, if any, hasn't ended or
 * expired. Every reader of "a card waits on this" asks here, not `state = 'open'` alone.
 */
export const proposalWaits = (sql: SqlClient.SqlClient, ask: string, now: number) =>
  sql`(${sql(ask)}.state = 'open'
    AND NOT EXISTS (SELECT 1 FROM avalon_widgets pw WHERE pw.org_id = ${sql(ask)}.org_id
      AND pw.widget_id = ${sql(ask)}.widget_id AND (pw.closed_at IS NOT NULL
        OR (COALESCE(CASE WHEN json_valid(pw.state_json)
            THEN json_extract(pw.state_json, '$.untilAnswered') END, 0) <> 1
          AND pw.updated_at <= ${DateTime.formatIso(DateTime.makeUnsafe(now - AVALON_CHOICE_CARD_TTL_MS))})))
    AND NOT EXISTS (SELECT 1 FROM avalon_asks pa WHERE pa.org_id = ${sql(ask)}.org_id
      AND pa.widget_id = ${sql(ask)}.widget_id
      AND (pa.ending IS NOT NULL OR pa.expires_at <= ${now})))`;

export const carriesEntry = (sql: SqlClient.SqlClient, ask: string) =>
  sql`EXISTS (SELECT 1 FROM json_each(${sql(ask)}.payload_json, '$.attachments') f
    WHERE json_extract(f.value, '$.entryRecordId') = ${sql(ask)}.entry_record_id)`;

/**
 * In the caller's transaction: every ask still waiting on its Confirm that carries a file of this
 * record, or this doc itself, goes stale with `reason`. The ids of their cards, for the caller to close.
 */
export const staleAsksAbout = Effect.fn("AvalonConnectionRows.staleAsksAbout")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  reason: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ askId: string; widgetId: string | null }>`UPDATE avalon_connection_asks
    SET state = 'stale', reason = ${reason}, decided_at = ${now}
    WHERE org_id = ${orgId} AND state = 'open'
      AND ((entry_record_id = ${recordId} AND ${carriesEntry(sql, "avalon_connection_asks")})
        OR EXISTS (SELECT 1 FROM json_each(payload_json, '$.attachments') f
          WHERE json_extract(f.value, '$.recordId') = ${recordId}))
    RETURNING ask_id AS "askId", widget_id AS "widgetId"`;
  yield* Operations.syncAskOperations(
    sql,
    orgId,
    rows.map((row) => row.askId),
    "refused",
    reason,
    now,
  );
  return rows.flatMap((row) => (row.widgetId === null ? [] : [row.widgetId])).toSorted();
});

/**
 * In the caller's transaction: open asks on these connections, and sends confirmed but not yet
 * handed to the provider (`left_at`), go stale with `reason`; their cards.
 */
export const staleAsksOn = Effect.fn("AvalonConnectionRows.staleAsksOn")(function* (
  orgId: AvalonOrgId,
  connectionIds: ReadonlyArray<string>,
  reason: string,
  now: number,
) {
  if (connectionIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ askId: string; widgetId: string | null }>`UPDATE avalon_connection_asks
    SET state = 'stale', reason = ${reason}, decided_at = ${now}
    WHERE org_id = ${orgId} AND connection_id IN ${sql.in(connectionIds)}
      AND (state = 'open' OR (state = 'sending' AND left_at IS NULL))
    RETURNING ask_id AS "askId", widget_id AS "widgetId"`;
  yield* Operations.syncAskOperations(
    sql,
    orgId,
    rows.map((row) => row.askId),
    "refused",
    reason,
    now,
  );
  return rows.flatMap((row) => (row.widgetId === null ? [] : [row.widgetId])).toSorted();
});

/**
 * In the caller's transaction: `personId`'s own mailboxes are removed and every open ask on them
 * goes stale. Returns the connections, whose keys the caller drops after commit
 * (`AvalonConnections.dropKeys`), and the cards to close.
 */
export const revokeMailboxes = Effect.fn("AvalonConnectionRows.revokeMailboxes")(function* (
  orgId: AvalonOrgId,
  personId: string,
  reason: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const removed = yield* sql<{ connectionId: string }>`UPDATE avalon_connections
    SET removed_at = ${now}, updated_at = ${now}
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL
    RETURNING connection_id AS "connectionId"`;
  const connectionIds = removed.map((row) => row.connectionId).toSorted();
  if (connectionIds.length > 0)
    yield* sql`DELETE FROM avalon_connection_cursors
      WHERE org_id = ${orgId} AND connection_id IN ${sql.in(connectionIds)}`;
  return { connectionIds, cards: yield* staleAsksOn(orgId, connectionIds, reason, now) };
});

/**
 * When this account last stopped being someone's own mailbox, or null if it never was one. The
 * company's watch reads no mail dated at or before it (`AvalonConnections.activity`, `readThread`).
 */
export const ownUntil = Effect.fn("AvalonConnectionRows.ownUntil")(function* (
  orgId: AvalonOrgId,
  account: string | null,
) {
  const key = canonicalAddress(account ?? "");
  if (key === "") return null;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ until: number | null }>`SELECT MAX(removed_at) AS until
    FROM avalon_connections WHERE org_id = ${orgId} AND account_key = ${key}
      AND person_id IS NOT NULL AND removed_at IS NOT NULL`;
  return row?.until ?? null;
});
/** A mail address as Avalon keys it: one live connection per address in a company. */
export const canonicalAddress = (address: string) => address.trim().toLowerCase();

export const connectionNoteShown = (plan: ConnectionNotePlan) =>
  plan.kind === "connection_note_apply"
    ? {
        label: "Apply",
        line:
          plan.note === null
            ? `Clear the note on ${plan.label}`
            : `Save this note on ${plan.label}`,
      }
    : { label: "Keep as it is", line: `${plan.label}'s note stays as it is` };

const openNoteCards = (orgId: AvalonOrgId, connectionId: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{
      widgetId: AvalonWidgetId;
    }>`SELECT w.widget_id AS "widgetId" FROM avalon_widgets w
      JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
        AND p.chat_id = w.chat_id AND p.option_id = 'option-1'
      WHERE w.org_id = ${orgId} AND w.closed_at IS NULL
        AND json_extract(p.plan_json, '$.kind') = 'connection_note_apply'
        AND json_extract(p.plan_json, '$.connectionId') = ${connectionId} ORDER BY w.widget_id`,
  );

/** Posts one Apply card for a connection note change after outside text to an owner or Connections holder. */
export const holdConnectionNoteCard = Effect.fn("AvalonConnectionRows.holdNoteCard")(function* (
  lead: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly ownerPersonId: AvalonPersonId;
    readonly threadId: ThreadId;
    readonly wakeupId: string;
  },
  input: Omit<ConnectionNotePlan, "kind"> & { readonly after: string | null },
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
  const { orgId, agentId } = lead;
  const asker = yield* turnAsker(lead);
  const allowed = yield* holders(orgId, "connections");
  const recipients = asker !== null && allowed.has(asker) ? [asker] : [...allowed];
  const { after, ...base } = input;
  const plans = (["connection_note_apply", "connection_note_keep"] as const).map(
    (kind): ConnectionNotePlan => ({ kind, ...base }),
  );
  const actions = plans.map(connectionNoteShown);
  const draft = cutText(input.note ?? "(clear note)", 2000);
  const lines = `${input.note === null ? "New note: clear it" : `New note: "${input.note}"`}\nNow: ${input.before === null ? "none" : `"${input.before}"`}`;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const { widgetId } of yield* openNoteCards(orgId, input.connectionId))
        yield* chat.closeReplaced({
          orgId,
          widgetId,
          outcome: {
            title: "Replaced",
            text: `A newer note change for ${input.label} came after it.`,
          },
        });
      for (const personId of recipients) {
        const read =
          after === null
            ? "someone's private mail"
            : renderSource(after, yield* ownerLevel(orgId, personId), personId);
        const { chatId } = yield* chat.createDirect(
          { _tag: "person", orgId, personId },
          { orgId, agentId },
        );
        const card = yield* chat.ask(
          {
            _tag: "agent",
            hostPosted: true,
            orgId,
            agentId,
            ownerPersonId: lead.ownerPersonId,
            threadId: lead.threadId,
          },
          {
            chatId,
            clientMessageId: `${STORED_ID.connectionNote}${input.connectionId}:${input.baseUpdatedAt}:${shortHash(input.note ?? "", 16)}`,
            question:
              input.note === null
                ? `Clear the note on ${input.label}?`
                : `Save this note on ${input.label}?`,
            detail: `Requested after reading ${read}. Check the exact note before applying.\n\n${lines}`,
            whileOpen: `Until you choose, ${input.label}'s note stays as it is.`,
            draft,
            options: actions.map(({ label }) => ({ label })),
            actions,
            untilAnswered: true,
            forChat: true,
          },
        );
        yield* sealPlans({
          orgId,
          chatId,
          widgetId: card.widgetId,
          plans: plans.map((plan, i) => ({ optionId: `option-${i + 1}`, plan })),
          now: yield* Clock.currentTimeMillis,
        });
      }
    }),
  );
});

/** Only an owner or Connections holder may tap Apply; stale changes leave the note untouched. */
export const runConnectionNoteCard = Effect.fn("AvalonConnectionRows.runNoteCard")(function* (
  tap: ActionTap,
  plan: ConnectionNotePlan,
) {
  if (!(yield* holds(tap.orgId, tap.personId, "connections")))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Only an owner or Connections holder can change a connection's note.",
    });
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isSome(chat))
    for (const { widgetId } of yield* openNoteCards(tap.orgId, plan.connectionId))
      if (widgetId !== tap.widget.widgetId)
        yield* chat.value.closeReplaced({
          orgId: tap.orgId,
          widgetId,
          outcome: { title: "Answered", text: "Someone else answered this card." },
        });
  if (plan.kind === "connection_note_keep")
    return { title: "Kept as it is", text: `${plan.label}'s note stays as it was.` };
  const sql = yield* SqlClient.SqlClient;
  const [current] = yield* sql<{ note: string | null; updatedAt: number }>`SELECT
      note, updated_at AS "updatedAt" FROM avalon_connections
    WHERE org_id = ${tap.orgId} AND connection_id = ${plan.connectionId} AND removed_at IS NULL`;
  if (current === undefined)
    return { title: "Nothing changed", text: `${plan.label} is no longer connected.` };
  if (current.updatedAt !== plan.baseUpdatedAt && (current.note ?? null) !== plan.note)
    return {
      title: "Nothing changed",
      text: `${plan.label}'s note changed after this was asked, so this wasn't applied.`,
    };
  yield* sql`UPDATE avalon_connections SET note = ${plan.note}, updated_at = ${yield* Clock.currentTimeMillis}
    WHERE org_id = ${tap.orgId} AND connection_id = ${plan.connectionId} AND removed_at IS NULL`;
  return {
    title: "Applied",
    text:
      plan.note === null
        ? `Cleared the note on ${plan.label}.`
        : `Saved: ${plan.label} is "${plan.note}".`,
  };
});
