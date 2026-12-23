import type {
  AvalonAttachment,
  AvalonEngineActResult,
  AvalonEngineCommand,
} from "@t3tools/contracts";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { avalonListSend } from "../avalonLists.ts";

export type AvalonEngineAnswer =
  | AvalonEngineActResult
  /** No answer came, so it may or may not have been saved. Running the same tap again is safe. */
  | { readonly _tag: "unsent"; readonly say: string; readonly retry: boolean };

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
  readonly newId: () => string;
  readonly online: () => boolean;
  readonly send: (ask: {
    readonly requestId: string;
    readonly commands: ReadonlyArray<AvalonEngineCommand>;
    readonly uploads?: ReadonlyArray<AvalonAttachment>;
  }) => Promise<AtomCommandResult<AvalonEngineActResult, unknown>>;
}): AvalonEngineTap {
  const { commands, uploads = [] } = input;
  const requestId = input.newId();
  let running: Promise<AvalonEngineAnswer> | null = null;
  const send = async (): Promise<AvalonEngineAnswer> => {
    const result = await avalonListSend({
      online: input.online,
      send: () => input.send({ requestId, commands, ...(uploads.length === 0 ? {} : { uploads }) }),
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
  input: Omit<Parameters<typeof makeAvalonEngineTap>[0], "commands" | "uploads">,
) {
  let last: { readonly key: string; readonly tap: AvalonEngineTap } | null = null;
  return (
    commands: ReadonlyArray<AvalonEngineCommand>,
    uploads?: ReadonlyArray<AvalonAttachment>,
  ): AvalonEngineTap => {
    const key = JSON.stringify(commands);
    if (last?.key === key) return last.tap;
    const tap = makeAvalonEngineTap({ ...input, commands, uploads });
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
