import {
  avalonDraftFixAll,
  avalonDraftFixOne,
  type AvalonEngineProblem,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import { useMessages } from "gt-react";
import { useState } from "react";

import { toastManager } from "../../../components/ui/toast";
import { useAvalonAskChief } from "../../avalonNavSpaces";
import type { AvalonWorkTarget } from "../../useAvalonWork";

/** Hands what keeps a Space from going live to the Chief of staff; null while nobody can be asked. */
export function useAskDraftFix(target: AvalonWorkTarget, name: string) {
  const m = useMessages();
  const askChief = useAvalonAskChief(target);
  const [asking, setAsking] = useState(false);
  if (askChief === null || asking) return { onFixOne: null, onFixAll: null };
  const send = async (message: string) => {
    setAsking(true);
    const problem = await askChief(message);
    setAsking(false);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };
  return {
    onFixOne: (one: AvalonEngineProblem) => void send(avalonDraftFixOne(m, name, one)),
    onFixAll: (all: ReadonlyArray<AvalonEngineProblem>) =>
      void send(avalonDraftFixAll(m, name, all)),
  };
}
