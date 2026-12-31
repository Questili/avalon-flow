import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonChoiceCardView } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import type { AvalonFilePlanId } from "@t3tools/contracts/avalonFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { Button } from "../../../components/ui/Button";
import { askAvalonWider } from "../state/useAvalonDocOpening";
import { useAvalonFilesChanges } from "../state/useAvalonFiles";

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
  const undo = async (plan?: AvalonFilePlanId) => {
    setState("busy");
    props.onProblem(null);
    const outcome = await changes.undo(props.batchId, plan, widgetId);
    setState(outcome._tag === "done" ? "done" : "idle");
    if (outcome._tag === "wider") askAvalonWider(outcome, m, () => void undo(outcome.planId));
    if (outcome._tag === "refused") props.onProblem(outcome.text);
  };
  if (!changes.canChange) return null;
  return (
    <Button
      label={m(AVALON_FILES.undo)}
      tone="text"
      size="compact"
      loading={state === "busy"}
      disabled={state !== "idle"}
      onPress={() => void undo()}
    />
  );
}
