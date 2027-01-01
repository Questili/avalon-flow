import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { avalonAccountKind, avalonProviderFacts } from "@t3tools/contracts/avalonProviders";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { tellOwners, untell } from "../bell/bell.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonHostCare } from "../host/AvalonHostCare.ts";
import { listed } from "../spaceEngine/build/words.ts";

type Accounts = {
  readonly registry: Pick<ProviderRegistry["Service"], "getProviders">;
  readonly settings: Pick<ServerSettingsService["Service"], "getSettings">;
};

/** Company work was about to run on a plan. `host/troubleCauses.ts` knows it by its tag. */
export class AvalonCompanyKeyNeeded extends Schema.TaggedError<AvalonCompanyKeyNeeded>()(
  "AvalonCompanyKeyNeeded",
  { message: Schema.String },
) {}

/**
 * One person may run their agents on their own AI plan. From the second person on, agents run on the
 * company's own key: a plan is sold to one person, on every provider. Joining is never refused for
 * it, since chats and Spaces need no AI; the agents wait instead, and the owner is told.
 */
export class AvalonCompanyKey extends Context.Service<
  AvalonCompanyKey,
  {
    /** Why company work may not run on an account right now; undefined where it may. */
    readonly rule: Effect.Effect<(account: ProviderInstanceId) => string | undefined>;
    /** Refuses the link that would make one person a team while their agents run on a plan. */
    readonly beforeSecondPerson: (
      byOwner: boolean,
    ) => Effect.Effect<void, AvalonChatError | SqlError.SqlError>;
    /**
     * The accounts changed: an earlier team still on a plan is told once, and one that has moved is
     * like any other from here. True when nothing the agents use needs a key any more.
     */
    readonly accountsChanged: Effect.Effect<boolean>;
    /** Avalon is built before the server's AI accounts, so they are handed over once they exist. */
    readonly attach: (accounts: Accounts) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/avalon/people/companyKey/AvalonCompanyKey") {}

/** Why company work may not run on this account; undefined where it may, or Avalon isn't running. */
export const accountRefused = Effect.fn("AvalonCompanyKey.accountRefused")(function* (
  account: ProviderInstanceId,
) {
  const key = yield* Effect.serviceOption(AvalonCompanyKey);
  return Option.isNone(key) ? undefined : (yield* key.value.rule)(account);
});

/** The rule as the running server holds it, for code built outside Avalon's own services. */
export const runningCompanyKey = Effect.gen(function* () {
  const own = yield* Effect.serviceOption(AvalonCompanyKey);
  if (Option.isSome(own)) return own;
  return Option.flatMap(
    Option.flatMap(yield* Effect.serviceOption(AvalonServer), ({ services }) => services),
    (services) => Context.getOption(services, AvalonCompanyKey),
  );
});

const accountName = (provider: ServerProvider) =>
  provider.displayName ?? avalonProviderFacts(provider.driver)?.label ?? provider.instanceId;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { orgId } = (yield* AvalonIdentity).owner;
  let accounts: Accounts | undefined;
  const providersNow = Effect.suspend(() =>
    accounts === undefined ? Effect.succeed([]) : accounts.registry.getProviders,
  );
  const isPlan = (provider: ServerProvider) => avalonAccountKind(provider) === "plan";

  /** Whether more than one person is here, and whether they already were when the rule came in. */
  const standing = Effect.gen(function* () {
    const [row] = yield* sql<{ people: number; before: number }>`SELECT
        (SELECT COUNT(*) FROM avalon_people WHERE org_id = ${orgId} AND removed_at IS NULL) AS people,
        EXISTS (SELECT 1 FROM avalon_plan_teams WHERE org_id = ${orgId}) AS before`;
    const team = (row?.people ?? 0) > 1;
    if (team || row?.before !== 1) return { team, before: row?.before === 1 };
    yield* endBefore;
    return { team, before: false };
  });
  const endBefore = sql`DELETE FROM avalon_plan_teams WHERE org_id = ${orgId}`;

  /** The accounts the agents use now: each agent's, the one new agents get, background work's. */
  const inUse = Effect.gen(function* () {
    const rows = yield* sql<{ account: string | null }>`SELECT DISTINCT
        COALESCE(json_extract(model, '$.instanceId'), json_extract(model, '$.provider')) AS account
      FROM (SELECT l.models_json AS model FROM avalon_leads l JOIN avalon_agents a
          ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
          WHERE l.org_id = ${orgId}
        UNION ALL SELECT models_json FROM avalon_agent_defaults WHERE org_id = ${orgId})`;
    // Only where the owner chose one: the built-in choice is passed over when it can't be used.
    const background =
      accounts === undefined
        ? undefined
        : yield* accounts.settings.getSettings.pipe(
            Effect.map((settings) => settings.avalonBackgroundModelSelection?.instanceId),
            Effect.orElseSucceed(() => undefined),
          );
    const used = new Set<string | null | undefined>([
      ...rows.map((row) => row.account),
      background,
    ]);
    return (yield* providersNow).filter((provider) => used.has(provider.instanceId));
  });

  const names = (providers: ReadonlyArray<ServerProvider>) =>
    listed([...new Set(providers.map(accountName))]);

  return AvalonCompanyKey.of({
    rule: Effect.gen(function* () {
      const plans = new Map(
        (yield* providersNow).filter(isPlan).map((one) => [one.instanceId, accountName(one)]),
      );
      if (plans.size === 0) return () => undefined;
      // Unread, the answer is no: nothing else would run on that database either.
      const held = yield* standing.pipe(
        Effect.map(({ team, before }) => team && !before),
        Effect.orElseSucceed(() => true),
      );
      return (account: ProviderInstanceId) =>
        held && plans.has(account)
          ? `${plans.get(account)} isn't on your company's own AI key. A plan is for one person, so a team's agents need a key.`
          : undefined;
    }),
    beforeSecondPerson: Effect.fn("AvalonCompanyKey.beforeSecondPerson")(function* (byOwner) {
      if ((yield* standing).team) return;
      const plans = (yield* inUse).filter(isPlan);
      if (plans.length === 0) return;
      const add = byOwner
        ? "add your company's own AI key"
        : "ask an owner to add the company's own AI key";
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: `Your agents run on ${names(plans)} without a company key. An AI plan is for one person, so before anyone else joins, ${add} in Settings → AI accounts. Then send the invite.`,
      });
    }),
    accountsChanged: Effect.gen(function* () {
      const { team, before } = yield* standing;
      if (!team) return true;
      const used = yield* inUse;
      const plans = used.filter(isPlan);
      if (before && plans.length > 0)
        yield* tellOwners({
          orgId,
          coOwners: true,
          news: {
            id: "avalon-company-key",
            title: "Your team needs its own AI key",
            line: `Nothing stops: your agents keep working on ${names(plans)}. But an AI plan is for one person, so add your company's key in Settings → AI accounts when you can.`,
            to: { _tag: "settings", page: "ai_accounts" },
          },
        });
      // Said only once each account has answered: a check still running is no move to a key.
      const moved =
        used.some((one) => avalonAccountKind(one) === "key") &&
        used.every((one) => ["key", "none"].includes(avalonAccountKind(one)));
      if (before && moved) {
        yield* endBefore;
        yield* untell({ orgId, about: "avalon-company-key" });
      }
      return moved;
    }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon couldn't check whether its agents run on the company's key", {
          cause,
        }).pipe(Effect.as(false)),
      ),
    ),
    attach: Effect.fn("AvalonCompanyKey.attach")(function* (given) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          accounts = given;
        }),
        () =>
          Effect.sync(() => {
            if (accounts === given) accounts = undefined;
          }),
      );
    }),
  });
});

export const layer = Layer.effect(AvalonCompanyKey, make);

/** Gives the rule the server's AI accounts, and lets waiting work go on once they are on a key. */
export const attachAccounts = Layer.effectDiscard(
  Effect.gen(function* () {
    const key = yield* AvalonCompanyKey;
    const care = yield* AvalonHostCare;
    const { orgId } = (yield* AvalonIdentity).owner;
    const registry = yield* ProviderRegistry;
    yield* key.attach({ registry, settings: yield* ServerSettingsService });
    yield* Stream.make(undefined).pipe(
      Stream.concat(registry.streamChanges),
      Stream.debounce("1 second"),
      Stream.runForEach(() =>
        Effect.flatMap(key.accountsChanged, (clear) =>
          clear ? (care.fixed?.(orgId, "company_key") ?? Effect.void) : Effect.void,
        ),
      ),
      Effect.forkScoped,
    );
  }),
);
