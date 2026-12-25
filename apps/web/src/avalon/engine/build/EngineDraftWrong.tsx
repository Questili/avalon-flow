import {
  AVALON_DRAFT_WRONG,
  avalonDraftFixAsk,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { toastManager } from "../../../components/ui/toast";
import { useAvalonAskChief } from "../../avalonNavSpaces";
import type { AvalonWorkTarget } from "../../useAvalonWork";

/** Has the agent read why a check turned a draft down, and fix it; null when there is none to ask. */
export function useEngineFixAsk(target: AvalonWorkTarget, name: string) {
  const m = useMessages();
  const askChief = useAvalonAskChief(target);
  const [asking, setAsking] = useState(false);
  if (askChief === null) return null;
  return {
    asking,
    ask: async () => {
      setAsking(true);
      const problem = await askChief(avalonDraftFixAsk(m, name));
      setAsking(false);
      if (problem !== null) toastManager.add({ type: "error", title: problem });
    },
  };
}

/** A draft its check turned down, and the one way on. */
export function EngineDraftWrong(props: {
  readonly target: AvalonWorkTarget;
  readonly name: string;
  readonly online: boolean;
}) {
  const m = useMessages();
  const fix = useEngineFixAsk(props.target, props.name);
  return (
    <Alert variant="info">
      <AlertDescription>{m(AVALON_DRAFT_WRONG)}</AlertDescription>
      {fix === null ? null : (
        <AlertAction>
          <Button
            size="xs"
            variant="outline"
            disabled={fix.asking || !props.online}
            onClick={() => void fix.ask()}
          >
            {m(AVALON_READY_MADE_COPY.send)}
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}
