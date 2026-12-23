import { useNavigation } from "@react-navigation/native";
import {
  AVALON_CHAT_AGREEMENT as COPY,
  makeAvalonChatAgreements,
  type AvalonChatAgreementProps,
} from "@t3tools/client-runtime/avalon/react/avalonAgreementHooks";
import { useMessages } from "gt-react-native";
import { TextInput, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected } from "./state/useAvalonHost";

const useAvalonChatAgreements = makeAvalonChatAgreements({
  avalonClient,
  registry: appAtomRegistry,
  useAtomCommand,
  avalonHostConnected,
});

export function AvalonChatPromises(props: AvalonChatAgreementProps) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const page = useAvalonChatAgreements(props);
  if (!page.rows.length && !page.problem && !page.latest) return null;
  return (
    <View className="gap-2 px-4 py-1">
      {page.rows.map(({ key, item, actions, editing }) => (
        <View key={key}>
          <Text className="text-foreground-muted" textRole="footnote">
            {m(item.state === "open" ? COPY.recorded : COPY[item.state])}
          </Text>
          {editing ? (
            <>
              <TextInput
                multiline
                className="min-h-12 rounded-lg bg-subtle px-3 py-2 text-foreground"
                maxLength={280}
                value={editing.text}
                accessibilityLabel={m(COPY.title)}
                editable={!page.busy}
                onChangeText={editing.type}
              />
              <View className="flex-row flex-wrap">
                <Button
                  disabled={page.busy || !editing.text.trim()}
                  onPress={editing.save}
                  label={m(COPY.save)}
                />
                <Button
                  tone="text"
                  disabled={page.busy}
                  onPress={editing.cancel}
                  label={m(COPY.cancel)}
                />
              </View>
            </>
          ) : (
            <>
              <Text className="text-foreground">{item.title}</Text>
              <View className="flex-row flex-wrap">
                {props.messageId ? null : (
                  <Button
                    tone="text"
                    onPress={() =>
                      navigation.navigate("AvalonChat", {
                        environmentId,
                        orgId,
                        chatId: item.chatId,
                        message: item.messageId,
                      })
                    }
                    label={m(COPY.source)}
                  />
                )}
                {actions.map((action) => (
                  <Button
                    tone="text"
                    disabled={page.busy}
                    key={m(action.label)}
                    onPress={action.run}
                    label={m(action.label)}
                  />
                ))}
              </View>
            </>
          )}
        </View>
      ))}
      {page.problem ? <Text className="text-danger-foreground">{page.problem}</Text> : null}
      {page.older ? <Button tone="text" onPress={page.older} label={m(COPY.older)} /> : null}
      {page.latest ? <Button tone="text" onPress={page.latest} label={m(COPY.latest)} /> : null}
    </View>
  );
}
