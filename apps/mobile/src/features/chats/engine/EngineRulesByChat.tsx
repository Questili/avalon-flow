import { avalonChangeRulesAsk } from "@t3tools/client-runtime/avalon/engine/drafts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { AvalonConnectAiLine } from "../components/AvalonIntro";
import { useAvalonNeedsAi } from "../state/useAvalonFirstAgent";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import type { EngineAskChief } from "./useEngineBuild";

/** Where someone would look to change what a Space does: it is asked for in a chat, on the phone. */
export function EngineRulesByChat(props: {
  readonly target: AvalonWorkTarget;
  readonly name: string;
  readonly draft: boolean;
  readonly chief: EngineAskChief | null;
  readonly online: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { chief } = props;
  const needsAi = useAvalonNeedsAi(props.target);
  if (chief === null && needsAi)
    return <AvalonConnectAiLine environmentId={props.target.environmentId} />;
  return (
    <View className="gap-3">
      <ListSection
        footer={
          props.draft
            ? gt`Its rules are changed by chatting with an agent. This page shows what changed once it is saved.`
            : gt`Its rules are changed by chatting with an agent. You read the change before it is live.`
        }
      >
        {chief === null ? (
          <ListRowLayout
            icon="bubble.left"
            label={gt`Set up a Chief of staff to change its rules`}
          />
        ) : (
          <ListActionRow
            icon="bubble.left"
            tone="accent"
            label={gt`Ask for a change to its rules`}
            loading={chief.busy}
            disabled={chief.busy || !props.online}
            onPress={() => chief.ask(avalonChangeRulesAsk(m, props.name, props.draft))}
          />
        )}
      </ListSection>
      {chief === null || chief.problem === null ? null : (
        <Notice tone="danger" message={chief.problem} />
      )}
    </View>
  );
}
