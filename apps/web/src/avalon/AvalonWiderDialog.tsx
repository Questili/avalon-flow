import {
  AVALON_FILES,
  avalonFilesWidenLabel,
  avalonFilesWiderTitle,
  type AvalonFilesOutcome,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonDocSightChange } from "@t3tools/client-runtime/avalon/react/avalonDocsHooks";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import type { AvalonFilePlanId, AvalonFilesWhenWider } from "@t3tools/contracts/avalonFiles";
import { msg, useMessages } from "gt-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { toastAvalonUndo } from "./avalonUndoToast";
import { useAvalonDocSight } from "./useAvalonDocs";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Who would gain sight of a file or doc, before it is moved, opened or put back. */
export function AvalonWiderDialog(props: {
  readonly wider: {
    readonly text: string;
    readonly gains: ReadonlyArray<unknown>;
    readonly canKeepNarrow?: boolean;
  } | null;
  readonly onChoose: (whenWider: AvalonFilesWhenWider) => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const gains = props.wider?.gains ?? [];
  return (
    <AlertDialog
      open={props.wider !== null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{avalonFilesWiderTitle(gains, m)}</AlertDialogTitle>
          <AlertDialogDescription>{props.wider?.text ?? ""}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {m(AVALON_FILES.cancel)}
          </AlertDialogClose>
          {props.wider?.canKeepNarrow === true ? (
            <Button variant="outline" onClick={() => props.onChoose("keepNarrow")}>
              {m(AVALON_FILES.keepNarrow)}
            </Button>
          ) : null}
          <Button onClick={() => props.onChoose("widen")}>{avalonFilesWidenLabel(gains, m)}</Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/**
 * Who can open a doc, changed from its page as Files changes it: the same question before anyone is
 * let in, the same Undo after. `dialog` is that question, for the caller to draw.
 */
export function useAvalonDocOpening(
  target: AvalonWorkTarget,
  doc: Pick<AvalonDocDetail, "key" | "title" | "version" | "latest">,
  /** The page's own read of the doc, asked again once it changed. */
  onChanged?: () => void,
) {
  const m = useMessages();
  const { canLabel, change, undo } = useAvalonDocSight(target, doc, m);
  const [asking, setAsking] = useState<
    | (Extract<AvalonFilesOutcome, { readonly _tag: "wider" }> & {
        readonly to: AvalonDocSightChange;
      })
    | null
  >(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const run = async (to: AvalonDocSightChange, plan?: AvalonFilePlanId) => {
    setProblem(null);
    setPending(true);
    const outcome = await change(to, plan);
    setPending(false);
    if (outcome._tag === "wider") setAsking({ ...outcome, to });
    else if (outcome._tag === "refused") setProblem(outcome.text);
    if (outcome._tag !== "wider") onChanged?.();
    if (outcome._tag === "done" && outcome.batchId !== null) {
      const { batchId } = outcome;
      toastAvalonUndo({
        title: outcome.text,
        timeout: AVALON_UNDO_MS,
        undone: m(msg("Undone")),
        undo: async () => {
          const undone = await undo(batchId);
          onChanged?.();
          return undone._tag === "done" ? null : undone.text;
        },
      });
    }
  };
  return {
    canLabel,
    pending,
    problem,
    dismiss: () => setProblem(null),
    change: (to: AvalonDocSightChange) => void run(to),
    dialog: (
      <AvalonWiderDialog
        wider={asking === null ? null : { text: asking.text, gains: asking.gains }}
        onChoose={() => {
          setAsking(null);
          if (asking !== null) void run(asking.to, asking.planId);
        }}
        onClose={() => setAsking(null)}
      />
    ),
  };
}
