import type { KinEngineAnswer } from "@t3tools/client-runtime/kin/engine/act";
import { kinSameChoices } from "@t3tools/client-runtime/kin/engine/forms";
import type {
  KinAttachment,
  KinEngineActResult,
  KinEngineCommand,
  KinEngineDoable,
} from "@t3tools/contracts";
import { useRef, useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { kinHaptics } from "../kinHaptics";
import type { EngineBefore } from "./engineUndo";

/**
 * Saves all of these or none. Sent again after no answer, it is still the same tap to the host.
 * `before` is the record as it was, for a change that can be taken back.
 */
export type EngineSend = (
  commands: ReadonlyArray<KinEngineCommand>,
  before?: EngineBefore,
  /** New files the commands name. */
  uploads?: ReadonlyArray<KinAttachment>,
) => Promise<KinEngineAnswer>;

export type EngineAnswer = Extract<
  KinEngineActResult,
  { readonly _tag: "refused" } | { readonly _tag: "same" }
> & {
  readonly title: string;
  readonly commands: ReadonlyArray<KinEngineCommand>;
  readonly uploads?: ReadonlyArray<KinAttachment> | undefined;
};

/** Sends one act at a time and holds what the host said back. */
export function useEngineActs(send: EngineSend) {
  const [busy, setBusy] = useState<string | null>(null);
  const [doing, setDoing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [answer, setAnswer] = useState<EngineAnswer | null>(null);
  const sending = useRef(false);

  /** Whether it was saved. The record in `before` shows that it is being saved. */
  const run = async (
    title: string,
    commands: ReadonlyArray<KinEngineCommand>,
    before?: EngineBefore,
    options?: {
      readonly keepAnswer?: boolean;
      readonly uploads?: ReadonlyArray<KinAttachment> | undefined;
    },
  ): Promise<boolean> => {
    if (sending.current) return false;
    sending.current = true;
    setBusy(before?.row.id ?? "");
    setDoing(title);
    setProblem(null);
    if (options?.keepAnswer !== true) setAnswer(null);
    const out = await send(commands, before, options?.uploads);
    sending.current = false;
    setBusy(null);
    setDoing(null);
    if (out._tag === "unsent") {
      kinHaptics.error();
      setProblem(out.say);
      return false;
    }
    if (out._tag === "done") {
      kinHaptics.success();
      setAnswer(null);
      return true;
    }
    kinHaptics.warning();
    setAnswer({ ...out, title, commands, uploads: options?.uploads });
    return false;
  };
  return {
    busy,
    /** Reads something about a record before anything is done to it, and says why when it can't. */
    look: async (
      id: string,
      read: () => Promise<
        | { readonly ok: true; readonly can: KinEngineDoable }
        | { readonly ok: false; readonly problem: string }
      >,
    ): Promise<KinEngineDoable | null> => {
      if (sending.current) return null;
      sending.current = true;
      setBusy(id);
      setProblem(null);
      const found = await read();
      sending.current = false;
      setBusy(null);
      if (found.ok) return found.can;
      setProblem(found.problem);
      return null;
    },
    /** The title of the act being saved, so only the button that was tapped shows it. */
    doing,
    problem,
    answer,
    run,
    /** Sends what looked like a record already here again, saying the two are different. */
    keepBoth: () =>
      answer?._tag === "same"
        ? run(answer.title, kinSameChoices(answer, answer.commands).both, undefined, {
            keepAnswer: true,
            uploads: answer.uploads,
          })
        : Promise.resolve(false),
    clear: () => {
      setProblem(null);
      setAnswer(null);
    },
  };
}

/** Asks once before what the same person can't undo. */
export function engineConfirmed(
  doable: KinEngineDoable,
  words: { readonly title: string; readonly message: string },
  onConfirm: () => void,
) {
  if (!doable.confirm) return onConfirm();
  void Dialog.confirm({
    ...words,
    confirmText: doable.label,
    destructive: doable.id === "reverse",
    onConfirm,
  });
}
