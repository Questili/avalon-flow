import type { AvalonLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useState } from "react";

export interface AvalonLatchedValue<T> {
  readonly key: string;
  readonly value: T;
}

/**
 * Latches the first loaded value for `key` so an open edit form stays mounted and keeps its
 * initialized draft across live refreshes, transient failures, or reconnects. Resets only when
 * `key` changes to another `(environmentId, orgId, targetId)`.
 */
export function avalonNextLatched<T>(
  held: AvalonLatchedValue<T> | null,
  key: string,
  live: T | null,
): AvalonLatchedValue<T> | null {
  if (held !== null && held.key === key) return held;
  return live === null ? null : { key, value: live };
}

/** React hook wrapper around `avalonNextLatched` for form screens. */
export function useAvalonFormLatch<T>(key: string, live: T | null): T | null {
  const [held, setHeld] = useState<AvalonLatchedValue<T> | null>(() =>
    live === null ? null : { key, value: live },
  );
  const next = avalonNextLatched(held, key, live);
  if (next !== held) setHeld(next);
  return next?.value ?? null;
}

/**
 * Decides what a read-backed screen should render before or alongside cached data:
 * - Ready data always stays visible; a failed refresh or offline link adds a stale banner.
 * - Without data, failure is never mistaken for empty, and offline never spins forever.
 */
export type AvalonReadDisplay =
  | { readonly kind: "loading" }
  | { readonly kind: "offline" }
  | { readonly kind: "failed" }
  | { readonly kind: "ready"; readonly stale: boolean };

export function avalonReadDisplay(input: {
  readonly hasData: boolean;
  readonly failed: boolean;
  readonly link: AvalonLink;
}): AvalonReadDisplay {
  if (input.hasData) {
    return { kind: "ready", stale: input.failed || input.link === "offline" };
  }
  if (input.failed) return { kind: "failed" };
  if (input.link === "offline") return { kind: "offline" };
  return { kind: "loading" };
}

/**
 * Pure submission & display state for Connection Rename (`AvalonConnectionFormScreens`).
 * Ensures rename cannot submit before connection details load, shows failed/offline/loading cleanly,
 * and initializes the baseline label once loaded without clobbering user input.
 */
export function avalonConnectionRenameState(input: {
  readonly loadedLabel: string | null;
  readonly typed: string | null;
  readonly failed: boolean;
  readonly link: AvalonLink;
  readonly busy: boolean;
}) {
  const ready = input.loadedLabel !== null;
  const initial = input.loadedLabel ?? "";
  const shown = input.typed ?? initial;
  const valid = ready && shown.trim() !== "";
  const dirty = ready && shown.trim() !== initial.trim();
  return {
    phase: ready
      ? ("ready" as const)
      : input.failed
        ? ("failed" as const)
        : input.link === "offline"
          ? ("offline" as const)
          : ("loading" as const),
    initial,
    shown,
    dirty,
    canSave: valid && !input.busy,
    guardBack: dirty || input.busy,
  };
}
