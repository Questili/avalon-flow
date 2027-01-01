import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import {
  AvalonEngineViewChoice,
  AvalonEngineViewSpec,
  type AvalonEngineSavedView,
  type AvalonEngineViewDeleteInput,
  type AvalonEngineViewKeepInput,
  type AvalonEngineViewQueryInput,
  type AvalonEngineViewQueryResult,
  type AvalonEngineViewSaveInput,
  type AvalonEngineViewsListInput,
  type AvalonEngineViewsState,
} from "@t3tools/contracts/avalonEngineViews";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { sha256Hex } from "../../shortHash.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { begin } from "../service/lists.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { fromSql, Query, type After, type Names, type Statement } from "../sql.ts";
import { pageAndSums, tallied, toRow, type Row } from "../store/answers.ts";
import { namesOf, readCatalog, type Catalog } from "../store/catalog.ts";
import { withReadSession } from "../store/readSession.ts";
import { withinLimit } from "../store/readTurns.ts";
import { everyoneNamed } from "../store/titles.ts";
import type { ListAnswer } from "../types.ts";
import { drawViewListBlock, resolveListSpec, sanitizeChoice, viewAllowed } from "./spec.ts";
import { buildViewListSql, decodeViewCursor, encodeViewCursor } from "./sqlView.ts";
import { settledAs } from "../settled.ts";

type Answer<A> = Effect.Effect<A, AvalonChatError>;

export class SpaceViews extends Context.Service<
  SpaceViews,
  {
    readonly query: (
      asker: SpaceAsker,
      input: AvalonEngineViewQueryInput,
    ) => Answer<AvalonEngineViewQueryResult>;
    readonly list: (
      asker: SpaceAsker,
      input: AvalonEngineViewsListInput,
    ) => Answer<AvalonEngineViewsState>;
    readonly save: (
      asker: SpaceAsker,
      input: AvalonEngineViewSaveInput,
    ) => Answer<AvalonEngineSavedView>;
    readonly remove: (asker: SpaceAsker, input: AvalonEngineViewDeleteInput) => Answer<void>;
    readonly keep: (asker: SpaceAsker, input: AvalonEngineViewKeepInput) => Answer<void>;
  }
>()("t3/avalon/spaceEngine/views/SpaceViews") {}

const SpecJson = Schema.fromJsonString(AvalonEngineViewSpec);
const ChoiceJson = Schema.fromJsonString(AvalonEngineViewChoice);
const decodeSpec = Schema.decodeUnknownOption(SpecJson);
const encodeSpec = Schema.encodeSync(SpecJson);
const decodeChoice = Schema.decodeUnknownOption(ChoiceJson);
const encodeChoice = Schema.encodeSync(ChoiceJson);

const notTheirs = new AvalonChatError({ reason: "not_found", message: "You can't open this." });
const ownersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can save or change a view for everyone.",
});

/** What an export reads at a time. A screen may ask for a tenth of it, as its request says. */
const MOST = 2000;
const settled = settledAs("Space views read or write failed");

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== "object" || value === null) return value;
  return Object.entries(value)
    .filter(([, held]) => held !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, held]) => [key, canonical(held)]);
};
const fingerprint = (value: unknown) => sha256Hex(JSON.stringify(canonical(value)));

type SavedRow = {
  readonly view_id: string;
  readonly owner_id: string;
  readonly shared: number;
  readonly name: string;
  readonly spec: string;
  readonly updated_at: number;
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  const run = (statement: Statement) =>
    withinLimit(sql, sql.unsafe<Row>(statement.text, statement.values as ReadonlyArray<unknown>));
  const catalogCache = new Map<
    string,
    { readonly definition: number; readonly catalog: Catalog; readonly names: Names }
  >();
  const namesFor = Effect.fn("SpaceViews.namesFor")(function* (org: string, definition: number) {
    const cached = catalogCache.get(org);
    if (cached !== undefined && cached.definition === definition) return cached.names;
    const catalog = yield* readCatalog(org);
    const names = namesOf(catalog);
    catalogCache.set(org, { definition, catalog, names });
    return names;
  });

  const query = Effect.fn("SpaceViews.query")(
    function* (asker: SpaceAsker, input: AvalonEngineViewQueryInput) {
      return yield* withReadSession(
        sql,
        asker.org,
        Effect.gen(function* () {
          const room = yield* begin(asker);
          const spec = yield* resolveListSpec(room, input);
          if (!spec) return yield* notTheirs;
          const ok = yield* viewAllowed(room, spec, {
            filters: input.filters,
            sort: input.sort,
            group: input.group,
          });
          if (!ok) return yield* notTheirs;
          const group =
            input.group === null
              ? undefined
              : (input.group ?? (spec.views[0] === "board" ? spec.boardBy : undefined));
          const size = Math.min(MOST, Math.max(1, Math.trunc(input.size ?? spec.size)));
          const names = yield* namesFor(asker.org, room.company.definition);
          const used = yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
            WHERE org_id = ${asker.org} ORDER BY code`;
          const currencies = used.map((one) => one.code);
          const moment = asker.now ?? `${asker.today}T00:00`;
          const company = room.details ?? (yield* companyFacts(asker.org));
          const ask = {
            org: asker.org,
            kind: spec.kind,
            list: spec.list?.id,
            behind: spec.behind,
            sortedAs: spec.sortedAs,
            linked: spec.linked,
            search: input.search,
            filters: input.filters,
            sort: input.sort,
            group: group ?? null,
            homeCurrency: room.home,
            company,
          };
          const askedKey = fingerprint([ask, room.company.definition]).slice(0, 12);
          const after =
            input.cursor === undefined ? undefined : decodeViewCursor(input.cursor, askedKey);
          const plan = buildViewListSql(
            room.c,
            names,
            asker.who,
            moment,
            currencies,
            { ...ask, people: input.search?.trim() ? yield* everyoneNamed(asker.org) : [] },
            after,
            size,
          );
          if (!plan) return yield* notTheirs;
          const [page, sums] = pageAndSums(yield* run(plan.asked));
          const shown = page.slice(0, size);
          const rids = shown.map((row) => row.rid as number);
          const hydrated = new Query(room.c, names, asker.who, moment, currencies, {
            ...company,
            home_currency: room.home,
          }).records(spec.kind, { rids });
          const rawRows = rids.length === 0 ? [] : yield* run(hydrated);
          const found = new Map(
            rawRows
              .map((row) => toRow(room.c, asker.who, spec.kind, hydrated, row))
              .map((one) => [one.rid, one.row]),
          );
          const last = shown.at(-1);
          const answer: ListAnswer = {
            rows: rids.flatMap((rid) => found.get(rid) ?? []),
            ...tallied(sums, plan.total?.ty),
            ...(plan.group === undefined
              ? {}
              : {
                  groups: [...Map.groupBy(sums, (row) => row.g)].map(([value, some]) => ({
                    value:
                      plan.group!.ty.t === "date"
                        ? value === null
                          ? null
                          : String(value)
                        : fromSql(plan.group!.ty, value),
                    ...tallied(some, plan.total?.ty),
                  })),
                }),
            ...(page.length > size && last
              ? {
                  next: encodeViewCursor(
                    { v: last.s as After["v"], rid: last.rid as number },
                    askedKey,
                  ),
                }
              : {}),
          };
          const block = yield* drawViewListBlock(room, spec, answer, group);
          return {
            block,
            views: [...spec.views],
            ...(spec.boardBy === undefined ? {} : { boardBy: spec.boardBy }),
            ...(spec.calendarOn === undefined ? {} : { calendarOn: spec.calendarOn }),
            many: spec.many,
          } satisfies AvalonEngineViewQueryResult;
        }).pipe(withSql),
      );
    },
    settled,
    withSql,
  );

  const list = Effect.fn("SpaceViews.list")(
    function* (asker: SpaceAsker, input: AvalonEngineViewsListInput) {
      return yield* withReadSession(
        sql,
        asker.org,
        Effect.gen(function* () {
          const room = yield* begin(asker);
          const spec = yield* resolveListSpec(room, input);
          if (!spec) return yield* notTheirs;
          const rows = yield* sql<SavedRow>`SELECT view_id, owner_id, shared, name, spec, updated_at
            FROM avalon_engine_saved_views
            WHERE org_id = ${asker.org} AND space = ${input.space} AND screen = ${input.screen}
              AND block = ${input.block} AND (shared = 1 OR owner_id = ${asker.who.id})
            ORDER BY shared DESC, name ASC, view_id ASC`;
          const people = yield* asker.people([...new Set(rows.map((row) => row.owner_id))]);
          const saved: Array<AvalonEngineSavedView> = [];
          for (const row of rows) {
            const decoded = decodeSpec(row.spec);
            if (Option.isNone(decoded)) continue;
            const parsed = decoded.value;
            // Never expose a shared view whose filters, sort or group name a field or link this viewer can't see.
            if (!(yield* viewAllowed(room, spec, parsed))) continue;
            const shared = row.shared === 1;
            const ownerName = people.get(row.owner_id);
            saved.push({
              id: row.view_id,
              name: row.name,
              shared,
              ownerId: row.owner_id,
              ...(ownerName === undefined ? {} : { ownerName }),
              spec: parsed,
              canEdit: shared ? asker.who.owner : row.owner_id === asker.who.id,
              updatedAt: row.updated_at,
            });
          }
          const [pref] = yield* sql<{
            choice: string;
          }>`SELECT choice FROM avalon_engine_view_choices
            WHERE org_id = ${asker.org} AND person_id = ${asker.who.id}
              AND space = ${input.space} AND screen = ${input.screen} AND block = ${input.block}`;
          let kept: AvalonEngineViewChoice | undefined;
          if (pref) {
            const decodedChoice = decodeChoice(pref.choice);
            if (Option.isSome(decodedChoice)) {
              const valid = new Set(saved.map((one) => one.id));
              const clean = sanitizeChoice(room, spec, decodedChoice.value, valid);
              if (Object.keys(clean).length > 0) kept = clean;
            }
          }
          return {
            views: [...spec.views],
            ...(spec.boardBy === undefined ? {} : { boardBy: spec.boardBy }),
            ...(spec.calendarOn === undefined ? {} : { calendarOn: spec.calendarOn }),
            many: spec.many,
            canShare: asker.who.owner,
            saved,
            ...(kept === undefined ? {} : { kept }),
          } satisfies AvalonEngineViewsState;
        }).pipe(withSql),
        true,
      );
    },
    settled,
    withSql,
  );

  const save = Effect.fn("SpaceViews.save")(
    function* (asker: SpaceAsker, input: AvalonEngineViewSaveInput) {
      const room = yield* begin(asker);
      const spec = yield* resolveListSpec(room, input);
      if (!spec) return yield* notTheirs;
      if (input.shared && !asker.who.owner) return yield* ownersOnly;
      if (!(yield* viewAllowed(room, spec, input.spec))) return yield* notTheirs;
      const now = yield* Clock.currentTimeMillis;
      const name = input.name.trim();
      const serialized = encodeSpec(input.spec);
      let id = input.id;
      let ownerId: string = asker.who.id;
      if (id !== undefined) {
        const [existing] = yield* sql<{
          owner_id: string;
          shared: number;
          space: string;
          screen: string;
          block: string;
        }>`SELECT owner_id, shared, space, screen, block FROM avalon_engine_saved_views
          WHERE org_id = ${asker.org} AND view_id = ${id}`;
        if (
          !existing ||
          existing.space !== input.space ||
          existing.screen !== input.screen ||
          existing.block !== input.block
        )
          return yield* notTheirs;
        if (existing.shared === 1 && !asker.who.owner) return yield* ownersOnly;
        if (existing.shared === 0 && existing.owner_id !== asker.who.id) return yield* notTheirs;
        // Kept from everyone else, it is whoever did that who still has it.
        if (input.shared) ownerId = existing.owner_id;
        // Only as it was checked: another owner may have just kept it to themselves.
        const [changed] = yield* sql`UPDATE avalon_engine_saved_views
          SET name = ${name}, shared = ${input.shared ? 1 : 0}, owner_id = ${ownerId},
            spec = ${serialized}, updated_at = ${now}
          WHERE org_id = ${asker.org} AND view_id = ${id} AND shared = ${existing.shared}
            AND owner_id = ${existing.owner_id} RETURNING view_id`;
        if (changed === undefined) return yield* notTheirs;
      } else {
        id = `view_${SecureRandom.uuidV4Unsafe().replaceAll("-", "").slice(0, 16)}`;
        yield* sql`INSERT INTO avalon_engine_saved_views
          (org_id, view_id, space, screen, block, owner_id, shared, name, spec, updated_at)
          VALUES (${asker.org}, ${id}, ${input.space}, ${input.screen}, ${input.block},
            ${asker.who.id}, ${input.shared ? 1 : 0}, ${name}, ${serialized}, ${now})`;
      }
      const people = yield* asker.people([ownerId]);
      const ownerName = people.get(ownerId);
      return {
        id,
        name,
        shared: input.shared,
        ownerId,
        ...(ownerName === undefined ? {} : { ownerName }),
        spec: input.spec,
        canEdit: true,
        updatedAt: now,
      } satisfies AvalonEngineSavedView;
    },
    settled,
    withSql,
  );

  const remove = Effect.fn("SpaceViews.remove")(
    function* (asker: SpaceAsker, input: AvalonEngineViewDeleteInput) {
      const room = yield* begin(asker);
      const spec = yield* resolveListSpec(room, input);
      if (!spec) return yield* notTheirs;
      const [existing] = yield* sql<{
        owner_id: string;
        shared: number;
        space: string;
        screen: string;
        block: string;
      }>`SELECT owner_id, shared, space, screen, block FROM avalon_engine_saved_views
        WHERE org_id = ${asker.org} AND view_id = ${input.id}`;
      if (
        !existing ||
        existing.space !== input.space ||
        existing.screen !== input.screen ||
        existing.block !== input.block
      )
        return yield* notTheirs;
      if (existing.shared === 1 && !asker.who.owner) return yield* ownersOnly;
      if (existing.shared === 0 && existing.owner_id !== asker.who.id) return yield* notTheirs;
      yield* sql`DELETE FROM avalon_engine_saved_views
        WHERE org_id = ${asker.org} AND view_id = ${input.id}`;
    },
    settled,
    withSql,
  );

  const keep = Effect.fn("SpaceViews.keep")(
    function* (asker: SpaceAsker, input: AvalonEngineViewKeepInput) {
      const room = yield* begin(asker);
      const spec = yield* resolveListSpec(room, input);
      if (!spec) return yield* notTheirs;
      const rows = yield* sql<{ view_id: string }>`SELECT view_id FROM avalon_engine_saved_views
        WHERE org_id = ${asker.org} AND space = ${input.space} AND screen = ${input.screen}
          AND block = ${input.block} AND (shared = 1 OR owner_id = ${asker.who.id})`;
      const clean = sanitizeChoice(room, spec, input.choice, new Set(rows.map((r) => r.view_id)));
      const now = yield* Clock.currentTimeMillis;
      if (Object.keys(clean).length === 0) {
        yield* sql`DELETE FROM avalon_engine_view_choices
          WHERE org_id = ${asker.org} AND person_id = ${asker.who.id}
            AND space = ${input.space} AND screen = ${input.screen} AND block = ${input.block}`;
        return;
      }
      yield* sql`INSERT INTO avalon_engine_view_choices
        (org_id, person_id, space, screen, block, choice, updated_at)
        VALUES (${asker.org}, ${asker.who.id}, ${input.space}, ${input.screen}, ${input.block},
          ${encodeChoice(clean)}, ${now})
        ON CONFLICT (org_id, person_id, space, screen, block)
        DO UPDATE SET choice = excluded.choice, updated_at = excluded.updated_at`;
    },
    settled,
    withSql,
  );

  return SpaceViews.of({ query, list, save, remove, keep });
});

export const layer = Layer.effect(SpaceViews, make);
