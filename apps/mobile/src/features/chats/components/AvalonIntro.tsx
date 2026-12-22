import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import {
  avalonIntroSendsTo,
  AVALON_INTRO_COUNTRY,
  AVALON_INTRO_PROMPTS,
  AVALON_INTRO_START_HINT,
} from "@t3tools/client-runtime/avalon/avalonIntro";
import { avalonLeadIntroDetail } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonIntroSetUpLine } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { useAvalonWhatWeSellAnswer } from "../state/useAvalonDocs";
import { useAvalonIsOwnerLevel } from "../state/avalonChatOnly";
import { useAvalonCountryNeeded } from "../state/useAvalonMoney";

/**
 * First run in the owner's chat with their lead: what the lead is for and a few asks to start with.
 * Gone once the owner has sent anything (`avalonIntroVisible`).
 */
export function AvalonIntro(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentName: string;
  /** What the owner made the lead for; null until it loads, or when it has none. */
  readonly charter: string | null;
  /** The viewer's own Chief of staff, whose intro may name the company's answer. */
  readonly setsUp: boolean;
  readonly onSend: (text: string) => void;
  readonly onStart: (text: string) => void;
}) {
  const navigation = useNavigation();
  const countryNeeded = useAvalonCountryNeeded(props);
  const ownerLevel = useAvalonIsOwnerLevel(props.environmentId);
  const answer = useAvalonWhatWeSellAnswer(props, props.setsUp && ownerLevel);
  const detail = avalonLeadIntroDetail(props.charter);
  return (
    <View className="w-full max-w-[520px] self-center">
      <EmptyState
        variant="plain"
        title={
          (props.charter ?? "").trim() === "" ? `What ${props.agentName} does` : props.agentName
        }
        detail={
          typeof answer === "string"
            ? `${detail}\n\n${avalonIntroSetUpLine(props.agentName, answer)}`
            : detail
        }
        action={
          <View className="flex-row flex-wrap justify-center gap-2">
            {countryNeeded && ownerLevel ? (
              <Button
                tone="primary"
                size="compact"
                label={AVALON_INTRO_COUNTRY}
                onPress={() =>
                  navigation.navigate("AvalonCompany", {
                    environmentId: String(props.environmentId),
                    orgId: String(props.orgId),
                  })
                }
              />
            ) : null}
            {AVALON_INTRO_PROMPTS.map((prompt) =>
              prompt.send ? (
                <Button
                  key={prompt.text}
                  tone="secondary"
                  size="compact"
                  label={prompt.label}
                  accessibilityHint={avalonIntroSendsTo(props.agentName)}
                  onPress={() => props.onSend(prompt.text)}
                />
              ) : (
                <Button
                  key={prompt.text}
                  tone="secondary"
                  size="compact"
                  label={prompt.label}
                  accessibilityHint={AVALON_INTRO_START_HINT}
                  onPress={() => props.onStart(prompt.text)}
                />
              ),
            )}
          </View>
        }
      />
    </View>
  );
}
