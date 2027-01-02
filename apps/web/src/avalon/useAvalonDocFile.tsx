import { AVALON_FILES, type AvalonFilesOutcome } from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import type {
  AvalonFileItem,
  AvalonFilePlanId,
  AvalonFileStep,
  AvalonFilesWhenWider,
} from "@t3tools/contracts/avalonFiles";
import { msg, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { AvalonFolderPicker } from "./AvalonFolderPicker";
import { AvalonWiderDialog } from "./AvalonWiderDialog";
import { toastAvalonUndo } from "./avalonUndoToast";
import { useAvalonDocItem, useAvalonFilesChanges } from "./useAvalonFiles";
import type { AvalonWorkTarget } from "./useAvalonWork";

/**
 * A doc copied or moved to Trash from its own page, as its row in Files does both: the same folder
 * picker, the same question before more people see it, the same Undo.
 */
export function useAvalonDocFile(
  target: AvalonWorkTarget,
  doc: AvalonDocDetail | null,
  onProblem: (problem: string | null) => void,
) {
  const m = useMessages();
  const changes = useAvalonFilesChanges(target, m);
  const find = useAvalonDocItem(target);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<AvalonFileItem | null>(null);
  const [asking, setAsking] = useState<
    | (Extract<AvalonFilesOutcome, { readonly _tag: "wider" }> & {
        readonly item: AvalonFileItem;
        readonly to: AvalonFileStep;
      })
    | null
  >(null);

  /** One thing at a time: a second press while Files looks the doc up does nothing. */
  const withItem = async (run: (item: AvalonFileItem) => Promise<void> | void) => {
    if (doc === null || working.current) return;
    working.current = true;
    setBusy(true);
    onProblem(null);
    const item = await find(doc);
    if (item === null) onProblem(m(AVALON_FILES.changeFailed));
    else await run(item);
    working.current = false;
    setBusy(false);
  };
  /** Says a change went through, with its Undo; else why not. */
  const settle = (outcome: Exclude<AvalonFilesOutcome, { readonly _tag: "wider" }>) => {
    if (outcome._tag === "refused") return outcome.text;
    const { batchId } = outcome;
    toastAvalonUndo({
      title: outcome.text,
      timeout: AVALON_UNDO_MS,
      undone: m(msg("Undone")),
      undo:
        batchId === null
          ? null
          : async () => {
              const undone = await changes.undo(batchId);
              return undone._tag === "done" ? null : undone.text;
            },
    });
    return null;
  };
  const copyTo = async (
    item: AvalonFileItem,
    to: AvalonFileStep,
    whenWider?: AvalonFilesWhenWider,
    plan?: AvalonFilePlanId,
  ) => {
    const outcome = await changes.moveOrCopy("copy", [item.id], to, whenWider, plan);
    if (outcome._tag !== "wider") return settle(outcome);
    setAsking({ ...outcome, item, to });
    return null;
  };
  return {
    busy,
    canCopy:
      doc !== null &&
      changes.canLabel &&
      !doc.archived &&
      doc.character !== true &&
      doc.version.version === doc.latest.version,
    copy: () => void withItem(setPicking),
    trash: (onDone: () => void) =>
      void withItem(async (item) => {
        const outcome = await changes.trash([item.id]);
        const refusal = outcome._tag === "wider" ? outcome.text : settle(outcome);
        if (refusal === null) onDone();
        else onProblem(refusal);
      }),
    dialogs: (
      <>
        {picking === null ? null : (
          <AvalonFolderPicker
            {...target}
            picking={{ kind: "copy", items: [picking] }}
            start={picking.parentId}
            onPick={(to) => copyTo(picking, to)}
            onClose={() => setPicking(null)}
          />
        )}
        <AvalonWiderDialog
          wider={asking}
          onChoose={(whenWider) => {
            const asked = asking;
            setAsking(null);
            if (asked === null) return;
            void copyTo(
              asked.item,
              asked.to,
              whenWider,
              whenWider === "widen" ? asked.planId : undefined,
            ).then(onProblem);
          }}
          onClose={() => setAsking(null)}
        />
      </>
    ),
  };
}
