import type {
  AvalonAttachment,
  AvalonEngineActResult,
  AvalonEngineCommand,
  AvalonEngineDoable,
} from "@t3tools/contracts";

import type { M } from "gt-i18n";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { avalonListSend } from "../avalonLists.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";

export type AvalonEngineAnswer =
  | AvalonEngineActResult
  /** No answer came, so it may or may not have been saved. Running the same tap again is safe. */
  | { readonly _tag: "unsent"; readonly say: string; readonly retry: boolean };

/** What takes a record away or ends it for good, which a menu keeps apart, last and in red. */
export const avalonActEnds = (act: AvalonEngineDoable, lastStage: string | undefined): boolean =>
  act.id === "reverse" || (act.confirm && act.to !== undefined && act.to === lastStage);

/**
 * The moves that stand as buttons beside a record's main one, so an answer is as easy to refuse as
 * to give. Three or more would crowd it and stay in the menu, as taking the record away always does.
 */
export const avalonActsBeside = (
  more: ReadonlyArray<AvalonEngineDoable>,
): ReadonlyArray<AvalonEngineDoable> => {
  const moves = more.filter((one) => one.id !== "edit" && one.id !== "reverse");
  return moves.length <= 2 ? moves : [];
};

/**
 * Whether a record's main move is what its page asks for. One that jumps past other steps to the
 * last, such as cancelling what was approved, is there to be found and not urged.
 */
export const avalonActLeads = (
  act: AvalonEngineDoable,
  stages: ReadonlyArray<string>,
  stage: string | null | undefined,
): boolean => {
  const from = stages.indexOf(stage ?? "");
  const to = stages.indexOf(act.to ?? "");
  return from < 0 || to < stages.length - 1 || to - from <= 1;
};

type Adding = Pick<AvalonEngineDoable, "adds" | "label" | "to">;
/** What a step that adds one for each of a list would add now: "95 fees". Null for any other. */
const avalonActAdds = ({ adds }: Adding, m: M): string | null =>
  adds?.count === undefined ? null : adds.count === 0 ? m(COPY.nothingToAdd) : adds.what;
/** A step's button, with what it would add: "Make fees · 95 fees". */
export const avalonActLabel = (act: Adding, m: M): string =>
  [act.label, avalonActAdds(act, m)].filter((one) => one !== null).join(" · ");
/** The same as a sentence, for the question before it. */
export const avalonActSays = ({ adds }: Adding, m: M): string | null =>
  adds?.count === undefined ? null : m(adds.count === 0 ? COPY.addsNone : COPY.adds(adds.what));
/** Taking it would leave everything as it is: it adds nothing and its record stays where it is. */
export const avalonActIdle = ({ adds, to }: Adding, stage: string | null | undefined): boolean =>
  adds?.count === 0 && to === (stage ?? undefined);

export interface AvalonEngineTap {
  readonly requestId: string;
  readonly commands: ReadonlyArray<AvalonEngineCommand>;
  /**
   * Sends it, or sends it again after `unsent`, always under the same `requestId`, so the host saves
   * it once. While one is on its way, or once it is saved, a second call gives the same answer.
   */
  readonly run: () => Promise<AvalonEngineAnswer>;
}

/** One tap: what it does and the id the host knows it by. Different commands are a new tap. */
export function makeAvalonEngineTap(input: {
  readonly commands: ReadonlyArray<AvalonEngineCommand>;
  /** New files the commands name. */
  readonly uploads?: ReadonlyArray<AvalonAttachment> | undefined;
  /** The save these take back, by its `seq`. */
  readonly undoes?: number | undefined;
  readonly newId: () => string;
  readonly online: () => boolean;
  readonly send: (ask: {
    readonly requestId: string;
    readonly commands: ReadonlyArray<AvalonEngineCommand>;
    readonly uploads?: ReadonlyArray<AvalonAttachment>;
    readonly undoes?: number;
  }) => Promise<AtomCommandResult<AvalonEngineActResult, unknown>>;
}): AvalonEngineTap {
  const { commands, undoes, uploads = [] } = input;
  const requestId = input.newId();
  let running: Promise<AvalonEngineAnswer> | null = null;
  const send = async (): Promise<AvalonEngineAnswer> => {
    const result = await avalonListSend({
      online: input.online,
      send: () =>
        input.send({
          requestId,
          commands,
          ...(uploads.length === 0 ? {} : { uploads }),
          ...(undoes === undefined ? {} : { undoes }),
        }),
    });
    if (result.ok) return result.value;
    return { _tag: "unsent", say: result.problem, retry: result.retry === true };
  };
  return {
    requestId,
    commands,
    run: () => {
      running ??= send().then(
        (answer) => {
          if (answer._tag !== "done") running = null;
          return answer;
        },
        (error: unknown) => {
          running = null;
          throw error;
        },
      );
      return running;
    },
  };
}

/**
 * Taps from one form or row. Pressing Save again on the same thing after no answer came is the same
 * tap, so a payment whose answer was lost can't be recorded twice.
 */
export function makeAvalonEngineTaps(
  input: Omit<Parameters<typeof makeAvalonEngineTap>[0], "commands" | "uploads" | "undoes">,
) {
  let last: { readonly key: string; readonly tap: AvalonEngineTap } | null = null;
  return (
    commands: ReadonlyArray<AvalonEngineCommand>,
    uploads?: ReadonlyArray<AvalonAttachment>,
    undoes?: number,
  ): AvalonEngineTap => {
    const key = JSON.stringify(commands);
    if (last?.key === key) return last.tap;
    const tap = makeAvalonEngineTap({ ...input, commands, uploads, undoes });
    const held = {
      key,
      tap: {
        ...tap,
        run: async () => {
          const answer = await tap.run();
          // The host answered, so pressing again means to do it again.
          if (answer._tag !== "unsent" && last === held) last = null;
          return answer;
        },
      },
    };
    last = held;
    return held.tap;
  };
}
