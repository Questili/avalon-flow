import type {
  KinEngineActResult,
  KinEngineCommand,
  KinEngineDoable,
  KinEngineRow,
} from "@t3tools/contracts";
import { useRef, useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { uuidv4 } from "../../../lib/uuid";
import { kinHaptics } from "../kinHaptics";

export type EngineSend = (
  requestId: string,
  commands: ReadonlyArray<KinEngineCommand>,
) => Promise<
  | { readonly ok: true; readonly value: KinEngineActResult }
  | { readonly ok: false; readonly problem: string }
>;

export type EngineAnswer =
  | (Extract<KinEngineActResult, { readonly _tag: "refused" }> & { readonly title: string })
  | (Extract<KinEngineActResult, { readonly _tag: "same" }> & {
      readonly title: string;
      readonly commands: ReadonlyArray<KinEngineCommand>;
    });

/** The command a plain tap sends, once everything it asks for is filled in. */
export function engineCommand(
  doable: KinEngineDoable,
  row: Pick<KinEngineRow, "id" | "rev"> | null,
  fields: Extract<KinEngineCommand, { readonly do: "add" }>["with"],
): KinEngineCommand | null {
  if (doable.id === "add") return { do: "add", kind: doable.kind, with: fields };
  if (row === null) return null;
  if (doable.id === "edit") return { do: "edit", id: row.id, rev: row.rev, with: fields };
  if (doable.id === "reverse") return { do: "reverse", id: row.id };
  return {
    do: "move",
    id: row.id,
    rev: row.rev,
    by: doable.id,
    ...(Object.keys(fields).length === 0 ? {} : { with: fields }),
  };
}

/** Keeps both: the same request again, saying which records it was told it looks like. */
export const engineKeepingBoth = (answer: Extract<EngineAnswer, { readonly _tag: "same" }>) =>
  answer.commands.map((command, step) =>
    step === answer.step && command.do === "add"
      ? {
          ...command,
          notSameAs: [...(command.notSameAs ?? []), ...answer.like.map((row) => row.id)],
        }
      : command,
  );

/**
 * Sends one act at a time and holds what the host said back. A request that got no answer is sent
 * again under the same id, so a payment tapped twice in a lift is still one payment.
 */
export function useEngineActs(send: EngineSend) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [answer, setAnswer] = useState<EngineAnswer | null>(null);
  const sending = useRef(false);
  const unanswered = useRef<{ readonly key: string; readonly id: string } | null>(null);

  const run = async (
    title: string,
    commands: ReadonlyArray<KinEngineCommand>,
    on = "",
  ): Promise<Extract<KinEngineActResult, { readonly _tag: "done" }> | null> => {
    if (sending.current) return null;
    sending.current = true;
    setBusy(on);
    setProblem(null);
    setAnswer(null);
    const key = JSON.stringify(commands);
    const requestId = unanswered.current?.key === key ? unanswered.current.id : uuidv4();
    unanswered.current = { key, id: requestId };
    const out = await send(requestId, commands);
    sending.current = false;
    setBusy(null);
    if (!out.ok) {
      kinHaptics.error();
      setProblem(out.problem);
      return null;
    }
    unanswered.current = null;
    const { value } = out;
    if (value._tag === "done") {
      kinHaptics.success();
      return value;
    }
    kinHaptics.warning();
    setAnswer(value._tag === "same" ? { ...value, title, commands } : { ...value, title });
    return null;
  };
  return {
    busy,
    problem,
    answer,
    run,
    clear: () => {
      setProblem(null);
      setAnswer(null);
    },
  };
}
export type EngineActs = ReturnType<typeof useEngineActs>;

/** Asks once before what the same person can't undo. */
export function engineConfirmed(
  doable: KinEngineDoable,
  words: { readonly title: string; readonly message: string },
  onConfirm: () => void,
) {
  if (!doable.confirm) return onConfirm();
  void Dialog.confirm({ ...words, confirmText: doable.label, onConfirm });
}
