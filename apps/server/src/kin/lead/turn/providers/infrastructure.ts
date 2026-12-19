import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import type * as ClaudeAdapter from "../../../../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import type * as CodexAdapter from "../../../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import { ProviderAdapterRegistryV2 } from "../../../../orchestration-v2/ProviderAdapterRegistry.ts";
import { KinUnfencedLaunch } from "../../../fence/scope.ts";
import { agentFenceSwitchedOn } from "../../../fence/switch.ts";
import { KinServer } from "../../../KinServer.ts";
import { SHARED_THREAD_PREFIX } from "../../Audience.ts";
import { KinAgentSessionPolicy, workOfId } from "../../sessionPolicy.ts";
import { acp } from "./acp.ts";
import { claude } from "./claude.ts";
import { codex } from "./codex.ts";
import { opencode, openCodeSeat } from "./opencode.ts";

/**
 * Drivers whose Kin provider hook wraps their launch in `launchInFence`.
 * Any other driver has no fence hook and is refused at `openSession` when `KIN_AGENT_FENCE=on`.
 */
const FENCE_HOOKED_DRIVERS: ReadonlySet<string> = new Set([
  "claudeAgent",
  opencode.driver,
  "acpRegistry",
  "antigravity",
  "kiro",
  "fx",
]);

/** Kin's seams around T3's adapter layers; a dream's isolation sits inside Kin's session plan. */
export const kinAdapters = <EC, RC, EX, RX>(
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
 * Defense-in-depth session-start check: when `KIN_AGENT_FENCE=on`, refuse any provider without a
 * Kin fence hook before `openSession` can spawn an unfenced process. Completely unhooked drivers
 * are refused for all Kin work (including shared and ended threads); Codex is refused for fenced
 * seats while its own hook still confines shared threads and rejects ended ones.
 */
export const fencedAdapterRegistry = <E, R>(
  base: Layer.Layer<ProviderAdapterRegistryV2, E, R>,
): Layer.Layer<ProviderAdapterRegistryV2, E, R> =>
  Layer.effect(
    ProviderAdapterRegistryV2,
    Effect.gen(function* () {
      const registry = yield* ProviderAdapterRegistryV2;
      const kin = yield* Effect.serviceOption(KinServer);
      if (Option.isNone(kin)) return registry;
      const policy = Option.flatMap(kin.value.services, (services) =>
        Context.getOption(services, KinAgentSessionPolicy),
      );
      return ProviderAdapterRegistryV2.of({
        ...registry,
        get: Effect.fn("KinFencedAdapterRegistry.get")(function* (instanceId) {
          const adapter = yield* registry.get(instanceId);
          const checkProtocol = adapter.driver === opencode.driver;
          if (!checkProtocol && FENCE_HOOKED_DRIVERS.has(adapter.driver)) return adapter;
          return {
            ...adapter,
            openSession: Effect.fn("KinFencedAdapterRegistry.openSession")(function* (input) {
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
              const cause = new KinUnfencedLaunch({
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
