import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { avalonAnswers } from "../notifications/avalonAnswers";

/** In a chat whose question was answered on a notification: the host doesn't have it yet. */
export function AvalonAnswerWaiting(props: {
  readonly environmentId: EnvironmentId;
  readonly chatId: string;
}) {
  const gt = useGT();
  const waits = useAtomValue(avalonAnswers.waitingAtom).some(
    (answer) => answer.environmentId === props.environmentId && answer.chatId === props.chatId,
  );
  if (!waits) return null;
  return (
    <View accessibilityLiveRegion="polite" className="items-center bg-screen px-6 py-2">
      <AppText textRole="caption" className="text-center text-foreground-muted">
        {gt`Answer not sent yet. It goes when you're connected again.`}
      </AppText>
    </View>
  );
}
