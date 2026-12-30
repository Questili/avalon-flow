import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineQuickAddInput,
  AvalonEngineQuickAddResult,
  AvalonEngineResolveKeyInput,
  AvalonEngineResolveKeyResult,
  AvalonEngineSearchInput,
  AvalonEngineSearchResult,
} from "@t3tools/contracts/avalonEngineSearch";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { registerRecordKey } from "./keys.ts";
import { drawQuickAdd } from "./quickAdd.ts";
import { runSqlResolveKey, runSqlSearch } from "./sqlSearch.ts";
import { settledAs } from "../settled.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

export class SpaceSearch extends Context.Service<
  SpaceSearch,
  {
    readonly search: (
      people: People,
      input: AvalonEngineSearchInput,
    ) => Answer<AvalonEngineSearchResult>;
    readonly quickAdd: (
      people: People,
      input: AvalonEngineQuickAddInput,
    ) => Answer<AvalonEngineQuickAddResult>;
    readonly resolveKey: (
      people: People,
      input: AvalonEngineResolveKeyInput,
    ) => Answer<AvalonEngineResolveKeyResult>;
    readonly registerKey: (orgId: AvalonOrgId, recordId: string, key: string) => Answer<boolean>;
  }
>()("t3/avalon/spaceEngine/search/SpaceSearch") {}

const settled = settledAs("Space search failed");

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  const search = Effect.fn("SpaceSearch.search")(
    function* (people: People, { orgId, ...input }: AvalonEngineSearchInput) {
      return yield* runSqlSearch(yield* engine.asker(people, orgId), input);
    },
    settled,
    withSql,
  );

  const quickAdd = Effect.fn("SpaceSearch.quickAdd")(
    function* (people: People, input: AvalonEngineQuickAddInput) {
      const one = yield* engine.asker(people, input.orgId);
      const { orgId: _, ...rest } = input;
      return yield* drawQuickAdd(one, rest);
    },
    settled,
    withSql,
  );

  const resolveKey = Effect.fn("SpaceSearch.resolveKey")(
    function* (people: People, input: AvalonEngineResolveKeyInput) {
      return {
        found: yield* runSqlResolveKey(yield* engine.asker(people, input.orgId), input.key),
      };
    },
    settled,
    withSql,
  );

  const registerKey = Effect.fn("SpaceSearch.registerKey")(
    function* (orgId: AvalonOrgId, recordId: string, key: string) {
      return yield* registerRecordKey(orgId, recordId, key);
    },
    settled,
    withSql,
  );

  return SpaceSearch.of({ search, quickAdd, resolveKey, registerKey });
});

export const layer = Layer.effect(SpaceSearch, make);
