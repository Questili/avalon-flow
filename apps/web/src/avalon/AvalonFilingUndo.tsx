import { AVALON_FILES, type AvalonFilesOutcome } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonChoiceCardView } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import type { AvalonFilePlanId } from "@t3tools/contracts/avalonFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { AvalonWiderDialog } from "./AvalonWiderDialog";
import { useAvalonFilesChanges } from "./useAvalonFiles";

/** Undo on an applied Files card: puts the whole batch back, asking first if more people would see it. */
export function AvalonFilingUndo(props: {
  readonly environmentId: EnvironmentId;
  readonly choice: Pick<AvalonChoiceCardView, "orgId" | "widgetId">;
  readonly batchId: string;
  readonly onProblem: (text: string | null) => void;
}) {
  const m = useMessages();
  const { orgId, widgetId } = props.choice;
  const changes = useAvalonFilesChanges({ environmentId: props.environmentId, orgId }, m);
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [wider, setWider] = useState<Extract<AvalonFilesOutcome, { _tag: "wider" }> | null>(null);
  const undo = async (plan?: AvalonFilePlanId) => {
    setState("busy");
    props.onProblem(null);
    const outcome = await changes.undo(props.batchId, plan, widgetId);
    setState(outcome._tag === "done" ? "done" : "idle");
    if (outcome._tag === "wider") setWider(outcome);
    if (outcome._tag === "refused") props.onProblem(outcome.text);
  };
  if (!changes.canChange) return null;
  return (
    <>
      <Button
        variant="ghost-muted"
        size="xs"
        aria-busy={state === "busy"}
        disabled={state !== "idle"}
        onClick={() => void undo()}
      >
        {m(AVALON_FILES.undo)}
      </Button>
      <AvalonWiderDialog
        wider={wider === null ? null : { text: wider.text, gains: wider.gains }}
        onChoose={() => {
          const plan = wider?.planId;
          setWider(null);
          void undo(plan);
        }}
        onClose={() => setWider(null)}
      />
    </>
  );
}
