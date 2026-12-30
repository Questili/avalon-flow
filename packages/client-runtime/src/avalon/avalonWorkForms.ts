import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import {
  isAvalonAuthorizationError,
  isAvalonChatError,
  avalonWorkFailuresOf,
  avalonWorkRefused,
} from "./avalonWork.ts";

// A form

/** Asked once when a form that holds typed, unsaved words is closed. */
export const AVALON_FORM_DISCARD = {
  title: "Discard what you typed?",
  keep: "Keep editing",
  discard: "Discard",
} as const;

const typedValue = (value: unknown): unknown =>
  typeof value === "string"
    ? value.trim()
    : Array.isArray(value)
      ? value.map(typedValue).filter((one) => one !== "")
      : value;

/**
 * Whether closing a form would throw away something: a field that now says other than it did
 * when the form opened. Spaces, and an empty "Add another" row, are nothing typed.
 */
export function avalonFormTyped<D extends object>(from: D, draft: D): boolean {
  return (Object.keys(draft) as Array<keyof D>).some(
    (key) => JSON.stringify(typedValue(draft[key])) !== JSON.stringify(typedValue(from[key])),
  );
}

const sameDraft = (a: unknown, b: unknown) =>
  JSON.stringify(typedValue(a)) === JSON.stringify(typedValue(b));

export type AvalonDraftGroup<D extends object> = keyof D | ReadonlyArray<keyof D>;

/** If live stored values moved since `opened`, updates untouched fields/groups and advances `opened`. */
export function rebaseAvalonDraft<D extends object>(
  opened: D,
  mine: D,
  live: D,
  groups: ReadonlyArray<AvalonDraftGroup<D>> = Object.keys(live) as Array<keyof D>,
) {
  const parts: ReadonlyArray<ReadonlyArray<keyof D>> = groups.map((g) =>
    Array.isArray(g) ? (g as ReadonlyArray<keyof D>) : [g as keyof D],
  );
  if (!parts.flat().some((k) => !sameDraft(live[k], opened[k]))) return { changed: false as const };
  const draft = { ...mine };
  const next = { ...opened };
  for (const group of parts) {
    const untouched = group.every((k) => sameDraft(mine[k], opened[k]));
    for (const k of group) {
      if (untouched) draft[k] = live[k];
      next[k] = live[k];
    }
  }
  return { changed: true as const, draft, opened: next };
}

// Reading one client or project

export type AvalonWorkReadState<A> =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  /** `device`: this device's sign-in may not, whoever is using it (not the person's access). */
  | { readonly _tag: "refused"; readonly device?: true }
  /** `cause` says whether to offer Retry (`avalonFailure`). */
  | { readonly _tag: "failed"; readonly cause: unknown }
  | {
      readonly _tag: "ready";
      readonly value: A;
      /** The last read failed, so what is shown may be behind. */
      readonly stale: boolean;
    };

export function avalonWorkReadState<A>(
  result: AsyncResult.AsyncResult<A, unknown>,
): AvalonWorkReadState<A> {
  const failures = AsyncResult.isFailure(result) ? avalonWorkFailuresOf(result.cause) : [];
  if (failures.some(avalonWorkRefused))
    return failures.some(isAvalonAuthorizationError)
      ? { _tag: "refused", device: true }
      : { _tag: "refused" };
  if (failures.some((error) => isAvalonChatError(error) && error.reason === "not_found"))
    return { _tag: "gone" };
  const value = Option.getOrNull(AsyncResult.value(result));
  if (value !== null) return { _tag: "ready", value, stale: AsyncResult.isFailure(result) };
  return AsyncResult.isFailure(result)
    ? { _tag: "failed", cause: result.cause }
    : { _tag: "loading" };
}

/** What stands where a list's rows would be; null once there are rows. */
export type AvalonWorkListGap =
  | "loading"
  | "offline"
  | "failed"
  | "refused"
  | "device"
  | "gone"
  | "empty"
  | null;

/**
 * Nothing on a list page can mean that there is nothing, or that nothing was heard. `stale` says
 * that what is here, even "nothing yet", may be behind.
 */
export function avalonWorkListView(
  state: AvalonWorkReadState<unknown>,
  here: { readonly count: number; readonly offline: boolean },
): { readonly gap: AvalonWorkListGap; readonly stale: boolean } {
  switch (state._tag) {
    case "ready":
      return { gap: here.count === 0 ? "empty" : null, stale: state.stale || here.offline };
    case "refused":
      return { gap: state.device === true ? "device" : "refused", stale: false };
    case "gone":
      return { gap: "gone", stale: false };
    default:
      return { gap: here.offline ? "offline" : state._tag, stale: false };
  }
}
