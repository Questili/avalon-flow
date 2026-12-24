import {
  AuthAvalonChatScope,
  AVALON_MEMORY_CHANGES_CARD,
  AvalonChatError,
  AvalonChatId,
  AvalonMemoryChangeCard,
  AvalonMessageId,
  AvalonMemoryRulesChanged,
  AvalonMemoryRulesPairAgain,
  type AvalonMemoryRulesTooLarge,
  type AvalonMemoryReadRulesInput,
  type AvalonMemoryRules,
  type AvalonMemorySaveRulesInput,
  type AvalonAgentId,
  type AvalonMemoryConfirmSuggestionsInput,
  type AvalonMemoryConfirmSuggestionsResult,
  type AvalonMemoryForgetInput,
  type AvalonMemoryForgetResult,
  type AvalonMemoryItemId,
  type AvalonMemoryListInput,
  type AvalonMemoryListItem,
  type AvalonMemoryListResult,
  type AvalonMemoryRestoreInput,
  type AvalonMemoryRestoreResult,
  type AvalonMemorySetTeamMemoryInput,
  type AvalonMemorySetTeamMemoryResult,
  type AvalonMemorySetVisibilityInput,
  type AvalonMemorySetVisibilityResult,
  type AvalonMemoryUndoInput,
  type AvalonMemoryUndoResult,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidgetId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { cutText, oneLine } from "../text.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { renderSource } from "../lead/OutsideContent.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { DREAM_LEFT_OUT_PREFIX } from "../dreaming/checkDream.ts";
import { isOwnerLevelSql, ownerLevel } from "../people/AvalonAccess.ts";
import { endedBy } from "./frontMatter.ts";
import { CHAT_SOURCE, readableSources } from "./quoteAccess.ts";
import type { MemoryItem } from "./MemoryCache.ts";
import type { AvalonDecision, MemoryUndo, MemoryWriter } from "./MemoryWriter.ts";
import {
  authorise,
  bindSuggestions,
  fingerprint,
  hold,
  setTeamMemory,
  storedLabels,
  visibility,
  type StoredLabels,
} from "./sensitivity.ts";

/** The writer's Undo, attached by the lead runtime that owns the writer. */
export type AvalonMemoryUndo = MemoryWriter["Service"]["undoChange"];
/** What the owner's own memory actions need of the lead runtime, which owns memory and its writer. */
export interface AvalonMemoryPort {
  readonly undo: AvalonMemoryUndo;
  readonly readRulesBook?: MemoryWriter["Service"]["readRulesBook"];
  readonly saveRulesBook?: MemoryWriter["Service"]["saveRulesBook"];
  readonly relabel: MemoryWriter["Service"]["relabel"];
  readonly retire: MemoryWriter["Service"]["retire"];
  readonly restore: MemoryWriter["Service"]["restore"];
  readonly recordDecision: MemoryWriter["Service"]["recordDecision"];
  /** Every current item on the default branch, with its body. */
  readonly items: (
    orgId: AvalonOrgId,
  ) => Effect.Effect<ReadonlyArray<MemoryItem>, { readonly _tag: string }>;
  /** The items as last loaded, with no lock, sync or repair (`Memory.snapshotItems`). */
  readonly snapshot?: (orgId: AvalonOrgId) => Effect.Effect<ReadonlyArray<MemoryItem> | undefined>;
}

/**
 * The owner's own actions on what the leads remember: per-item Undo on the `memory_changes` cards
 * earlier versions posted, and seeing and choosing who may know each item. A person's coding
 * agent key can undo a change to a team-readable line with the same card ownership check.
 */
export class AvalonMemoryChanges extends Context.Service<
  AvalonMemoryChanges,
  {
    readonly undo: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonMemoryUndoInput,
      checkKey?: Effect.Effect<void, AvalonChatError>,
    ) => Effect.Effect<AvalonMemoryUndoResult, AvalonChatError>;
    /** What the leads remember and who may know each item; the owner only. */
    readonly list: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonMemoryListInput,
    ) => Effect.Effect<AvalonMemoryListResult, AvalonChatError>;
    /**
     * The owner's choice for one item. "Only you" holds at once; "the team can know" is stored as
     * the owner's authorisation of the item as it reads now, and its file records who and when.
     */
    readonly setVisibility: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonMemorySetVisibilityInput,
    ) => Effect.Effect<AvalonMemorySetVisibilityResult, AvalonChatError>;
    /** The owner confirms suggestions that the team could know items; the owner only. */
    readonly confirmSuggestions: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonMemoryConfirmSuggestionsInput,
    ) => Effect.Effect<AvalonMemoryConfirmSuggestionsResult, AvalonChatError>;
    /**
     * The owner removes one item: marked no longer true, so no lead uses it again, and kept in
     * history.
     */
    readonly forget: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonMemoryForgetInput,
    ) => Effect.Effect<AvalonMemoryForgetResult, AvalonChatError>;
    /** The way back from `forget`, for an item the owner forgot; the owner only. */
    readonly restore: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonMemoryRestoreInput,
    ) => Effect.Effect<AvalonMemoryRestoreResult, AvalonChatError>;
    /**
     * Saves a decision Avalon saw made, by code. Server-only, never a tool or RPC; a failure is
     * logged, since the answer it records already stands.
     */
    readonly recordDecision: (orgId: AvalonOrgId, decision: AvalonDecision) => Effect.Effect<void>;
    /**
     * Current items that hold every word, newest first, for search; the owner level only, and
     * nothing for anyone else or while memory isn't running here. `teamOnly` keeps to what the
     * team may know, before the limit. A failed read fails with "unavailable".
     */
    readonly search: (
      people: ReadonlyArray<PersonIdentity>,
      input: {
        readonly orgId: AvalonOrgId;
        readonly text: string;
        readonly limit: number;
        readonly offset?: number;
        readonly teamOnly?: boolean;
        /** From the items as last loaded (`AvalonMemoryPort.snapshot`): no lock, sync or repair. */
        readonly snapshot?: boolean;
      },
    ) => Effect.Effect<ReadonlyArray<AvalonMemoryHit>, AvalonChatError>;
    readonly readRules: (
      session: AuthenticatedSession,
      input: AvalonMemoryReadRulesInput,
    ) => Effect.Effect<
      AvalonMemoryRules,
      AvalonChatError | AvalonMemoryRulesPairAgain | AvalonMemoryRulesTooLarge
    >;
    /** Server-only, for "Download everything": the standing rules, behind `list`'s owner check. */
    readonly exportRules: (
      people: ReadonlyArray<PersonIdentity>,
      input: { readonly orgId: AvalonOrgId },
    ) => Effect.Effect<AvalonMemoryRules, AvalonChatError>;
    /** Server-only, for "Download everything": `list`'s current items, read once, with full text. */
    readonly exportItems: (
      people: ReadonlyArray<PersonIdentity>,
      input: { readonly orgId: AvalonOrgId },
    ) => Effect.Effect<
      ReadonlyArray<{
        readonly itemId: AvalonMemoryItemId;
        readonly title: string;
        readonly preview: string;
        readonly body: string;
      }>,
      AvalonChatError
    >;
    readonly saveRules: (
      session: AuthenticatedSession,
      input: AvalonMemorySaveRulesInput,
    ) => Effect.Effect<
      AvalonMemoryRules,
      | AvalonChatError
      | AvalonMemoryRulesChanged
      | AvalonMemoryRulesPairAgain
      | AvalonMemoryRulesTooLarge
    >;
    /** The owner's switch for team memory in chats with teammates; owner level only. */
    readonly setTeamMemory: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonMemorySetTeamMemoryInput,
    ) => Effect.Effect<AvalonMemorySetTeamMemoryResult, AvalonChatError>;
    /** Server-only snapshot of current items for stored-address lookups (`OutsideContent`). */
    readonly currentItems?: (orgId: AvalonOrgId) => Effect.Effect<ReadonlyArray<MemoryItem>>;
    readonly attachWriter: (port: AvalonMemoryPort) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/avalon/memory/MemoryChanges/AvalonMemoryChanges") {}

export type AvalonMemoryHit = {
  readonly itemId: AvalonMemoryItemId;
  readonly title: string;
  readonly snippet: string;
  readonly sensitive: boolean;
  readonly recordedAt: number;
  /** Who said it, as its file records them: for naming them, never to show as it is. */
  readonly saidBy: string;
  readonly trust: MemoryItem["head"]["trust"];
  /** A teammate's attribution by the names kept when it was said. */
  readonly from: { readonly name: string; readonly chatName: string } | null;
};
const SEARCH_SNIPPET = 160;
const searchWords = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "")
    .slice(0, 12);

const decodeCard = Schema.decodeUnknownEffect(AvalonMemoryChangeCard);
const encodeCard = Schema.encodeEffect(AvalonMemoryChangeCard);
const refused = (reason: AvalonChatError["reason"], message: string) =>
  new AvalonChatError({ reason, message });
const notFound = refused("not_found", "Avalon Flow record not found.");
const notAllowed = refused("not_allowed", "Only the agent's owner can undo its memory changes.");
const rulesNotAllowed = refused("not_allowed", "Only an owner can see or change standing rules.");
const ownerOnly = refused("not_allowed", "Only the owner can see or change this.");
const unavailable = refused("unavailable", "Avalon Flow memory is unavailable. Try again.");
const stale = refused("conflict", "This changed again since, so it wasn't undone.");
const changed = refused("conflict", "This item changed since it was listed. Look at it again.");
const isAvalonChatError = Schema.is(AvalonChatError);
const PREVIEW_MAX = 200;
type Provenance = NonNullable<AvalonMemoryListItem["provenance"]>;
/** The item's own one-line account, else the start of what it says. */
const previewOf = ({ head, body }: MemoryItem) =>
  cutText(oneLine(head.what ?? body), PREVIEW_MAX, { trimEnd: true });

const make = Effect.gen(function* () {
  // Importing the handover service during provider setup would load the adapter again.
  const { holds } = yield* Effect.promise(() => import("../people/AvalonHandovers.ts"));
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const hub = yield* Hub.AvalonChatHub;
  const identity = yield* AvalonIdentity;
  const { owner } = identity;
  let port: AvalonMemoryPort | undefined;
  const refresh = yield* AvalonRefreshObserver;
  // The labels these write are what the memory page reads, so their commits tell its refresh.
  const provideSql = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRefreshObserver, refresh),
    );
  const outsideOf = Effect.fn("AvalonMemoryChanges.outsideOf")(
    function* (orgId: AvalonOrgId, person: AvalonPersonId, items: ReadonlyArray<MemoryItem>) {
      if (items.length === 0) return new Map<string, string>();
      const rows = yield* sql<{ itemId: string; outsideSource: string }>`
        SELECT item_id AS "itemId", outside_source AS "outsideSource"
        FROM avalon_memory_labels
        WHERE org_id = ${orgId} AND item_id IN ${sql.in(items.map((item) => item.head.id))}
          AND outside_source IS NOT NULL`;
      return new Map(
        rows.map((row) => [row.itemId, renderSource(row.outsideSource, true, person)] as const),
      );
    },
    Effect.mapError(toPersistenceSqlError("AvalonMemoryChanges.outside")),
  );
  /** Shown as turns treat it: only a stored authorisation of what it says now lets the team know. */
  const listed = (
    item: MemoryItem,
    labels: StoredLabels,
    provenance: (item: MemoryItem) => Provenance,
    outside: ReadonlyMap<string, string>,
  ): AvalonMemoryListItem => {
    const afterReading = outside.get(item.head.id);
    return {
      itemId: item.head.id,
      kind: item.head.kind,
      title: item.head.title,
      preview: previewOf(item),
      visibility: visibility(item, labels),
      from:
        item.head.shared_from === undefined
          ? null
          : { name: item.head.shared_from.name, chatName: item.head.shared_from.chat_name },
      provenance: provenance(item),
      version: fingerprint(item),
      ...(afterReading === undefined ? {} : { afterReading }),
    };
  };
  /**
   * Who said each item and when, with the words it quotes, only from a message the owner can
   * open in chat now (`readableSources`): one deleted, or in a chat he left, gives neither.
   */
  const provenanceOf = Effect.fn("AvalonMemoryChanges.provenanceOf")(
    function* (orgId: AvalonOrgId, person: AvalonPersonId, items: ReadonlyArray<MemoryItem>) {
      const saidAt = yield* readableSources(
        orgId,
        person,
        items.map(({ head }) => head.source),
      ).pipe(provideSql);
      return ({ head }: MemoryItem): Provenance => {
        const at = saidAt.get(head.source);
        const [, chatId, messageId] =
          (at === undefined ? null : CHAT_SOURCE.exec(head.source)) ?? [];
        return {
          saidBy: head.said_by,
          trust: head.trust,
          recordedAt: head.recorded_at,
          saidAt: at ?? null,
          quote: at === undefined ? null : (head.quote ?? null),
          ...(chatId === undefined || messageId === undefined
            ? {}
            : {
                message: {
                  chatId: AvalonChatId.make(chatId),
                  messageId: AvalonMessageId.make(messageId),
                },
              }),
        };
      };
    },
    Effect.mapError(toPersistenceSqlError("AvalonMemoryChanges.provenance")),
  );
  // Settled reminders and replaced notes are history; an `invalid_at` still ahead is true till then.
  const current = (items: ReadonlyArray<MemoryItem>, now: number) =>
    items.filter(
      ({ head }) => head.status === "open" && !endedBy(head, now) && head.superseded_by === null,
    );
  const forgottenOnes = (items: ReadonlyArray<MemoryItem>, now: number) =>
    items.filter(({ head }) => endedBy(head, now) && head.superseded_by === null);
  const rulesOwner = Effect.fn("AvalonMemoryChanges.rulesOwner")(
    function* (session: AuthenticatedSession, orgId: AvalonOrgId) {
      if (orgId !== owner.orgId) return yield* rulesNotAllowed;
      const caller = (yield* identity.resolve(session)).find((person) => person.orgId === orgId);
      if (
        caller === undefined ||
        !(yield* holds(orgId, caller.personId, "agents").pipe(
          Effect.mapError(() => rulesNotAllowed),
        ))
      )
        return yield* rulesNotAllowed;
      const now = DateTime.formatIso(yield* DateTime.now);
      // Only the pairing exchange records this provenance. Issued keys and agent MCP sessions do not.
      const [person] = yield* sql<{ name: string; via: string; admitted: number }>`
      SELECT p.display_name AS name, paired.via,
        paired.via IN ('one-time-token', 'desktop-bootstrap') AS admitted
      FROM auth_sessions s
      JOIN avalon_auth_paired_sessions paired ON paired.session_id = s.session_id
      JOIN avalon_people p ON p.org_id = ${orgId} AND p.person_id = ${caller.personId}
      WHERE s.session_id = ${session.sessionId} AND s.subject = ${session.subject}
        AND s.method = ${session.method} AND s.revoked_at IS NULL AND s.expires_at > ${now}
        AND p.removed_at IS NULL`.pipe(Effect.mapError(() => rulesNotAllowed));
      if (person?.admitted !== 1) {
        // An Avalon link's session: only accepting a link records it, so an older one has no row.
        if (session.scopes.includes(AuthAvalonChatScope))
          return yield* new AvalonMemoryRulesPairAgain({
            message:
              "This device was linked before Avalon Flow recorded how devices join, so it can't open standing rules. Link it again with a new link. The owner can send you one.",
          });
        return yield* person?.via === "migration"
          ? new AvalonMemoryRulesPairAgain({
              message:
                "This device was signed in before Avalon Flow recorded how devices were paired; pair it again to see or change standing rules.",
            })
          : rulesNotAllowed;
      }
      return person.name;
    },
    (check) =>
      NodeSqliteClient.readOnly(
        sql
          .withTransaction(check)
          .pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.catchTags({ SqlError: () => Effect.fail(rulesNotAllowed) }),
          ),
      ),
  );
  const ownerOf = Effect.fn("AvalonMemoryChanges.ownerOf")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
  ) {
    const person = people.find((candidate) => candidate.orgId === orgId);
    if (person === undefined) return yield* notFound;
    if (
      person.orgId !== owner.orgId ||
      // What agents remember holds money and client facts, so it is no handover's: owners only.
      !(yield* ownerLevel(orgId, person.personId).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => false),
      ))
    )
      return yield* ownerOnly;
    if (port === undefined) return yield* unavailable;
    return { person, port };
  });
  /** `ownerOf`, and still on the team, as the export's own gate (`activeOwner`) asks. */
  const exportOwnerOf = Effect.fn("AvalonMemoryChanges.exportOwnerOf")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
  ) {
    const found = yield* ownerOf(people, orgId);
    const [here] = yield* sql`SELECT 1 AS one FROM avalon_people p WHERE org_id = ${orgId}
      AND person_id = ${found.person.personId} AND removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}`.pipe(
      Effect.orElseSucceed(() => []),
    );
    if (here === undefined) return yield* ownerOnly;
    return found;
  });
  const failed = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.tapError((error) =>
        isAvalonChatError(error)
          ? Effect.void
          : Effect.logWarning("Avalon memory changes failed", { errorTag: error._tag }),
      ),
      Effect.mapError((error) => (isAvalonChatError(error) ? error : unavailable)),
    );

  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql
      .withTransaction(effect)
      .pipe(
        Effect.mapError((error) =>
          SqlError.isSqlError(error)
            ? toPersistenceSqlError("AvalonMemoryChanges.transaction")(error)
            : error,
        ),
      );
  const now = Clock.currentTimeMillis.pipe(
    Effect.map((ms) => DateTime.formatIso(DateTime.makeUnsafe(ms))),
  );

  /** The lead's owner and its direct chat, from stored rows. */
  const ownerChat = Effect.fn("AvalonMemoryChanges.ownerChat")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
  ) {
    const [row] = yield* sql<{ chatId: string; owner: string }>`SELECT l.owner_chat_id AS "chatId",
        a.owner_person_id AS owner FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id AND c.kind = 'direct'
      WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId}
        AND a.role = 'lead' AND a.retired_at IS NULL
      ORDER BY l.agent_id`.pipe(
      Effect.mapError(toPersistenceSqlError("AvalonMemoryChanges.owner")),
    );
    return row;
  });

  const mark = Effect.fn("AvalonMemoryChanges.mark")(function* (
    orgId: AvalonOrgId,
    widgetId: AvalonWidgetId,
    itemId: string,
    undo: "undone" | "stale",
  ) {
    return yield* transaction(
      Effect.gen(function* () {
        const current = yield* repo.getWidget({ orgId, widgetId });
        if (Option.isNone(current)) return yield* notFound;
        const card = yield* decodeCard(current.value.state);
        const next = {
          ...card,
          items: card.items.map((item) => (item.itemId === itemId ? { ...item, undo } : item)),
        };
        const widget = yield* repo.updateWidget({
          ...current.value,
          audience: "owner",
          state: yield* encodeCard(next),
          expectedRevision: current.value.revision,
          updatedAt: yield* now,
        });
        yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId, widget }));
        return next;
      }),
    );
  });

  const undo = Effect.fn("AvalonMemoryChanges.undo")(
    function* (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonMemoryUndoInput,
      checkKey?: Effect.Effect<void, AvalonChatError>,
    ) {
      const person = people.find((candidate) => candidate.orgId === input.orgId);
      if (person === undefined) return yield* notFound;
      if (checkKey !== undefined) {
        yield* checkKey;
        if (!(yield* ownerLevel(input.orgId, person.personId).pipe(provideSql)))
          return yield* notAllowed;
      }
      const widget = yield* repo.getWidget({ orgId: input.orgId, widgetId: input.widgetId });
      if (Option.isNone(widget) || widget.value.type !== AVALON_MEMORY_CHANGES_CARD)
        return yield* notFound;
      const card = yield* decodeCard(widget.value.state);
      const owner = yield* ownerChat(input.orgId, card.agentId);
      if (
        owner === undefined ||
        owner.owner !== person.personId ||
        owner.chatId !== widget.value.chatId
      )
        return yield* notAllowed;
      const item = card.items.find((candidate) => candidate.itemId === input.itemId);
      if (item === undefined) return yield* notFound;
      let codingAgent: MemoryUndo["codingAgent"];
      if (checkKey !== undefined) {
        const reachableItem = Effect.fn("AvalonMemoryChanges.undoReachable")(function* (
          locked: MemoryItem | undefined,
        ) {
          const snapshot = (yield* port?.snapshot?.(input.orgId) ?? Effect.undefined) ?? [];
          const now = yield* Clock.currentTimeMillis;
          const matches = current(snapshot, now).filter((one) => one.head.id === input.itemId);
          const [known] = matches;
          const labels = yield* storedLabels(input.orgId).pipe(provideSql);
          if (known === undefined || matches.length !== 1 || visibility(known, labels) !== "team")
            return yield* notFound;
          if (
            locked !== undefined &&
            (locked.head.id !== input.itemId ||
              current([locked], now).length !== 1 ||
              visibility(locked, labels) !== "team")
          )
            return yield* notFound;
        }, failed);
        yield* reachableItem(undefined);
        codingAgent = {
          personId: person.personId,
          admit: Effect.fn("AvalonMemoryChanges.admitUndo")(
            function* (locked) {
              yield* checkKey;
              const owns = yield* ownerChat(input.orgId, card.agentId);
              if (
                !(yield* ownerLevel(input.orgId, person.personId).pipe(provideSql)) ||
                owns?.owner !== person.personId ||
                owns.chatId !== owner.chatId
              )
                return yield* notAllowed;
              yield* reachableItem(locked);
            },
            transaction,
            failed,
          ),
        };
      }
      if (item.undo === "undone") return { card };
      if (item.undo === "stale") return yield* stale;
      if (port === undefined) return yield* unavailable;
      const result = yield* port
        .undo(input.orgId, {
          agentId: card.agentId,
          itemId: item.itemId,
          path: item.path,
          branch: card.branch,
          base: card.base,
          commit: card.commit,
          ...(codingAgent === undefined ? {} : { codingAgent }),
        })
        .pipe(
          Effect.catchIf(
            (error) => !isAvalonChatError(error),
            (error) =>
              Effect.logWarning("Avalon memory undo failed", { errorTag: error._tag }).pipe(
                Effect.andThen(
                  Effect.fail(
                    error._tag === "MemorySecretBlocked"
                      ? refused("invalid_state", "The earlier version looks like it has a secret.")
                      : unavailable,
                  ),
                ),
              ),
          ),
        );
      const next = yield* mark(
        input.orgId,
        input.widgetId,
        item.itemId,
        result._tag === "undone" ? "undone" : "stale",
      );
      if (result._tag === "stale") return yield* stale;
      return { card: next };
    },
    Effect.catchIf(
      (error) => !isAvalonChatError(error),
      (error) =>
        Effect.logWarning("Avalon memory changes failed", error).pipe(
          Effect.andThen(Effect.fail(unavailable)),
        ),
    ),
  );

  return AvalonMemoryChanges.of({
    undo,
    list: Effect.fn("AvalonMemoryChanges.list")(function* (people, input) {
      // Its pure reads skip the one writer every socket's non-read RPC queues on.
      const { person, port } = yield* ownerOf(people, input.orgId).pipe(NodeSqliteClient.readOnly);
      const all = yield* port.items(input.orgId);
      const at = yield* Clock.currentTimeMillis;
      const items = input.forgotten === true ? forgottenOnes(all, at) : current(all, at);
      const labels = yield* storedLabels(input.orgId).pipe(
        NodeSqliteClient.readOnly,
        Effect.flatMap((stored) => bindSuggestions(input.orgId, items, stored)),
        provideSql,
      );
      const provenance = yield* provenanceOf(input.orgId, person.personId, items).pipe(
        NodeSqliteClient.readOnly,
      );
      const outside = yield* outsideOf(input.orgId, person.personId, items).pipe(
        NodeSqliteClient.readOnly,
      );
      const [run] = yield* sql<{ ownerDate: string; failure: string | null }>`
        SELECT owner_date AS "ownerDate", failure FROM avalon_dream_runs
        WHERE org_id = ${input.orgId} AND status = 'succeeded'
        ORDER BY owner_date DESC
        LIMIT 1`.pipe(NodeSqliteClient.readOnly);
      const count =
        run?.failure?.split("\n").filter((line) => line.startsWith(DREAM_LEFT_OUT_PREFIX)).length ??
        0;
      return {
        items: items.map((item) => listed(item, labels, provenance, outside)),
        teamMemory: labels.teamMemory,
        ...(run !== undefined && count > 0
          ? { nightlyLeftOut: { ownerDate: run.ownerDate, count } }
          : {}),
      };
    }, failed),
    setVisibility: Effect.fn("AvalonMemoryChanges.setVisibility")(function* (people, input) {
      const { person, port } = yield* ownerOf(people, input.orgId);
      const known = (yield* port.items(input.orgId)).filter(
        (item) => item.head.id === input.itemId,
      );
      const [item] = known;
      if (item === undefined || known.length !== 1) return yield* notFound;
      // The team is let know only these words, and only if they are the listed version.
      const words = fingerprint(item);
      if (!input.onlyOwner && input.version !== words) return yield* changed;
      // Held first, so "only you" is true from this moment whatever the commit below does.
      if (input.onlyOwner) yield* hold(input.orgId, input.itemId).pipe(provideSql);
      const { head } = yield* port.relabel(input.orgId, {
        itemId: input.itemId,
        sensitive: input.onlyOwner,
        person: person.personId,
      });
      const next = { head, body: item.body };
      if (!input.onlyOwner) {
        if (fingerprint(next) !== words) return yield* changed;
        yield* authorise(input.orgId, input.itemId, words, "owner_setting").pipe(provideSql);
      }
      return {
        item: listed(
          next,
          yield* storedLabels(input.orgId).pipe(provideSql),
          yield* provenanceOf(input.orgId, person.personId, [next]),
          yield* outsideOf(input.orgId, person.personId, [next]),
        ),
      };
    }, failed),
    confirmSuggestions: Effect.fn("AvalonMemoryChanges.confirmSuggestions")(function* (
      people,
      input,
    ) {
      const { person, port } = yield* ownerOf(people, input.orgId);
      const items = current(yield* port.items(input.orgId), yield* Clock.currentTimeMillis);
      const labels = yield* storedLabels(input.orgId).pipe(provideSql);
      const asked = new Set<string>(input.itemIds);
      // Confirmed only as the version listed; one sent without it stays suggested.
      const listedAs = new Map(Object.entries(input.versions));
      const counts = new Map<string, number>();
      for (const { head } of items) counts.set(head.id, (counts.get(head.id) ?? 0) + 1);
      // Still suggested as these very words (`visibility`), and they are the words listed.
      const chosen = items.filter(
        (item) =>
          asked.has(item.head.id) &&
          counts.get(item.head.id) === 1 &&
          visibility(item, labels) === "suggested" &&
          listedAs.get(item.head.id) === fingerprint(item),
      );
      const confirmed = [];
      for (const item of chosen) {
        // The file records who let the team know it; the stored row is what decides it.
        const { head } = yield* port.relabel(input.orgId, {
          itemId: item.head.id,
          sensitive: false,
          person: person.personId,
        });
        const next = { head, body: item.body };
        // Still suggested above, so these are the words suggested and listed; nothing else.
        const words = fingerprint(item);
        if (fingerprint(next) !== words) continue;
        yield* authorise(input.orgId, item.head.id, words, "owner_confirmed").pipe(provideSql);
        confirmed.push(next);
      }
      const after = yield* storedLabels(input.orgId).pipe(provideSql);
      const provenance = yield* provenanceOf(input.orgId, person.personId, confirmed);
      const outside = yield* outsideOf(input.orgId, person.personId, confirmed);
      return { items: confirmed.map((item) => listed(item, after, provenance, outside)) };
    }, failed),
    forget: Effect.fn("AvalonMemoryChanges.forget")(function* (people, input) {
      const { port } = yield* ownerOf(people, input.orgId);
      const known = (yield* port.items(input.orgId)).filter(
        (item) => item.head.id === input.itemId,
      );
      if (known.length !== 1) return yield* notFound;
      yield* port.retire(input.orgId, { itemId: input.itemId, by: "owner" });
      // A conversation that already read it, and the summary it left, must not carry it on: each
      // agent's next turn starts from its chat.
      yield* sql`DELETE FROM avalon_session_seen WHERE org_id = ${input.orgId}`;
      return { itemId: input.itemId };
    }, failed),
    restore: Effect.fn("AvalonMemoryChanges.restore")(function* (people, input) {
      const { port } = yield* ownerOf(people, input.orgId);
      const known = forgottenOnes(
        yield* port.items(input.orgId),
        yield* Clock.currentTimeMillis,
      ).filter((item) => item.head.id === input.itemId);
      if (known.length !== 1) return yield* notFound;
      yield* port.restore(input.orgId, { itemId: input.itemId });
      return { itemId: input.itemId };
    }, failed),
    recordDecision: Effect.fn("AvalonMemoryChanges.recordDecision")(function* (orgId, decision) {
      if (port === undefined) return;
      const saved = yield* port.recordDecision(orgId, decision).pipe(Effect.result);
      if (saved._tag === "Failure")
        yield* Effect.logWarning("Avalon couldn't save a decision to memory", {
          orgId,
          itemId: decision.itemId,
          errorTag: saved.failure._tag,
        });
    }),
    search: Effect.fn("AvalonMemoryChanges.search")(function* (people, input) {
      const words = searchWords(input.text);
      const allowed = yield* ownerOf(people, input.orgId).pipe(Effect.result);
      if (words.length === 0 || allowed._tag === "Failure") return [];
      const { port } = allowed.success;
      const all =
        input.snapshot === true
          ? yield* port.snapshot?.(input.orgId) ?? Effect.undefined
          : yield* port.items(input.orgId).pipe(
              Effect.tapError((error) =>
                Effect.logWarning("Avalon memory search failed", { errorTag: error._tag }),
              ),
              Effect.mapError(() => unavailable),
            );
      if (all === undefined) return [];
      const now = yield* Clock.currentTimeMillis;
      const labels =
        input.teamOnly === true
          ? yield* storedLabels(input.orgId).pipe(
              provideSql,
              Effect.tapError((error) =>
                Effect.logWarning("Avalon memory search failed", { errorTag: error._tag }),
              ),
              Effect.mapError(() => unavailable),
            )
          : undefined;
      return current(all, now)
        .flatMap((item): ReadonlyArray<AvalonMemoryHit> => {
          if (labels !== undefined && visibility(item, labels) !== "team") return [];
          const text = `${item.head.title}\n${item.head.what ?? ""}\n${item.body}`;
          const lower = text.toLowerCase();
          if (!words.every((word) => lower.includes(word))) return [];
          const body = oneLine(item.head.what ?? item.body);
          const recordedAt = Date.parse(item.head.recorded_at);
          return [
            {
              itemId: item.head.id,
              title: item.head.title,
              snippet: cutText(body, SEARCH_SNIPPET, { trimEnd: true }),
              sensitive: item.head.sensitive !== false,
              recordedAt: Number.isFinite(recordedAt) ? recordedAt : 0,
              saidBy: item.head.said_by,
              trust: item.head.trust,
              from:
                item.head.shared_from === undefined
                  ? null
                  : {
                      name: item.head.shared_from.name,
                      chatName: item.head.shared_from.chat_name,
                    },
            },
          ];
        })
        .toSorted((a, b) => b.recordedAt - a.recordedAt || a.itemId.localeCompare(b.itemId))
        .slice(input.offset ?? 0, (input.offset ?? 0) + input.limit);
    }),
    readRules: Effect.fn("AvalonMemoryChanges.readRules")(function* (session, input) {
      yield* rulesOwner(session, input.orgId);
      if (port?.readRulesBook === undefined) return yield* unavailable;
      const book = yield* port.readRulesBook(input.orgId).pipe(Effect.result);
      yield* rulesOwner(session, input.orgId);
      return yield* Effect.fromResult(book).pipe(
        Effect.mapError((error) =>
          error._tag === "AvalonMemoryRulesTooLarge" ? error : unavailable,
        ),
      );
    }),
    exportRules: Effect.fn("AvalonMemoryChanges.exportRules")(function* (people, input) {
      const { port } = yield* exportOwnerOf(people, input.orgId).pipe(NodeSqliteClient.readOnly);
      if (port.readRulesBook === undefined) return yield* unavailable;
      return yield* port.readRulesBook(input.orgId);
    }, failed),
    exportItems: Effect.fn("AvalonMemoryChanges.exportItems")(function* (people, input) {
      const { port } = yield* exportOwnerOf(people, input.orgId).pipe(NodeSqliteClient.readOnly);
      const all = yield* port.items(input.orgId);
      return current(all, yield* Clock.currentTimeMillis).map((item) => ({
        itemId: item.head.id,
        title: item.head.title,
        preview: previewOf(item),
        body: item.body,
      }));
    }, failed),
    saveRules: Effect.fn("AvalonMemoryChanges.saveRules")(function* (session, input) {
      const check = rulesOwner(session, input.orgId);
      yield* check;
      if (port?.saveRulesBook === undefined) return yield* unavailable;
      return yield* port
        .saveRulesBook(input, check)
        .pipe(
          Effect.mapError((error) =>
            error._tag === "AvalonMemoryRulesChanged" ||
            error._tag === "AvalonMemoryRulesPairAgain" ||
            error._tag === "AvalonMemoryRulesTooLarge" ||
            error._tag === "AvalonChatError"
              ? error
              : unavailable,
          ),
        );
    }),
    setTeamMemory: Effect.fn("AvalonMemoryChanges.setTeamMemory")(function* (people, input) {
      const { person } = yield* ownerOf(people, input.orgId);
      yield* setTeamMemory(input.orgId, input.on, person.personId).pipe(provideSql);
      return { teamMemory: input.on };
    }, failed),
    currentItems: Effect.fn("AvalonMemoryChanges.currentItems")(function* (orgId) {
      if (port === undefined) return [];
      const snap = port.snapshot === undefined ? undefined : yield* port.snapshot(orgId);
      if (snap !== undefined) return snap;
      return yield* port.items(orgId).pipe(Effect.orElseSucceed(() => []));
    }),
    attachWriter: Effect.fn("AvalonMemoryChanges.attachWriter")(function* (next) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          port = next;
        }),
        () =>
          Effect.sync(() => {
            if (port === next) port = undefined;
          }),
      );
    }),
  });
});

export const layer = Layer.effect(AvalonMemoryChanges, make);
