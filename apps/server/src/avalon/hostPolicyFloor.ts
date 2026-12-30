import { AVALON_HOST_POLICY } from "@t3tools/contracts/avalonHost";
import type { ManagedPolicyDocument } from "@t3tools/contracts/managedPolicy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { AvalonEnabled } from "./AvalonEnabled.ts";

export const policyFloor = {
  apply(installed: ManagedPolicyDocument | undefined): ManagedPolicyDocument {
    if (installed === undefined) return AVALON_HOST_POLICY;
    return {
      ...installed,
      settings: { ...installed.settings, ...AVALON_HOST_POLICY.settings },
      limits: {
        ...installed.limits,
        ...AVALON_HOST_POLICY.limits,
        updates: { ...installed.limits?.updates, ...AVALON_HOST_POLICY.limits.updates },
      },
    };
  },
  summarySource: "Avalon Flow's built-in policy",
  logSource: "Avalon's built-in policy",
};

export const loadPolicyFloor = Effect.gen(function* () {
  const { enabled } = yield* AvalonEnabled;
  const keysOnly = yield* Config.String("AVALON_API_KEY_ONLY").pipe(
    Config.withDefault("false"),
    Effect.map((value) => value.trim().toLowerCase()),
    Effect.flatMap((value) =>
      ["1", "true", "yes", "on"].includes(value)
        ? Effect.succeed(true)
        : ["0", "false", "no", "off", ""].includes(value)
          ? Effect.succeed(false)
          : Effect.die("AVALON_API_KEY_ONLY must be a boolean."),
    ),
    Effect.orDie,
  );
  if (!keysOnly) return enabled ? policyFloor.apply : undefined;
  return (installed: ManagedPolicyDocument | undefined): ManagedPolicyDocument => {
    const base = enabled ? policyFloor.apply(installed) : installed;
    return {
      schemaVersion: 1,
      organization: "Avalon Flow",
      ...base,
      limits: { ...base?.limits, apiKeyOnly: true },
    };
  };
});
