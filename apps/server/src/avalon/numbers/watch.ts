import {
  AvalonChatError,
  AvalonNumberCadence,
  AvalonNumberDecimal,
  AvalonNumberDirection,
  AvalonNumberSource,
  AvalonWidgetId,
  MemoryItemEvery,
  OrchestratorMcpFailure,
  type AvalonOrgId,
  STORED_ID,
} from "@t3tools/contracts";
import { titleKey as nameKey } from "../work/nameMatch.ts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import { McpSchema, Tool } from "effect/ai";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { turnChat } from "../lead/Audience.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import {
  OUTSIDE_REFUSAL,
  outsideSource,
  outsideToolAllowed,
  replacementStamp,
  stampEvent,
  stampKey,
  stampReads,
  storedStamp,
} from "../lead/OutsideContent.ts";
import { askOwner } from "../work/leadMoney.ts";
import { AvalonToolText } from "../work/leadSchemas.ts";
import { admitted, type Lead, leadTool, retryKey } from "../work/leadWork.ts";
import { ownerLevelNumbers } from "./AvalonNumbers.ts";
import {
  FEED_EVENT,
  feedSchedules,
  NUMBERS_CHANGE,
  NumbersChangeJson,
  NumberSpec,
  type NumbersChange,
} from "./numberRows.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import { BUILT_IN_SECTIONS } from "../shell/words.ts";
import { cardLine, computedText, howLine, SHARED_FEED, SHARED_LIMIT, WATCH_NEXT } from "./words.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const encodeChange = Schema.encodeEffect(NumbersChangeJson);

export const NumbersWatchInput = Schema.Struct({
  numbers: Schema.Array(
    Schema.Struct({
      name: AvalonToolText(80),
      unit: Schema.optional(AvalonToolText(20)),
      direction: Schema.optional(AvalonNumberDirection).annotate({
        description: "up when a higher value is better, down when a lower one is.",
      }),
      above: Schema.optional(AvalonNumberDecimal),
      below: Schema.optional(AvalonNumberDecimal),
      compute: Schema.optional(NumberSpec).annotate({
        description: "Avalon Flow works it out from its own records instead of a feed.",
      }),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  feed: Schema.optional(
    Schema.Struct({
      source: AvalonNumberSource.pipe(
        Schema.annotateEncoded({
          description: "Where it comes from, in words the owner reads on the card, never an id.",
        }),
      ),
      every: AvalonNumberCadence,
      at: MemoryItemEvery.fields.at.pipe(
        Schema.annotateEncoded({ description: "HH:MM, the owner's time." }),
      ),
      how: Schema.optional(AvalonToolText(240)),
    }),
  ),
});
export const NumbersWatchResult = Schema.Struct({
  /** Each number as the owner's card lists it. */
  proposed: Schema.Array(Schema.String),
  next: Schema.String,
});

const quoted = (word: string) => `"${word}"`;

/** Each agent's and person's name in this company, by `kind:id`. */
const namesOf = Effect.fn("AvalonNumbersWatch.names")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; name: string }>`
    SELECT 'agent:' || agent_id AS id, display_name AS name FROM avalon_agents WHERE org_id = ${orgId}
    UNION ALL
    SELECT 'person:' || person_id AS id, display_name AS name FROM avalon_people
      WHERE org_id = ${orgId}
    ORDER BY id`;
  return new Map(rows.map((row) => [row.id, row.name]));
});

/** Each list's name as people see it: a section by the company's word, else the list's own. */
const listNamesOf = Effect.fn("AvalonNumbersWatch.lists")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const shell = yield* AvalonShell.get(orgId);
  const rows = yield* sql<{ id: string; name: string }>`SELECT register_id AS id, name
    FROM avalon_registers WHERE org_id = ${orgId} ORDER BY register_id`;
  const names = new Map(rows.map((row) => [row.id, row.name]));
  for (const id of BUILT_IN_SECTIONS) names.set(id, AvalonShell.sectionName(shell, id));
  return names;
});

/**
 * The owner's card for a proposal as things stand now: each number's line, the numbers it names,
 * and a base that binds the card to every fact it was drawn from and to its words, so a Confirm
 * applies only what the card still shows.
 */
export const drawCard = Effect.fn("AvalonNumbersWatch.draw")(function* (
  orgId: AvalonOrgId,
  agentId: string,
  change: Pick<NumbersChange, "numbers" | "feed">,
  now: number,
) {
  const all = yield* ownerLevelNumbers(orgId, now, {});
  const matched = change.numbers.map((number) =>
    all.find((one) => nameKey(one.name) === nameKey(number.name)),
  );
  const feed = change.feed;
  const feeds =
    feed === undefined
      ? []
      : (yield* feedSchedules(orgId)).filter((one) => one.feed.source === feed.source);
  const names = yield* namesOf(orgId);
  const lists = yield* listNamesOf(orgId);
  const nameOf = (kind: string, id: string | null) =>
    id === null ? "nobody" : (names.get(`${kind}:${id}`) ?? id);
  const asker = nameOf("agent", agentId);
  const lines = change.numbers.map((number, index) => {
    const existing = matched[index];
    const keptBy =
      existing === undefined || existing.keeper === agentId
        ? undefined
        : `kept by ${asker} (was ${nameOf(existing.holder.kind, existing.holder.id)})`;
    const direction = number.direction ?? existing?.direction;
    const computed =
      number.compute === undefined
        ? undefined
        : computedText(number.compute, (id) => lists.get(id) ?? id, direction);
    const limitChanged =
      (number.above !== undefined && number.above !== existing?.above) ||
      (number.below !== undefined && number.below !== existing?.below);
    const shared =
      existing?.teamShared !== true
        ? undefined
        : feed !== undefined && number.compute === undefined
          ? SHARED_FEED
          : limitChanged
            ? SHARED_LIMIT
            : undefined;
    return cardLine(number, feed, existing, { keptBy, computed, shared });
  });
  // One source has one keeper: taking it over takes every number it feeds.
  const fromSource =
    feed === undefined
      ? []
      : all.filter((one) => one.kind === "recorded" && one.definedSource === feed.source);
  const current = feeds[0]?.agentId ?? fromSource.find((one) => one.keeper !== undefined)?.keeper;
  if (feed !== undefined && current !== undefined && current !== agentId)
    lines.push(
      `${quoted(feed.source)} moves from ${nameOf("agent", current)} to ${asker}, with ${fromSource.length} ${fromSource.length === 1 ? "number" : "numbers"}.`,
    );
  if (feed?.how !== undefined) lines.push(howLine(feed.how));
  const base = retryKey(
    stableStringify({
      numbers: matched.map((number) =>
        number === undefined
          ? null
          : {
              recordId: number.recordId,
              rev: number.rev,
              unit: number.unit ?? null,
              above: number.above ?? null,
              below: number.below ?? null,
              every: number.every ?? null,
              source: number.definedSource ?? null,
              holder: number.holder,
              spec: number.spec ?? null,
              direction: number.direction ?? null,
              shared: number.teamShared,
            },
      ),
      feeds: feeds.map((one) => [
        one.scheduleId,
        one.agentId,
        one.feed,
        one.effective,
        one.running,
      ]),
      lines,
    }),
  );
  return {
    matched,
    lines,
    base,
    moving: fromSource.filter((one) => one.keeper !== agentId).map((one) => one.key),
  };
});

/** A source given as one of the company's connections' ids reads as that connection's label. */
const readableSource = Effect.fn("AvalonNumbersWatch.source")(function* (
  orgId: AvalonOrgId,
  source: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [connection] = yield* sql<{ label: string }>`SELECT label FROM avalon_connections
    WHERE org_id = ${orgId} AND connection_id = ${source} AND removed_at IS NULL`;
  return connection?.label ?? source;
});

const runWatch = Effect.fnUntraced(function* (lead: Lead, asked: typeof NumbersWatchInput.Type) {
  yield* admitted(lead, "numbers_watch", asked);
  if (!(yield* outsideToolAllowed(lead, "numbers_watch", asked)))
    return yield* new AvalonChatError({ reason: "not_allowed", message: OUTSIDE_REFUSAL });
  const input =
    asked.feed === undefined
      ? asked
      : {
          ...asked,
          feed: { ...asked.feed, source: yield* readableSource(lead.orgId, asked.feed.source) },
        };
  const names = input.numbers.map((number) => nameKey(number.name));
  if (new Set(names).size !== names.length) return yield* invalid("Name each number once.");
  if (input.feed !== undefined && input.numbers.every((number) => number.compute !== undefined))
    return yield* invalid(
      "Avalon Flow works these out from its own records, so they need no feed.",
    );
  const now = yield* Clock.currentTimeMillis;
  const { matched, lines, base } = yield* drawCard(lead.orgId, lead.agentId, input, now);
  if (
    matched.some(
      (number, index) =>
        number?.kind === "computed" &&
        input.numbers[index]!.compute === undefined &&
        input.feed !== undefined,
    )
  )
    return yield* invalid(
      "Avalon Flow works that number out from its own records, so it needs no feed.",
    );
  const change: NumbersChange = {
    numbers: input.numbers.map((number, index) => ({
      ...number,
      ...(matched[index] === undefined ? {} : { key: matched[index].key }),
    })),
    ...(input.feed === undefined ? {} : { feed: input.feed }),
    base,
  };
  // Asked where the turn was asked, else in the agent's own chat with the owner.
  const chatId =
    (yield* turnChat(lead))?.chatId ??
    (yield* (yield* SqlClient.SqlClient)<{ chatId: string }>`SELECT owner_chat_id AS "chatId"
      FROM avalon_leads WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`)[0]?.chatId;
  if (chatId === undefined) return yield* invalid("There is no owner chat to confirm this in.");
  const patch = yield* encodeChange(change).pipe(Effect.orDie);
  const changeId = `${NUMBERS_CHANGE}${retryKey(`${lead.orgId}|${lead.agentId}|${lead.wakeupId}|${patch}`)}`;
  // Its feed's runs start from this event (`makeFeeds`), so they carry what this turn read, and
  // what the feed it replaces had read while its wording stays (`replacementStamp`).
  if (input.feed !== undefined) {
    const feed = input.feed;
    let prior: { stamp: string; texts: Array<string> } | undefined;
    for (const one of yield* feedSchedules(lead.orgId)) {
      if (one.feed.source !== feed.source) continue;
      const stamp = yield* storedStamp(lead.orgId, one.sourceEvent);
      if (stamp === undefined) continue;
      prior = {
        stamp:
          prior === undefined
            ? stamp
            : outsideSource(stampKey(prior.stamp), [
                ...stampReads(prior.stamp),
                ...stampReads(stamp),
              ]),
        texts: [...(prior?.texts ?? []), one.feed.how ?? one.feed.source],
      };
    }
    yield* stampEvent(
      lead.orgId,
      `${FEED_EVENT}${changeId}`,
      yield* replacementStamp(lead, undefined, [feed.how ?? feed.source], prior),
    );
  }
  let older: ReadonlyArray<string> = [];
  const widgetId = yield* askOwner(
    lead,
    {
      chatId,
      clientMessageId: `${STORED_ID.numbers}${changeId}`,
      question:
        input.numbers.length === 1
          ? "Watch this number for the company?"
          : "Watch these numbers for the company?",
      detail: lines.join("\n"),
      yes: "Confirm",
      no: "Cancel",
    },
    (widgetId) =>
      bindNumbersChange({
        orgId: lead.orgId,
        changeId,
        agentId: lead.agentId,
        wakeupId: lead.wakeupId,
        patch,
        source: input.feed?.source ?? null,
        widgetId,
        now,
      }).pipe(
        Effect.map((replaced) => {
          older = replaced;
        }),
      ),
  );
  if (older.length > 0)
    yield* (yield* AvalonLevelGate).closeReplaced(lead, older, AvalonWidgetId.make(widgetId));
  return { proposed: lines, next: WATCH_NEXT };
});
export const watch = leadTool("AvalonNumbersWatch.propose", runWatch);

/**
 * Stores the proposal bound to its card and declines every older unanswered one for the same
 * source, in the card's own transaction. Returns the older cards to close.
 */
const bindNumbersChange = Effect.fn("AvalonNumbersWatch.bind")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly changeId: string;
  readonly agentId: string;
  readonly wakeupId: string;
  readonly patch: string;
  readonly source: string | null;
  readonly widgetId: string;
  readonly now: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_profile_changes (org_id, change_id, agent_id, wakeup_id, patch_json,
      base_rev, widget_id, proposed_at)
    VALUES (${input.orgId}, ${input.changeId}, ${input.agentId}, ${input.wakeupId}, ${input.patch},
      0, ${input.widgetId}, ${input.now})
    ON CONFLICT (org_id, change_id) DO NOTHING`;
  // Only cards stored before this one: a retry of an older card never declines a newer one.
  const older = yield* sql<{ changeId: string; widgetId: string }>`
    SELECT change_id AS "changeId", widget_id AS "widgetId" FROM avalon_profile_changes
    WHERE org_id = ${input.orgId} AND substr(change_id, 1, 3) = ${NUMBERS_CHANGE}
      AND widget_id IS NOT NULL AND applied_at IS NULL AND declined_at IS NULL
      AND json_extract(patch_json, '$.feed.source') IS ${input.source}
      AND rowid < (SELECT rowid FROM avalon_profile_changes
        WHERE org_id = ${input.orgId} AND change_id = ${input.changeId})
    ORDER BY rowid`;
  if (older.length === 0) return [];
  yield* sql`UPDATE avalon_profile_changes SET declined_at = ${input.now}
    WHERE org_id = ${input.orgId} AND change_id IN ${sql.in(older.map((row) => row.changeId))}`;
  return older.map((row) => row.widgetId);
});

// tools/list runs this before handler services are provided; the Avalon MCP endpoint provides `AvalonIdentity`.
const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, AvalonIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});

/** Served with the work tools (`work/mcp/tools.ts`), so a lead's session lists it beside them. */
export const numbersWatchTool = Tool.make("numbers_watch", {
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [
    McpInvocationContext,
    ThreadManagementService,
    AvalonIdentity,
    AvalonLevelGate,
    SqlClient.SqlClient,
  ],
  description:
    "Proposes numbers for this company to watch (daily users, refund rate, stock on hand), each with an optional limit that makes Avalon Flow speak up when it is crossed, and an optional feed: where the value comes from and how often you fetch it. Avalon Flow shows the owner or a co-owner one card; nothing is watched until they tap Confirm. When someone else asks, pass it to the owner with avalon_relay.",
  parameters: NumbersWatchInput,
  success: NumbersWatchResult,
}).annotate(McpSchema.EnabledWhen, enabled);

const isAvalonChatError = Schema.is(AvalonChatError);
export const watchHandler = McpToolAccess.actsAsCaller(
  Effect.fn("AvalonNumbersWatch.mcp")(
    function* (input: typeof NumbersWatchInput.Type) {
      return yield* watch(yield* McpInvocationContext, input);
    },
    Effect.mapError((error) =>
      isAvalonChatError(error)
        ? error
        : new AvalonChatError({
            reason: "unavailable",
            message: "Avalon Flow couldn't do that right now.",
          }),
    ),
  ),
);
