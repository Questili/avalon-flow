import { useAtomValue } from "@effect/atom-react";
import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_AGENT_PAGE } from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { AVALON_PAUSED_CHAT } from "@t3tools/client-runtime/avalon/avalonPausedChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";

/** Over the composer of a chat whose agent is paused: what happens to a message, and Resume where allowed. */
export function AvalonPausedLine(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly name: string;
}) {
  const m = useMessages();
  const canResume = useAtomValue(avalonClient.leadResume.permissionAtom(props.environmentId));
  const resume = useAtomCommand(avalonClient.leadResume, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const onResume = async () => {
    setBusy(true);
    const outcome = await resume({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, agentId: props.agentId },
    });
    setBusy(false);
    setProblem(
      AsyncResult.isFailure(outcome)
        ? avalonFailureText(
            squashAtomCommandFailure(outcome),
            AVALON_AGENT_PAGE.changeFailed,
            undefined,
            m,
          )
        : null,
    );
  };
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pb-2">
      <p className="text-center text-xs text-muted-foreground">
        {m(AVALON_PAUSED_CHAT.line(props.name))}
      </p>
      {canResume ? (
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void onResume()}>
          {m(AVALON_PAUSED_CHAT.resume)}
        </Button>
      ) : null}
      {problem === null ? null : (
        <p role="alert" className="w-full text-center text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
    </div>
  );
}
