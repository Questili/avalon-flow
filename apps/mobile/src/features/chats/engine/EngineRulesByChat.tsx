import { avalonChangeRulesAsk } from "@t3tools/client-runtime/avalon/engine/drafts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import type { EngineAskChief } from "./useEngineBuild";

/** Where someone would look to change what a Space does: it is asked for in a chat, on the phone. */
export function EngineRulesByChat(props: {
  readonly name: string;
  readonly draft: boolean;
  readonly chief: EngineAskChief | null;
  readonly online: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { chief } = props;
  return (
    <View className="gap-3">
      <ListSection
        footer={
          props.draft
            ? gt`Its rules are changed by chatting with an agent. This page shows the new draft once it is saved.`
            : gt`Its rules are changed by chatting with an agent, who makes a draft for you to check first.`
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
