import type { AvalonEngineQuickAddResult } from "@t3tools/contracts/avalonEngineSearch";
import type { AvalonEngineWaitItem } from "@t3tools/contracts/avalonEngineWaits";
import type { M } from "gt-i18n";
import { useState } from "react";

import { runAvalonCommand } from "../avalonRunCommand.ts";
import { avalonListSend } from "../avalonLists.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "../react/avalonHookApp.ts";
import { avalonSchedule } from "../react/avalonPeopleHooks.ts";
import type { AvalonUndoUnanswered } from "../avalonUndo.ts";
import { avalonUndoUnanswered } from "./added.ts";
import { avalonUndoLeft } from "./copy.ts";
import type { makeAvalonEngineHooks } from "./hooks.ts";
import { makeAvalonEngineSearchClient } from "./search.ts";
import type { AvalonSpaceWaitRow } from "./waits.ts";

/** How long Home may take to leave out what was finished here before its row is shown again. */
const LANDS_MS = 10_000;

type Act = ReturnType<ReturnType<typeof makeAvalonEngineHooks>["useAvalonEngineAct"]>["act"];
type Form = AvalonEngineQuickAddResult["options"][number];

/** What came of pressing a wait's step. Null when a press before it is still on its way. */
export type AvalonWaitPressed =
  | {
      readonly _tag: "done";
      /** What the record is called now, and which it is: "Done", "Send the quote". */
      readonly did: string;
      readonly to: string;
      /** Takes it back: null once it is, what stays otherwise, or why it couldn't be, as text. */
      readonly undo: (
        m: M,
      ) => Promise<string | null | { readonly detail: string } | AvalonUndoUnanswered>;
    }
  | {
      readonly _tag: "form";
      readonly form: Form;
      readonly about: AvalonEngineQuickAddResult["about"];
    }
  /** Its form isn't this person's any more: the record itself says why. */
  | { readonly _tag: "open" }
  | { readonly _tag: "failed"; readonly say: string };

/** The waits being acted on, by record: on their way, or done and not yet gone from what was read. */
export type AvalonWaitsHeld = ReadonlyMap<string, "busy" | "done">;

/** What pressing one asks of the host. */
export interface AvalonWaitCalls {
  /** This person may change things from this device. */
  readonly may: boolean;
  readonly act: Act;
  /** The form that adds one of `kind` to this record. */
  readonly form: (
    record: string,
    kind: string,
  ) => Promise<
    | { readonly ok: true; readonly value: AvalonEngineQuickAddResult }
    | { readonly ok: false; readonly problem: string }
  >;
}

/** Runs what Home offers beside a wait, one press at a time for each record. */
export function makeAvalonWaitSteps(input: {
  readonly onChange: (held: AvalonWaitsHeld) => void;
  readonly schedule: (run: () => void, ms: number) => () => void;
}) {
  let held: AvalonWaitsHeld = new Map();
  const stops = new Map<string, () => void>();
  const set = (key: string, now?: "busy" | "done") => {
    stops.get(key)?.();
    stops.delete(key);
    const next = new Map(held);
    if (now === undefined) next.delete(key);
    else next.set(key, now);
    held = next;
    if (now === "done")
      stops.set(
        key,
        input.schedule(() => set(key), LANDS_MS),
      );
    input.onChange(held);
  };
  return async (
    key: string,
    { next, recordId, title }: AvalonEngineWaitItem,
    calls: Pick<AvalonWaitCalls, "act" | "form">,
  ): Promise<AvalonWaitPressed | null> => {
    if (next === undefined || held.has(key)) return null;
    set(key, "busy");
    if (next.tap === undefined) {
      const read = await calls.form(recordId, next.kind);
      set(key);
      if (!read.ok) return { _tag: "failed", say: read.problem };
      const [form] = read.value.options;
      return form === undefined
        ? { _tag: "open" }
        : { _tag: "form", form, about: read.value.about };
    }
    const { move, rev: seen, done, back } = next.tap;
    const answer = await calls.act([{ do: "move", id: recordId, by: move, rev: seen }]);
    if (answer._tag !== "done") {
      set(key);
      return answer._tag === "same" ? { _tag: "open" } : { _tag: "failed", say: answer.say };
    }
    set(key, "done");
    const rev = answer.wrote.find((one) => one.id === recordId)?.rev;
    return {
      _tag: "done",
      did: done,
      to: title,
      undo: async (m) => {
        const undone = await calls.act(
          back.map((by, at) => ({
            do: "move" as const,
            id: recordId,
            by,
            ...(at > 0 || rev === undefined ? {} : { rev }),
          })),
          undefined,
          answer.seq,
        );
        if (undone._tag !== "done")
          return undone._tag === "same" ? null : (avalonUndoUnanswered(undone) ?? undone.say);
        set(key);
        const detail = avalonUndoLeft(undone, m);
        return detail === null ? null : { detail };
      },
    };
  };
}

const NONE: AvalonWaitsHeld = new Map();

/** `rows` without what was just finished here, and the step each of the others offers. */
export function useAvalonWaitSteps(
  { environmentId, orgId }: AvalonScreenTarget,
  rows: ReadonlyArray<AvalonSpaceWaitRow>,
  calls: AvalonWaitCalls,
) {
  const [held, setHeld] = useState(NONE);
  const [press] = useState(() =>
    makeAvalonWaitSteps({ onChange: setHeld, schedule: avalonSchedule }),
  );
  const keyOf = (item: AvalonEngineWaitItem) =>
    JSON.stringify([environmentId, orgId, item.recordId]);
  return {
    rows: rows.filter((row) => row._tag !== "wait" || held.get(keyOf(row.item)) !== "done"),
    /** Undefined where this person, or this device, may do nothing about it from here. */
    stepOf: (item: AvalonEngineWaitItem) =>
      item.next === undefined || !calls.may
        ? undefined
        : {
            label: item.next.label,
            busy: held.get(keyOf(item)) === "busy",
            press: () => press(keyOf(item), item, calls),
          },
  };
}

/** Those calls on one app's client. Call once per app. */
export function makeAvalonWaitCalls<R, ER>(
  app: AvalonHookApp<R, ER>,
  {
    useAvalonEngineAct,
  }: Pick<ReturnType<typeof makeAvalonEngineHooks<R, ER>>, "useAvalonEngineAct">,
) {
  const client = makeAvalonEngineSearchClient(app.runtime);
  return function useAvalonWaitCalls(target: AvalonScreenTarget): AvalonWaitCalls {
    const { environmentId, orgId } = target;
    const { may, act } = useAvalonEngineAct(target);
    return {
      may,
      act,
      form: (record, kind) =>
        avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.engineQuickAdd, {
              environmentId,
              input: { orgId, record, kind },
            }),
        }),
    };
  };
}
