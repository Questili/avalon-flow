import { useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_AGENT_PAGE } from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { AVALON_PAUSED_CHAT } from "@t3tools/client-runtime/avalon/avalonPausedChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";

/**
 * Over the composer of a chat whose agent is paused: that messages wait, and Resume where allowed.
 * Solid like the composer, so a feed scrolled up behind it never shows through.
 */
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
    <View accessibilityLiveRegion="polite" className="items-center gap-1.5 bg-screen px-6 py-2">
      <AppText textRole="caption" className="text-center text-foreground-muted">
        {m(AVALON_PAUSED_CHAT.line(props.name))}
      </AppText>
      {canResume ? (
        <View className="flex-row justify-center">
          <Button
            tone="secondary"
            size="compact"
            label={m(AVALON_PAUSED_CHAT.resume)}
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
