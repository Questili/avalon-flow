import type {
  AvalonCompanyProfile,
  AvalonCompanyProfileSetInput,
} from "@t3tools/contracts/avalonFinance";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, type M } from "gt-i18n";

import { AVALON_WEEKDAYS } from "./avalonCheckIns.ts";
import { AVALON_WAITS_FOR_OWNER, avalonWaitsForOwner } from "./avalonWaitsForOwner.ts";
import { AVALON_COMPANY } from "./avalonCompanyProfile.ts";
import type { AvalonListOutcome } from "./avalonLists.ts";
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

/**
 * If live stored values moved since `opened`, takes them for whatever wasn't typed over and
 * advances `opened`. `clashes` names what someone else changed in a group this person changed
 * differently: that group stays as typed.
 */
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
  const clashes: Array<keyof D> = [];
  for (const group of parts) {
    const theirs = group.filter(
      (k) => !sameDraft(live[k], opened[k]) && !sameDraft(live[k], mine[k]),
    );
    const typed = group.some((k) => !sameDraft(mine[k], opened[k]) && !sameDraft(mine[k], live[k]));
    if (typed) clashes.push(...theirs);
    for (const k of group) {
      if (!typed && theirs.length > 0) draft[k] = live[k];
      next[k] = live[k];
    }
  }
  return { changed: true as const, draft, opened: next, clashes };
}

/** Said once a form is saved with someone else's changes in it. */
export const AVALON_FORM_MERGED = msg("Saved. Changes made while you were editing are in too.");

type AvalonDraftLabels<D extends object> = Readonly<Partial<Record<keyof D, string>>>;

/** What a form asks when two people changed the same thing: what is saved now, field by field. */
export function avalonDraftClash<D extends object>(
  live: D,
  clashes: ReadonlyArray<keyof D>,
  labels: AvalonDraftLabels<D>,
  m: M,
): string {
  const theirs = clashes
    .map((key) => {
      const value: unknown = live[key];
      const text = Array.isArray(value)
        ? AVALON_WEEKDAYS.flatMap(({ day, long }) => (value.includes(day) ? [long] : [])).join(", ")
        : String(value ?? "")
            .trim()
            .replace(/\s*\n\s*/g, ", ");
      return `${labels[key] ?? String(key)}: ${text === "" ? m(msg("None")) : text}`;
    })
    .join("; ");
  return m(
    msg`Someone changed this while you were editing. Saved now: ${{ theirs }}. What you typed is still here. Save again to keep yours.`,
  );
}

export type AvalonCompanyChecked =
  | { readonly ok: true; readonly input: AvalonCompanyProfileSetInput | null }
  | { readonly ok: false };

export interface AvalonMergedSave<D extends object, C extends AvalonCompanyChecked> {
  /** The details the form was opened on, or last showed a clash with. */
  readonly base: AvalonCompanyProfile;
  readonly draft: D;
  readonly live: AvalonCompanyProfile;
  readonly draftOf: (profile: AvalonCompanyProfile) => D;
  readonly groups?: (mine: D, live: D) => ReadonlyArray<AvalonDraftGroup<D>>;
  readonly check: (profile: AvalonCompanyProfile, draft: D) => C;
  /** The saved details as a clash names them. */
  readonly saved: (profile: AvalonCompanyProfile) => {
    readonly live: D;
    readonly labels: AvalonDraftLabels<D>;
  };
  readonly m: M;
  readonly send: (input: AvalonCompanyProfileSetInput) => Promise<AvalonListOutcome<unknown>>;
  readonly read: () => Promise<AvalonCompanyProfile | null>;
}

/**
 * Saves a company form over what others saved since it opened, reading again when one lands
 * during the save, three tries at most. Only a clash changes what the form shows: after any
 * other stop the next save starts from the same typed words.
 */
export async function avalonSaveMerged<D extends object, C extends AvalonCompanyChecked>(
  form: AvalonMergedSave<D, C>,
) {
  const opened = form.draftOf(form.base);
  let live = form.live.rev > form.base.rev ? form.live : form.base;
  for (let tries = 1; tries <= 3; tries++) {
    if (tries > 1) {
      const fresh = await form.read();
      if (fresh === null || fresh.rev <= live.rev) break;
      live = fresh;
    }
    const now = form.draftOf(live);
    const moved = rebaseAvalonDraft(opened, form.draft, now, form.groups?.(form.draft, now));
    if (moved.changed && moved.clashes.length > 0) {
      const { live: shown, labels } = form.saved(live);
      const problem = avalonDraftClash(shown, moved.clashes, labels, form.m);
      return { _tag: "clash", base: live, draft: moved.draft, problem } as const;
    }
    const checked = form.check(live, moved.changed ? moved.draft : form.draft);
    if (!checked.ok)
      return { _tag: "invalid", checked: checked as Extract<C, { readonly ok: false }> } as const;
    const outcome = checked.input === null ? null : await form.send(checked.input);
    if (outcome === null || outcome.ok)
      return {
        _tag: "saved",
        note: avalonWaitsForOwner(outcome?.value)
          ? AVALON_WAITS_FOR_OWNER
          : moved.changed
            ? AVALON_FORM_MERGED
            : null,
      } as const;
    if (!outcome.changed) return { _tag: "failed", problem: outcome.problem } as const;
  }
  return { _tag: "failed", problem: AVALON_COMPANY.changed } as const;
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
