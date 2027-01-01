import type { AvalonCapability } from "@t3tools/contracts/avalonProviders";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type * as Layer from "effect/Layer";
import type { CacheUsage } from "../../../host/cacheParts.ts";
import type { PromptStorePrices } from "../../promptStore.ts";
import { avalonProviderOf } from "../providers.ts";

/**
 * Everything a provider contributes to Avalon: its driver, its names for the built-ins Avalon relies on
 * (one it lacks is left out, and `AVALON_PROVIDER_FACTS` says so), and `install`, which applies
 * the shared session plan at the adapter’s T3 seam.
 */
export interface AvalonProvider<Seam, CacheFrame = never> {
  readonly driver: string;
  /** Deferred tools are found by the provider, by Avalon, or not deferred at all (`none`). */
  readonly lookup: "provider" | "avalon" | "none";
  /** Whether per-turn context can go in a side channel beside the person's message. */
  readonly turnContextBeside: boolean;
  /** Carry requires a verified transcript or a still-live native session. */
  readonly sessionCarry: "transcript" | "live" | false;
  readonly capabilities: Partial<Readonly<Record<AvalonCapability, ReadonlyArray<string>>>>;
  readonly instructionPlacement: InstructionPlacement;
  /** Wraps the adapter with isolation for sessions that run outside a lead turn. */
  readonly backgroundRun?: AvalonProvider<Seam, CacheFrame>["install"];
  readonly promptCache?: {
    readonly lifetimeMs: number;
    readonly prices: PromptStorePrices;
    readonly readCounts: (frame: CacheFrame) => CacheUsage | undefined;
  };
  readonly install: <E, R>(base: Layer.Layer<Seam, E, R>) => Layer.Layer<Seam, unknown, unknown>;
}

/** A seat inherits process essentials, never the server's credentials or other providers' keys. */
export const seatVariable = (key: string) =>
  /^(?:PATH|HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|TZ|TERM|TMPDIR|LC_.*|SystemRoot|ComSpec|PATHEXT)$/i.test(
    key,
  );

/** Placement of a stable, cacheable instruction block on a provider's request. */
export type InstructionPlacement = "system" | "leadingBlock";

export const instructionPlacement = (
  driver: string,
  hostPlacement?: ServerSettings["avalonInstructionPlacement"],
): InstructionPlacement =>
  hostPlacement === "system"
    ? "system"
    : (avalonProviderOf(driver)?.instructionPlacement ?? "system");
