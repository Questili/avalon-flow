import type { KinEngineAnswer, KinEngineTap } from "@t3tools/client-runtime/kin/engine/act";
import { kinSameChoices } from "@t3tools/client-runtime/kin/engine/forms";
import type { KinEngineActResult, KinEngineCommand, KinEngineDoable } from "@t3tools/contracts";
import { useRef, useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { kinHaptics } from "../kinHaptics";

/** One tap, ready to send: sent again after no answer, it is still the same tap to the host. */
export type EngineSend = (
  commands: ReadonlyArray<KinEngineCommand>,
) => Pick<KinEngineTap, "commands" | "run">;

export type EngineAnswer = Extract<
  KinEngineActResult,
  { readonly _tag: "refused" } | { readonly _tag: "same" }
> & { readonly title: string; readonly commands: ReadonlyArray<KinEngineCommand> };

/** Sends one act at a time and holds what the host said back. */
export function useEngineActs(send: EngineSend) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [answer, setAnswer] = useState<EngineAnswer | null>(null);
  const sending = useRef(false);
  const unsent = useRef<{ readonly key: string; readonly tap: ReturnType<EngineSend> } | null>(
    null,
  );

  /** Whether it was saved. `on` is the record that shows it is being saved. */
  const run = async (
    title: string,
    commands: ReadonlyArray<KinEngineCommand>,
    on = "",
  ): Promise<boolean> => {
    if (sending.current) return false;
    sending.current = true;
    setBusy(on);
    setProblem(null);
    setAnswer(null);
    // The same act tapped again after no answer is that tap, so a payment is never saved twice.
    const key = JSON.stringify(commands);
    const tap = unsent.current?.key === key ? unsent.current.tap : send(commands);
    unsent.current = { key, tap };
    const out: KinEngineAnswer = await tap.run();
    sending.current = false;
    setBusy(null);
    if (out._tag === "unsent") {
      kinHaptics.error();
      setProblem(out.say);
      return false;
    }
    unsent.current = null;
    if (out._tag === "done") {
      kinHaptics.success();
      return true;
    }
    kinHaptics.warning();
    setAnswer({ ...out, title, commands });
    return false;
  };
  return {
    busy,
    problem,
    answer,
    run,
    /** Sends what looked like a record already here again, saying the two are different. */
    keepBoth: () =>
      answer?._tag === "same"
        ? run(answer.title, kinSameChoices(answer, answer.commands).both)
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
  void Dialog.confirm({ ...words, confirmText: doable.label, onConfirm });
}
