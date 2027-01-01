import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import type * as ClaudeAdapter from "../../../../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import type * as CodexAdapter from "../../../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import { ProviderAdapterRegistryV2 } from "../../../../orchestration-v2/ProviderAdapterRegistry.ts";
import { AvalonUnfencedLaunch } from "../../../fence/scope.ts";
import { agentFenceSwitchedOn } from "../../../fence/switch.ts";
import { AvalonServer } from "../../../AvalonServer.ts";
import { AvalonCompanyKey } from "../../../people/companyKey.ts";
import { SHARED_THREAD_PREFIX } from "../../Audience.ts";
import { AvalonAgentSessionPolicy, workOfId } from "../../sessionPolicy.ts";
import { acp } from "./acp.ts";
import { claude } from "./claude.ts";
import { codex } from "./codex.ts";
import { onCompanyKey } from "./companyKeyGate.ts";
import { opencode, openCodeSeat } from "./opencode.ts";

/**
 * Drivers whose Avalon provider hook wraps their launch in `launchInFence`.
 * Any other driver has no fence hook and is refused at `openSession` when `AVALON_AGENT_FENCE=on`.
 */
const FENCE_HOOKED_DRIVERS: ReadonlySet<string> = new Set([
  "claudeAgent",
  opencode.driver,
  "acpRegistry",
  "antigravity",
  "kiro",
  "fx",
]);

/** Avalon's seams around T3's adapter layers; a dream's isolation sits inside Avalon's session plan. */
export const avalonAdapters = <EC, RC, EX, RX>(
  claudeQueryRunner: Layer.Layer<ClaudeAdapter.ClaudeAgentSdkQueryRunner, EC, RC>,
  codexAppServerClientFactory: Layer.Layer<CodexAdapter.CodexAppServerClientFactory, EX, RX>,
) =>
  Layer.mergeAll(
    claude.install(claude.backgroundRun(claudeQueryRunner)),
    codex.install(codexAppServerClientFactory),
    acp.install(Layer.empty),
    opencode.install(Layer.empty),
  );

/**
 * Defense-in-depth session-start check: when `AVALON_AGENT_FENCE=on`, refuse any provider without a
 * Avalon fence hook before `openSession` can spawn an unfenced process. Completely unhooked drivers
 * are refused for all Avalon work (including shared and ended threads); Codex is refused for fenced
 * seats while its own hook still confines shared threads and rejects ended ones.
 */
export const fencedAdapterRegistry = <E, R>(
  base: Layer.Layer<ProviderAdapterRegistryV2, E, R>,
): Layer.Layer<ProviderAdapterRegistryV2, E, R> =>
  Layer.effect(
    ProviderAdapterRegistryV2,
    Effect.gen(function* () {
      const registry = yield* ProviderAdapterRegistryV2;
      const avalon = yield* Effect.serviceOption(AvalonServer);
      if (Option.isNone(avalon)) return registry;
      const policy = Option.flatMap(avalon.value.services, (services) =>
        Context.getOption(services, AvalonAgentSessionPolicy),
      );
      const key = Option.flatMap(avalon.value.services, (services) =>
        Context.getOption(services, AvalonCompanyKey),
      );
      return ProviderAdapterRegistryV2.of({
        ...registry,
        get: Effect.fn("AvalonFencedAdapterRegistry.get")(function* (instanceId) {
          const adapter = onCompanyKey(
            yield* registry.get(instanceId),
            instanceId,
            key,
            Option.match(policy, {
              onNone: () => (thread) => Effect.succeed(workOfId(thread)),
              onSome: (found) => found.work,
            }),
          );
          const checkProtocol = adapter.driver === opencode.driver;
          if (!checkProtocol && FENCE_HOOKED_DRIVERS.has(adapter.driver)) return adapter;
          return {
            ...adapter,
            openSession: Effect.fn("AvalonFencedAdapterRegistry.openSession")(function* (input) {
              if (!checkProtocol && !agentFenceSwitchedOn(yield* HostProcess.Environment))
                return yield* adapter.openSession(input);
              const work = Option.isSome(policy)
                ? yield* policy.value.work(input.threadId)
                : workOfId(input.threadId);
              if (checkProtocol && work !== "none") {
                const seat = { shaped: false };
                if ((yield* adapter.getCapabilities()).tools.supportsMcpTools) {
                  const session = yield* adapter
                    .openSession(input)
                    .pipe(Effect.provideService(openCodeSeat, seat));
                  if (seat.shaped) return session;
                }
                const cause = new Error(
                  "Company work requires the isolated OpenCode 1.x adapter, not a shared OpenCode server.",
                );
                yield* (
                  Option.getOrUndefined(policy)?.recordRefusal?.(
                    input.threadId,
                    "openSession",
                    cause.message,
                  ) ?? Effect.void
                );
                return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
                  driver: adapter.driver,
                  providerSessionId: input.providerSessionId,
                  cause,
                });
              }
              const blocked =
                adapter.driver === "codex"
                  ? work === "task" ||
                    (work === "agent" && !input.threadId.startsWith(SHARED_THREAD_PREFIX))
                  : work !== "none";
              if (!blocked) return yield* adapter.openSession(input);
              const cause = new AvalonUnfencedLaunch({
                reason: `the ${adapter.driver} provider cannot run inside the agent fence.`,
              });
              yield* (
                Option.getOrUndefined(policy)?.recordRefusal?.(
                  input.threadId,
                  "openSession",
                  cause.message,
                ) ?? Effect.void
              );
              return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
                driver: adapter.driver,
                providerSessionId: input.providerSessionId,
                cause,
              });
            }),
          };
        }),
      });
    }),
  ).pipe(Layer.provide(base));
