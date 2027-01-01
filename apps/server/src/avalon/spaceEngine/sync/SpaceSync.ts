import { AvalonChatError, type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_SYNC_EVERY } from "@t3tools/contracts/avalonEngineSync";
import type {
  AvalonEngineAppLink,
  AvalonEngineAppLinkInput,
  AvalonEngineSourceLine,
  AvalonEngineSources,
  AvalonEngineSourcesInput,
  AvalonEngineSync,
  AvalonEngineSyncPlan,
  AvalonEngineSyncReadInput,
  AvalonEngineSyncs,
  AvalonEngineSyncSaveInput,
  AvalonEngineSyncsInput,
  AvalonEngineSyncTry,
  AvalonEngineSyncTryInput,
  AvalonEngineSyncTurnInput,
  AvalonEngineSyncWhy,
} from "@t3tools/contracts/avalonEngineSync";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as Scheduler from "../../../scheduling/Scheduler.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import { cappedBackoffMs, HOUR_MS, MINUTE_MS } from "../../durations.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { ownerZone } from "../../work/recordRows.ts";
import type { C } from "../lang.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { rightsOf } from "../service/rights.ts";
import { opensAll } from "../sight.ts";
import { type SpaceAsker, SpaceEngine } from "../service/SpaceEngine.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { kindWords, labelOf } from "../service/words.ts";
import { settledAs } from "../settled.ts";
import type { SpaceNote } from "../types.ts";
import { addressOf, MOST_PAGES, MOST_ROWS, readPage, type Row } from "./answer.ts";
import { applyRows } from "./apply.ts";
import { unfed } from "./fed.ts";
import { syncVia } from "./road.ts";
import {
  encodeLast,
  encodeSyncPlan,
  keptBy,
  othersHere,
  standing,
  standOf,
  stillStands,
  type Sync,
  syncById,
  syncsDue,
  syncsIn,
} from "./rows.ts";
import { suggest } from "./suggest.ts";
import { fillable, notKept, readingOf, serviceWho, unfilled } from "./values.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

/** Keeps kinds of a Space in step with a connected service, on a clock and without any model. */
export class SpaceSync extends Context.Service<
  SpaceSync,
  {
    readonly list: (people: People, input: AvalonEngineSyncsInput) => Answer<AvalonEngineSyncs>;
    readonly tryOut: (
      people: People,
      input: AvalonEngineSyncTryInput,
    ) => Answer<AvalonEngineSyncTry>;
    readonly save: (people: People, input: AvalonEngineSyncSaveInput) => Answer<AvalonEngineSync>;
    readonly turn: (
      people: People,
      input: AvalonEngineSyncTurnInput,
    ) => Answer<{ readonly sync?: AvalonEngineSync }>;
    readonly read: (
      people: People,
      input: AvalonEngineSyncReadInput,
    ) => Answer<AvalonEngineSourceLine>;
    readonly link: (
      people: People,
      input: AvalonEngineAppLinkInput,
    ) => Answer<{ readonly link?: AvalonEngineAppLink }>;
    readonly sources: (
      people: People,
      input: AvalonEngineSourcesInput,
    ) => Answer<AvalonEngineSources>;
    /** Reads every one that is due and ends with the last of them. The clock waits for none. */
    readonly sweep: Effect.Effect<void>;
  }
>()("t3/avalon/spaceEngine/sync/SpaceSync") {}

/** How many services are read at the same time, for every company on this host. */
const TOGETHER = 3;
const DUE_ROWS = 50;
/** Nobody asks for it to be read again sooner than this. */
const ASKED_APART_MS = MINUTE_MS;
/** A list not read whole by now isn't going to be. */
const LONGEST_READ = "10 minutes";
const LONGEST_WAIT_MS = 6 * HOUR_MS;
/** Told from what is saved here alone, so looking again soon asks nobody anything. */
const KNOWN_HERE: ReadonlySet<AvalonEngineSyncWhy> = new Set([
  "disconnected",
  "connection_paused",
  "signed_out",
  "tool_gone",
  "tool_changed",
  "not_allowed",
  "space_paused",
  "space_changed",
]);

const ownersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can connect a Space to a service.",
});
const notFound = new AvalonChatError({ reason: "not_found", message: "You can't open this." });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const settled = settledAs("A Space's connected service failed");

const PARTS = 250;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const engine = yield* SpaceEngine;
  const store = yield* SpaceRecords;
  const connections = yield* AvalonConnections;
  const scheduler = yield* Effect.serviceOption(Scheduler.Scheduler);
  const scope = yield* Effect.scope;
  const permits = yield* Semaphore.make(TOGETHER);
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const running = new Map<string, Fiber.Fiber<void>>();
  const askedAt = new Map<string, number>();
  const keyOf = (sync: Pick<Sync, "orgId" | "syncId">) => `${sync.orgId}\0${sync.syncId}`;

  const around = Effect.fn("SpaceSync.around")(function* (orgId: AvalonOrgId) {
    const { country } = yield* companyFacts(orgId);
    return { home: yield* homeCurrency(orgId), zone: yield* ownerZone(orgId), country };
  });

  /** Why this plan can't keep its kind, in words for an owner. */
  const misfit = (c: C, plan: AvalonEngineSyncPlan): string | undefined => {
    const kind = c.kinds[plan.kind];
    if (kind === undefined || kind.space !== plan.space) return "This Space no longer has these.";
    const no = notKept(kind);
    if (no !== undefined) return no;
    const fields = fillable(c, plan.kind);
    const mapped = new Set(plan.fields.map((one) => one.field));
    if (mapped.size !== plan.fields.length) return "A field can be filled from one place only.";
    for (const { field } of plan.fields)
      if (!fields.some((one) => one.name === field))
        return `“${labelOf(field, kind.fields[field]?.d)}” can't be filled by a service.`;
    const open = unfilled(kind, fields, mapped);
    return open === undefined
      ? undefined
      : `“${labelOf(open, kind.fields[open]?.d)}” always has to be filled. Say what fills it.`;
  };

  /** Every page of what it lists, or why not. Nothing is written until all of it is here. */
  const readAll = Effect.fn("SpaceSync.readAll")(function* (sync: Sync) {
    const { plan } = sync;
    const rows: Array<Row> = [];
    const seen = new Set<string>();
    let asOf: number | undefined;
    let cursor: string | undefined;
    for (let page = 0; page < MOST_PAGES; page += 1) {
      const got = yield* connections.spaceRead({
        orgId: sync.orgId as AvalonOrgId,
        connectionId: plan.connectionId,
        tool: plan.tool,
        args: { ...plan.ask, ...(cursor === undefined ? {} : { cursor }) },
      });
      if (got._tag === "none") return got;
      const read = readPage(got.value);
      if (read === undefined) return { _tag: "none", why: "answer" } as const;
      for (const row of read.rows) rows.push(row);
      if (rows.length > MOST_ROWS) return { _tag: "none", why: "too_many" } as const;
      if (read.asOf !== undefined) asOf = Math.min(asOf ?? read.asOf, read.asOf);
      if (read.next === undefined)
        return { _tag: "rows", rows, whole: read.whole, asOf, label: got.label } as const;
      // One that hands out the same place again would never end.
      if (seen.has(read.next)) return { _tag: "none", why: "answer" } as const;
      seen.add(read.next);
      cursor = read.next;
      if (!(yield* stillStands(sync))) return { _tag: "stopped" } as const;
    }
    return { _tag: "none", why: "too_many" } as const;
  });

  /** Says why it wasn't read, and when to look again: soon when that is told here, later each time otherwise. */
  const waits = Effect.fn("SpaceSync.waits")(function* (
    sync: Sync,
    why: AvalonEngineSyncWhy,
    waitMs?: number,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const isKnown = KNOWN_HERE.has(why);
    const tries = isKnown ? sync.tries : sync.tries + 1;
    const wait = isKnown
      ? MINUTE_MS
      : Math.max(
          waitMs ?? 0,
          // One bad moment shouldn't cost a list read twice a day half of that day.
          cappedBackoffMs(
            Math.min(sync.plan.every, AVALON_SYNC_EVERY.usual) * MINUTE_MS,
            tries - 1,
            LONGEST_WAIT_MS,
          ),
        );
    yield* sql`UPDATE avalon_engine_syncs SET why = ${why}, tries = ${tries},
        next_at = ${now + Math.min(wait, 24 * HOUR_MS)}
      WHERE org_id = ${sync.orgId} AND sync_id = ${sync.syncId} AND state = 'on'
        AND plan_json = ${sync.planJson}`;
  });

  const readOne = Effect.fn("SpaceSync.readOne")(function* (due: Sync) {
    // It may have been turned off, or read already, since it was seen to be due.
    const sync = yield* syncById(due.orgId, due.syncId);
    if (sync === undefined || sync.state !== "on") return;
    const orgId = sync.orgId as AvalonOrgId;
    if (!(yield* ownerLevel(orgId, AvalonPersonId.make(sync.by)))) {
      yield* sql`UPDATE avalon_engine_syncs SET state = 'paused', why = 'owner_left'
        WHERE org_id = ${orgId} AND sync_id = ${sync.syncId} AND state = 'on'`;
      return;
    }
    const company = yield* store.company(orgId);
    if (company.paused.has(sync.space)) return yield* waits(sync, "space_paused");
    if (misfit(unfed(company.c), sync.plan) !== undefined)
      return yield* waits(sync, "space_changed");
    const got = yield* readAll(sync);
    if (got._tag === "stopped") return;
    if (got._tag === "none")
      return yield* waits(sync, got.why, "waitMs" in got ? got.waitMs : undefined);
    const readAt = yield* Clock.currentTimeMillis;
    const reading = readingOf(unfed(company.c), sync.plan, yield* around(orgId));
    const done = yield* applyRows(store, sync, reading, got.rows, got.whole);
    if (done._tag === "stopped") return;
    const isWhole = got.whole && done.idless === 0;
    const now = yield* Clock.currentTimeMillis;
    // Each time none of a list can be kept, what people had goes and comes back: less often then.
    const tries = done.filled || got.rows.length === 0 ? 0 : sync.tries + 1;
    const every = sync.plan.every * MINUTE_MS;
    const wait = Math.max(every, cappedBackoffMs(every, tries, LONGEST_WAIT_MS));
    yield* sql`UPDATE avalon_engine_syncs SET why = ${isWhole ? null : "partial"}, tries = ${tries},
        filled_at = COALESCE(filled_at, ${done.filled ? now : null}), last_json = ${encodeLast(done.last)},
        read_at = ${isWhole ? readAt : sync.readAt}, as_of = ${isWhole ? (got.asOf ?? null) : sync.asOf},
        label = ${got.label}, next_at = ${now + wait}
      WHERE org_id = ${orgId} AND sync_id = ${sync.syncId} AND state = 'on'
        AND plan_json = ${sync.planJson}`;
  });

  /** Starts a read unless one is under way, and gives the one that is. */
  const start = Effect.fn("SpaceSync.start")(function* (sync: Sync) {
    const key = keyOf(sync);
    const had = running.get(key);
    if (had !== undefined) return had;
    const fiber = yield* readOne(sync).pipe(
      Effect.timeoutOrElse({ duration: LONGEST_READ, orElse: () => waits(sync, "unreachable") }),
      Effect.catchCause((cause) =>
        Effect.logWarning("A Space couldn't be read from its service", {
          org: sync.orgId,
          sync: sync.syncId,
          cause,
        }).pipe(Effect.andThen(waits(sync, "failed")), Effect.ignore),
      ),
      permits.withPermits(1),
      Effect.ensuring(Effect.sync(() => running.delete(key))),
      withSql,
      Effect.forkIn(scope),
    );
    if (fiber.pollUnsafe() === undefined) running.set(key, fiber);
    return fiber;
  });
  const begin = Effect.gen(function* () {
    const due = yield* syncsDue(yield* Clock.currentTimeMillis, DUE_ROWS);
    return yield* Effect.forEach(due, start);
  }).pipe(withSql);
  if (Option.isSome(scheduler))
    yield* scheduler.value.register("avalon-engine-syncs", Effect.asVoid(begin));
  const sweep = begin.pipe(
    Effect.flatMap((fibers) => Effect.forEach(fibers, Fiber.join, { discard: true })),
    Effect.ignore,
  );

  const ownerAsks = Effect.fn("SpaceSync.ownerAsks")(function* (
    people: People,
    orgId: AvalonOrgId,
  ) {
    const asker = yield* engine.asker(people, orgId);
    if (!asker.who.owner) return yield* ownersOnly;
    return asker;
  });
  const ownSync = Effect.fn("SpaceSync.ownSync")(function* (
    people: People,
    { orgId, syncId }: { readonly orgId: AvalonOrgId; readonly syncId: string },
  ) {
    const asker = yield* ownerAsks(people, orgId);
    const sync = yield* syncById(orgId, syncId);
    if (sync === undefined) return yield* notFound;
    return { asker, sync };
  });

  const manyOf = (c: C, kind: string) => kindWords(kind, (c.kinds[kind]?.d ?? {}) as never).many;
  const isReading = (sync: Sync) => running.has(keyOf(sync)) && { reading: true as const };
  const whyOf = ({ why }: Sync) => (why === null ? {} : { why: why as AvalonEngineSyncWhy });
  const viewOf = Effect.fn("SpaceSync.viewOf")(function* (c: C, sync: Sync) {
    return {
      syncId: sync.syncId,
      plan: sync.plan,
      label: sync.label,
      kindLabel: manyOf(c, sync.kind),
      state: sync.state as AvalonEngineSync["state"],
      ...(sync.readAt === null ? {} : { readAt: sync.readAt }),
      ...(sync.state === "on" ? { nextAt: sync.nextAt } : {}),
      ...isReading(sync),
      ...whyOf(sync),
      ...(sync.last === undefined ? {} : { last: sync.last }),
      ...(yield* standing(sync)),
    } satisfies AvalonEngineSync;
  });
  const linkOf = Effect.fn("SpaceSync.linkOf")(function* (orgId: AvalonOrgId, space: string) {
    const [link] = yield* sql<AvalonEngineAppLink>`SELECT name, url FROM avalon_engine_app_links
      WHERE org_id = ${orgId} AND space = ${space}`;
    return link === undefined ? {} : { link };
  });

  const list = Effect.fn("SpaceSync.list")(
    function* (people: People, { orgId, space }: AvalonEngineSyncsInput) {
      yield* ownerAsks(people, orgId);
      const c = unfed((yield* store.company(orgId)).c);
      const kinds = Object.values(c.kinds).filter((kind) => kind.space === space);
      if (kinds.length === 0) return yield* notFound;
      const syncs = yield* syncsIn(orgId, space);
      return {
        services: yield* connections.spaceServices(orgId),
        kinds: yield* Effect.forEach(kinds, (kind) => {
          const own = syncs.find((one) => one.kind === kind.name);
          const no = notKept(kind);
          return Effect.map(othersHere(orgId, kind.name, own?.syncId ?? ""), (others) => ({
            kind: kind.name,
            label: manyOf(c, kind.name),
            records: others.length,
            ...(no === undefined ? {} : { no }),
            fields: fillable(c, kind.name),
          }));
        }),
        syncs: yield* Effect.forEach(syncs, (sync) => viewOf(c, sync)),
        ...(yield* linkOf(orgId, space)),
      } satisfies AvalonEngineSyncs;
    },
    withSql,
    settled,
  );

  const tryOut = Effect.fn("SpaceSync.tryOut")(
    function* (people: People, input: AvalonEngineSyncTryInput) {
      const { orgId, space, kind, connectionId, tool, ask } = input;
      yield* ownerAsks(people, orgId);
      const c = unfed((yield* store.company(orgId)).c);
      if (c.kinds[kind]?.space !== space) return yield* notFound;
      const got = yield* connections.spaceRead({ orgId, connectionId, tool, args: ask });
      if (got._tag === "none") return { _tag: "problem", why: got.why } as const;
      const page = readPage(got.value);
      if (page === undefined) return { _tag: "problem", why: "answer" } as const;
      const plan = {
        space,
        kind,
        connectionId,
        tool,
        ask,
        id: "",
        fields: [],
        every: AVALON_SYNC_EVERY.usual,
      };
      return suggest(c, page, readingOf(c, plan, yield* around(orgId)));
    },
    withSql,
    settled,
  );

  const noted = (
    asker: SpaceAsker,
    { space, kind }: Pick<Sync, "space" | "kind">,
    label: string,
    act: Extract<SpaceNote, { readonly did: "service" }>["act"],
  ) => store.serviceNoted(asker.org, asker.who.id, { did: "service", space, kind, label, act });

  const save = Effect.fn("SpaceSync.save")(
    function* (people: People, { orgId, syncId, plan, away }: AvalonEngineSyncSaveInput) {
      const asker = yield* ownerAsks(people, orgId);
      const c = unfed((yield* store.company(orgId)).c);
      const no = misfit(c, plan);
      if (no !== undefined) return yield* invalid(no);
      const service = (yield* connections.spaceServices(orgId)).find(
        (one) => one.connectionId === plan.connectionId,
      );
      if (service === undefined || !service.tools.some((one) => one.tool === plan.tool))
        return yield* invalid("That service can't be read like this any more. Look again.");
      const now = yield* Clock.currentTimeMillis;
      const saved = yield* sql.withTransaction(
        Effect.gen(function* () {
          const had = (yield* syncsIn(orgId, plan.space)).filter((one) => one.kind === plan.kind);
          const live = had.find((one) => one.state !== "ended");
          const old = had.find((one) => one.syncId === syncId);
          if (syncId !== undefined && old === undefined) return yield* notFound;
          if (live !== undefined && live.syncId !== syncId)
            return yield* invalid(`${live.label} already keeps these up to date.`);
          const isSame =
            old !== undefined &&
            old.connectionId === plan.connectionId &&
            old.plan.tool === plan.tool &&
            old.plan.id === plan.id &&
            Equal.equals(old.plan.ask, plan.ask);
          // While it keeps them, another list goes on with the same records: the next whole read says
          // which of them are still listed. Once disconnected they are people's, and only its own list
          // takes them up again.
          const goesOn = old !== undefined && (isSame || old.state !== "ended");
          const isOnSame = isSame && old.state !== "ended";
          const id = goesOn
            ? old.syncId
            : `sync_${SecureRandom.uuidV4Unsafe().replaceAll("-", "").slice(0, 16)}`;
          const others = yield* othersHere(orgId, plan.kind, id);
          if (others.length > away)
            return yield* invalid(
              "There are more records here now than you were shown. Look again before they are put away.",
            );
          if (goesOn)
            yield* sql`UPDATE avalon_engine_syncs SET plan_json = ${encodeSyncPlan(plan)},
                connection_id = ${plan.connectionId}, label = ${service.label}, state = 'on',
                why = NULL, by_id = ${asker.who.id}, tries = 0, next_at = ${now},
                filled_at = ${isOnSame ? old.filledAt : null}
                ${isSame ? sql`` : sql`, read_at = NULL, as_of = NULL, last_json = NULL`}
              WHERE org_id = ${orgId} AND sync_id = ${id}`;
          else {
            yield* sql`UPDATE avalon_engine_syncs SET state = 'removed'
              WHERE org_id = ${orgId} AND kind = ${plan.kind} AND state <> 'removed'`;
            yield* sql`INSERT INTO avalon_engine_syncs (org_id, sync_id, space, kind, connection_id,
                label, plan_json, state, by_id, made_at, next_at)
              VALUES (${orgId}, ${id}, ${plan.space}, ${plan.kind}, ${plan.connectionId},
                ${service.label}, ${encodeSyncPlan(plan)}, 'on', ${asker.who.id}, ${now}, ${now})`;
          }
          yield* noted(
            asker,
            plan,
            service.label,
            goesOn && old.state !== "ended" ? "changed" : "began",
          );
          return (yield* syncById(orgId, id))!;
        }),
      );
      yield* start(saved);
      return yield* viewOf(c, saved);
    },
    withSql,
    settled,
  );

  /** Takes out what it brought and brings back what was put away for it, a part at a time. */
  const undone = Effect.fn("SpaceSync.undone")(function* (sync: Sync) {
    const { orgId: org, syncId, label } = sync;
    const who = serviceWho(syncId);
    const { brought, away } = yield* keptBy(sync);
    const inParts = Effect.fnUntraced(function* (ids: ReadonlyArray<string>, isOut: boolean) {
      for (let at = 0; at < ids.length; at += PARTS) {
        const records = ids.slice(at, at + PARTS).map((id) => ({ id, rev: 0 }));
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const ask = {
              via: syncVia(isOut ? "sync-away" : "sync-back", syncId, label),
              records,
              feeding: true as const,
            };
            const went = yield* isOut
              ? store.takeBack(org, who, ask)
              : store.putBack(org, who, ask);
            if ("no" in went) return yield* invalid(went.no);
            yield* sql`DELETE FROM avalon_engine_sync_rows WHERE org_id = ${org}
                AND sync_id = ${syncId} AND record_id IN ${sql.in(records.map((one) => one.id))}`;
          }),
        );
        yield* Effect.yieldNow;
      }
    });
    yield* inParts(brought, true);
    yield* inParts(away, false);
  });

  const turn = Effect.fn("SpaceSync.turn")(
    function* (people: People, { orgId, syncId, to }: AvalonEngineSyncTurnInput) {
      const { asker, sync } = yield* ownSync(people, { orgId, syncId });
      const c = unfed((yield* store.company(orgId)).c);
      if (to === "on" && sync.state === "ended")
        return yield* invalid("Set it up again to go on from here.");
      if (sync.state !== to) {
        const now = yield* Clock.currentTimeMillis;
        // Taking out may end halfway. It is then disconnected, and what is left can be taken out again.
        const state = to === "removed" ? "ended" : to;
        yield* sql.withTransaction(
          sql`UPDATE avalon_engine_syncs SET state = ${state}, why = NULL,
              ${to === "on" ? sql`by_id = ${asker.who.id}, tries = 0, next_at = ${now},` : sql``}
              label = label
            WHERE org_id = ${orgId} AND sync_id = ${syncId}`.pipe(
            Effect.andThen(
              noted(
                asker,
                sync,
                sync.label,
                to === "on" ? "resumed" : to === "paused" ? "paused" : to,
              ),
            ),
          ),
        );
      }
      if (to === "removed") {
        yield* undone(sync);
        yield* sql`UPDATE avalon_engine_syncs SET state = 'removed'
          WHERE org_id = ${orgId} AND sync_id = ${syncId}`;
        return {};
      }
      const now = (yield* syncById(orgId, syncId))!;
      if (to === "on") yield* start(now);
      return { sync: yield* viewOf(c, now) };
    },
    withSql,
    settled,
  );

  /** What somebody who may open this kind is told of where it comes from. */
  const lineOf = Effect.fn("SpaceSync.lineOf")(function* (asker: SpaceAsker, c: C, sync: Sync) {
    const rights = rightsOf(c, asker.who);
    const kind = c.kinds[sync.kind]!;
    const { state, readAt } = standOf(sync, yield* Clock.currentTimeMillis);
    // How many couldn't be kept is for who may open them all.
    const leftCount = opensAll(c, asker.who, sync.kind) ? (yield* standing(sync)).leftCount : 0;
    return {
      syncId: sync.syncId,
      kind: sync.kind,
      kindLabel: manyOf(c, sync.kind),
      label: sync.label,
      state,
      ...(readAt === undefined ? {} : { readAt }),
      ...(sync.state === "on" ? { nextAt: sync.nextAt } : {}),
      ...isReading(sync),
      ...whyOf(sync),
      leftCount,
      fields: sync.plan.fields.flatMap(({ field }) =>
        field !== "currency" && kind.fields[field] !== undefined && rights.reads(sync.kind, field)
          ? [{ name: field, label: labelOf(field, kind.fields[field]!.d) }]
          : [],
      ),
    } satisfies AvalonEngineSourceLine;
  });

  const read = Effect.fn("SpaceSync.read")(
    function* (people: People, { orgId, syncId }: AvalonEngineSyncReadInput) {
      const asker = yield* engine.asker(people, orgId);
      const sync = yield* syncById(orgId, syncId);
      const { c } = yield* store.company(orgId);
      if (sync === undefined || !rightsOf(c, asker.who).opens(sync.kind)) return yield* notFound;
      if (sync.state !== "on")
        return yield* invalid(
          sync.state === "paused" ? "This is paused. An owner can go on." : "This is disconnected.",
        );
      const now = yield* Clock.currentTimeMillis;
      const key = keyOf(sync);
      if (now - (askedAt.get(key) ?? Number.NEGATIVE_INFINITY) >= ASKED_APART_MS) {
        askedAt.set(key, now);
        // Due until it is done, so a host that goes down in the middle goes on when it is back.
        yield* sql`UPDATE avalon_engine_syncs SET next_at = MIN(next_at, ${now})
          WHERE org_id = ${orgId} AND sync_id = ${syncId}`;
        yield* start(sync);
      }
      return yield* lineOf(asker, c, sync);
    },
    withSql,
    settled,
  );

  const link = Effect.fn("SpaceSync.link")(
    function* (people: People, { orgId, space, link }: AvalonEngineAppLinkInput) {
      const asker = yield* ownerAsks(people, orgId);
      const { sources } = yield* store.company(orgId);
      if (!sources.some((one) => one.space === space)) return yield* notFound;
      if (link === null)
        yield* sql`DELETE FROM avalon_engine_app_links WHERE org_id = ${orgId} AND space = ${space}`;
      else {
        const url = addressOf(link.url);
        const name = link.name.trim();
        if (url === undefined || name === "")
          return yield* invalid("Give it a name and a web address, without a password in it.");
        const now = yield* Clock.currentTimeMillis;
        yield* sql`INSERT INTO avalon_engine_app_links (org_id, space, name, url, by_id, at)
          VALUES (${orgId}, ${space}, ${name}, ${url}, ${asker.who.id}, ${now})
          ON CONFLICT (org_id, space) DO UPDATE SET name = excluded.name, url = excluded.url,
            by_id = excluded.by_id, at = excluded.at`;
      }
      return yield* linkOf(orgId, space);
    },
    withSql,
    settled,
  );

  const sources = Effect.fn("SpaceSync.sources")(
    function* (people: People, { orgId, space, record }: AvalonEngineSourcesInput) {
      const asker = yield* engine.asker(people, orgId);
      const { c } = yield* store.company(orgId);
      const rights = rightsOf(c, asker.who);
      const opens = (kind: string) => c.kinds[kind]?.space === space && rights.opens(kind);
      if (!Object.keys(c.kinds).some(opens)) return yield* notFound;
      const syncs = (yield* syncsIn(orgId, space)).filter((one) => opens(one.kind));
      // One that still keeps a kind speaks for it; an older one that ended only while none does.
      const shown = syncs.filter(
        (one) =>
          one.state !== "ended" ||
          !syncs.some((other) => other.kind === one.kind && other.madeAt > one.madeAt),
      );
      const [row] =
        record === undefined || (yield* store.record(orgId, asker.who, record)) === undefined
          ? []
          : yield* sql<{ syncId: string; url: string | null }>`SELECT r.sync_id AS "syncId", r.url
              FROM avalon_engine_sync_rows r JOIN avalon_engine_syncs s USING (org_id, sync_id)
              WHERE r.org_id = ${orgId} AND r.record_id = ${record} AND r.was_here = 0
                AND s.state <> 'removed'`;
      return {
        lines: yield* Effect.forEach(shown, (sync) => lineOf(asker, c, sync)),
        ...(yield* linkOf(orgId, space)),
        ...(row === undefined
          ? {}
          : { record: { syncId: row.syncId, ...(row.url === null ? {} : { url: row.url }) } }),
      } satisfies AvalonEngineSources;
    },
    withSql,
    settled,
  );

  return SpaceSync.of({ list, tryOut, save, turn, read, link, sources, sweep });
});

export const layer = Layer.effect(SpaceSync, make);
