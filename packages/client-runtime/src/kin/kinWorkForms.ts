import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import {
  isKinAuthorizationError,
  isKinChatError,
  kinWorkFailuresOf,
  kinWorkRefused,
} from "./kinWork.ts";

// A form

/** Asked once when a form that holds typed, unsaved words is closed. */
export const KIN_FORM_DISCARD = {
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
export function kinFormTyped<D extends object>(from: D, draft: D): boolean {
  return (Object.keys(draft) as Array<keyof D>).some(
    (key) => JSON.stringify(typedValue(draft[key])) !== JSON.stringify(typedValue(from[key])),
  );
}

// Reading one client or project

export type KinWorkReadState<A> =
  | { readonly _tag: "loading" }
  | { readonly _tag: "gone" }
  /** `device`: this device's sign-in may not, whoever is using it (not the person's access). */
  | { readonly _tag: "refused"; readonly device?: true }
  /** `cause` says whether to offer Retry (`kinFailure`). */
  | { readonly _tag: "failed"; readonly cause: unknown }
  | {
      readonly _tag: "ready";
      readonly value: A;
      /** The last read failed, so what is shown may be behind. */
      readonly stale: boolean;
    };

export function kinWorkReadState<A>(
  result: AsyncResult.AsyncResult<A, unknown>,
): KinWorkReadState<A> {
  const failures = AsyncResult.isFailure(result) ? kinWorkFailuresOf(result.cause) : [];
  if (failures.some(kinWorkRefused))
    return failures.some(isKinAuthorizationError)
      ? { _tag: "refused", device: true }
      : { _tag: "refused" };
  if (failures.some((error) => isKinChatError(error) && error.reason === "not_found"))
    return { _tag: "gone" };
  const value = Option.getOrNull(AsyncResult.value(result));
  if (value !== null) return { _tag: "ready", value, stale: AsyncResult.isFailure(result) };
  return AsyncResult.isFailure(result)
    ? { _tag: "failed", cause: result.cause }
    : { _tag: "loading" };
}
