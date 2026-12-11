import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_AGENT_PAGE } from "@t3tools/client-runtime/kin/kinAgentPage";
import { KIN_PAUSED_CHAT } from "@t3tools/client-runtime/kin/kinPausedChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinAgentId, KinOrgId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import { kinClient } from "./kinClient";

/** Over the composer of a chat whose agent is paused: what happens to a message, and Resume where allowed. */
export function KinPausedLine(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly name: string;
}) {
  const m = useMessages();
  const canResume = useAtomValue(kinClient.leadResume.permissionAtom(props.environmentId));
  const resume = useAtomCommand(kinClient.leadResume, { reportFailure: false });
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
        ? kinFailureText(
            squashAtomCommandFailure(outcome),
            KIN_AGENT_PAGE.changeFailed,
            undefined,
            m,
          )
        : null,
    );
  };
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pb-2">
      <p className="text-center text-xs text-muted-foreground">
        {m(KIN_PAUSED_CHAT.line(props.name))}
      </p>
      {canResume ? (
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void onResume()}>
          {m(KIN_PAUSED_CHAT.resume)}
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
