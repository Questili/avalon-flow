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

/** A draft its check turned down, and the one way on: the agent reads why and fixes it. */
export function EngineDraftWrong(props: {
  readonly target: AvalonWorkTarget;
  readonly name: string;
  readonly online: boolean;
}) {
  const m = useMessages();
  const askChief = useAvalonAskChief(props.target);
  const [asking, setAsking] = useState(false);
  const ask = async () => {
    if (askChief === null) return;
    setAsking(true);
    const problem = await askChief(avalonDraftFixAsk(m, props.name));
    setAsking(false);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };
  return (
    <Alert variant="info">
      <AlertDescription>{m(AVALON_DRAFT_WRONG)}</AlertDescription>
      {askChief === null ? null : (
        <AlertAction>
          <Button
            size="xs"
            variant="outline"
            disabled={asking || !props.online}
            onClick={() => void ask()}
          >
            {m(AVALON_READY_MADE_COPY.send)}
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}
