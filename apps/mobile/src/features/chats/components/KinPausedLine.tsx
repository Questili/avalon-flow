import { useAtomValue } from "@effect/atom-react";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_AGENT_PAGE } from "@t3tools/client-runtime/kin/kinAgentPage";
import { KIN_PAUSED_CHAT } from "@t3tools/client-runtime/kin/kinPausedChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinAgentId, KinOrgId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient } from "../state/kinClient";

/**
 * Over the composer of a chat whose agent is paused: that messages wait, and Resume where allowed.
 * Solid like the composer, so a feed scrolled up behind it never shows through.
 */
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
    <View accessibilityLiveRegion="polite" className="items-center gap-1.5 bg-screen px-6 py-2">
      <AppText textRole="caption" className="text-center text-foreground-muted">
        {m(KIN_PAUSED_CHAT.line(props.name))}
      </AppText>
      {canResume ? (
        <View className="flex-row justify-center">
          <Button
            tone="secondary"
            size="compact"
            label={m(KIN_PAUSED_CHAT.resume)}
            loading={busy}
            onPress={() => void onResume()}
          />
        </View>
      ) : null}
      {problem === null ? null : (
        <AppText accessibilityRole="alert" textRole="caption" className="text-danger-foreground">
          {problem}
        </AppText>
      )}
    </View>
  );
}
