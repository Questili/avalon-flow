import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonChatRecordRef } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

/**
 * The record a record's discussion is about, under the chat's bar: a tap opens it over the chat,
 * so Back returns to the same place in the conversation.
 */
export function AvalonChatRecordPin(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly recordRef: AvalonChatRecordRef;
}) {
  const grows = useAvalonTextGrows();
  const m = useMessages();
  const navigation = useNavigation();
  const { recordRef } = props;
  return (
    <View className="px-4 pb-1">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={m(AVALON_SPACE_COPY.openRecord) + ": " + recordRef.title}
        onPress={() =>
          navigation.navigate("AvalonEngineRecord", {
            environmentId: props.environmentId,
            orgId: props.orgId,
            space: recordRef.space,
            record: recordRef.key,
          })
        }
        className="min-h-11 flex-row items-center gap-2 rounded-xl bg-grouped-card px-3 py-1 active:opacity-70"
      >
        <SymbolView name="doc.text" size={14} tintColorClassName="accent-icon-muted" />
        <Text
          textRole="footnote"
          numberOfLines={avalonLines(1, grows)}
          ellipsizeMode="tail"
          className="min-w-0 flex-1 font-t3-medium text-foreground"
        >
          {recordRef.title}
        </Text>
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </View>
  );
}
