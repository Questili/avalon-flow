import {
  KinChatError,
  type KinEngineQuickAddInput,
  type KinEngineQuickAddResult,
  type KinEngineResolveKeyInput,
  type KinEngineResolveKeyResult,
  type KinEngineSearchInput,
  type KinEngineSearchResult,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { registerRecordKey } from "./keys.ts";
import { drawQuickAdd } from "./quickAdd.ts";
import { runSqlResolveKey, runSqlSearch } from "./sqlSearch.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

export class SpaceSearch extends Context.Service<
  SpaceSearch,
  {
    readonly search: (people: People, input: KinEngineSearchInput) => Answer<KinEngineSearchResult>;
    readonly quickAdd: (
      people: People,
      input: KinEngineQuickAddInput,
    ) => Answer<KinEngineQuickAddResult>;
    readonly resolveKey: (
      people: People,
      input: KinEngineResolveKeyInput,
    ) => Answer<KinEngineResolveKeyResult>;
    readonly registerKey: (orgId: KinOrgId, recordId: string, key: string) => Answer<boolean>;
  }
>()("t3/kin/spaceEngine/search/SpaceSearch") {}

const isChatError = Schema.is(KinChatError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "This didn't load. Try again.",
});
const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Space search failed", { error: String(error) }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  const search = Effect.fn("SpaceSearch.search")(
    function* (people: People, { orgId, ...input }: KinEngineSearchInput) {
      return yield* runSqlSearch(yield* engine.asker(people, orgId), input);
    },
    settled,
    withSql,
  );

  const quickAdd = Effect.fn("SpaceSearch.quickAdd")(
    function* (people: People, input: KinEngineQuickAddInput) {
      const one = yield* engine.asker(people, input.orgId);
      const { orgId: _, ...rest } = input;
      return yield* drawQuickAdd(one, rest);
    },
    settled,
    withSql,
  );

  const resolveKey = Effect.fn("SpaceSearch.resolveKey")(
    function* (people: People, input: KinEngineResolveKeyInput) {
      return {
        found: yield* runSqlResolveKey(yield* engine.asker(people, input.orgId), input.key),
      };
    },
    settled,
    withSql,
  );

  const registerKey = Effect.fn("SpaceSearch.registerKey")(
    function* (orgId: KinOrgId, recordId: string, key: string) {
      return yield* registerRecordKey(orgId, recordId, key);
    },
    settled,
    withSql,
  );

  return SpaceSearch.of({ search, quickAdd, resolveKey, registerKey });
});

export const layer = Layer.effect(SpaceSearch, make);
