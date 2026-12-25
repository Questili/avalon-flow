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

/**
 * Tracks the latest non-null value observed for `key` while keeping the last seen value across
 * transient nulls, resetting only when `key` changes. Used alongside `avalonNextLatched` so
 * revision-checked saves advance to a refreshed `rev` without unmounting or resetting user drafts.
 */
export function avalonNextLatest<T>(
  held: AvalonLatchedValue<T> | null,
  key: string,
  live: T | null,
): AvalonLatchedValue<T> | null {
  if (held !== null && held.key === key) {
    return live === null ? held : live === held.value ? held : { key, value: live };
  }
  return live === null ? null : { key, value: live };
}

/**
 * Combines the opened baseline fields (so untouched fields never overwrite concurrent edits) with
 * the latest observed server `rev` (so retrying Save after a conflict or live refresh succeeds).
 */
export function avalonSaveBaselineWithRev<T extends { readonly rev: number }>(
  opened: T,
  latest: { readonly rev: number } | null,
): T {
  return latest === null || latest.rev === opened.rev ? opened : { ...opened, rev: latest.rev };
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

/** React hook wrapper around `avalonNextLatest` for tracking refreshed metadata (such as `rev`). */
export function useAvalonFormLatest<T>(key: string, live: T | null): T | null {
  const [held, setHeld] = useState<AvalonLatchedValue<T> | null>(() =>
    live === null ? null : { key, value: live },
  );
  const next = avalonNextLatest(held, key, live);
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
 * Decides what a detail screen renders when a target entity is absent from the loaded list:
 * claims "gone" ONLY when the list is loaded, fresh, and online; never claims a person is gone
 * when offline or when a refresh failed.
 */
export function avalonMissingEntityState(input: {
  readonly hasList: boolean;
  readonly failed: boolean;
  readonly link: AvalonLink;
}): "loading" | "failed" | "offline" | "gone" {
  if (input.failed) return "failed";
  if (input.link === "offline") return "offline";
  if (!input.hasList) return "loading";
  return "gone";
}

/**
 * Gates opening `ProfileForm` until `viewerKnown` is true so a cold open with cached
 * `profile.canEdit === true` never latches `mine: false` and hides "How to talk to me".
 */
export function avalonProfileEditReady<E, O, P, H>(input: {
  readonly viewerKnown: boolean;
  readonly environmentId: E | null;
  readonly orgId: O | null;
  readonly profile: P | null;
  readonly mayEdit: boolean;
  readonly mine: boolean;
  readonly quietOnly: boolean;
  readonly holding: H;
}): {
  readonly environmentId: E;
  readonly orgId: O;
  readonly profile: P;
  readonly mine: boolean;
  readonly holding: H;
} | null {
  if (
    !input.viewerKnown ||
    input.profile === null ||
    input.environmentId === null ||
    input.orgId === null ||
    !input.mayEdit ||
    (input.quietOnly && !input.mine)
  ) {
    return null;
  }
  return {
    environmentId: input.environmentId,
    orgId: input.orgId,
    profile: input.profile,
    mine: input.mine,
    holding: input.holding,
  };
}

/**
 * Builds the destructive confirmation request before clearing an agent's saved instructions.
 * Returns `null` while a save/clear is already in flight so duplicate prompts cannot fire.
 */
export function avalonClearInstructionsConfirmRequest(input: {
  readonly busy: boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmText: string;
  readonly cancelText: string;
  readonly onConfirm: () => void;
}) {
  if (input.busy) return null;
  return {
    title: input.title,
    message: input.message,
    confirmText: input.confirmText,
    cancelText: input.cancelText,
    destructive: true as const,
    onConfirm: input.onConfirm,
  };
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
