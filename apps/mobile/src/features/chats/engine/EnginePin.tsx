import { KIN_PINS_COPY } from "@t3tools/client-runtime/kin/kinPins";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { kinDirectory } from "@t3tools/client-runtime/kin/kinScreenState";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { KinAvatar } from "../components/KinAvatar";
import { KinLoadFailedRow } from "../components/KinLoadFailed";
import { kinLines, useKinTextGrows } from "../components/kinTextGrows";
import { useKinHostAt } from "../state/useKinHost";
import { useKinRecordPins } from "../state/useKinPins";
import type { KinWorkTarget } from "../state/useKinWork";

/** The reader's chats, and one press to pin this record at the top of any of them, or take it off. */
export function EnginePinSheet(props: {
  readonly target: KinWorkTarget;
  readonly record: string;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const grows = useKinTextGrows();
  const host = useKinHostAt(props.target.environmentId);
  const online = kinHostLink(host) === "connected";
  const pins = useKinRecordPins(props.target, props.record, kinDirectory(host));
  return (
    <Sheet title={m(KIN_PINS_COPY.pinToChat)} onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8 }}>
        <Text textRole="footnote" className="pb-3 text-foreground-muted">
          {props.title} · {m(KIN_PINS_COPY.pinDetail)}
        </Text>
        {pins.problem === null ? null : (
          <View className="pb-3">
            <ErrorBanner message={pins.problem} />
          </View>
        )}
        {pins.failed !== null ? (
          <KinLoadFailedRow
            title={m(KIN_PINS_COPY.loadFailed)}
            cause={pins.failed}
            onRetry={pins.retry}
          />
        ) : pins.chats === null ? (
          <View className="flex-row items-center gap-2 py-4">
            <AppActivityIndicator size="small" />
            <Text textRole="footnote" className="text-foreground-muted">
              {m(KIN_PINS_COPY.loadingChats)}
            </Text>
          </View>
        ) : pins.chats.length === 0 ? (
          <Text textRole="body" className="py-2 text-foreground-muted">
            {m(KIN_PINS_COPY.noChats)}
          </Text>
        ) : (
          pins.chats.map((chat) => (
            <View
              key={chat.chatId}
              className="min-h-14 flex-row items-center gap-3 border-b border-border-subtle py-2"
            >
              <KinAvatar avatar={chat.avatar} size="small" />
              <Text
                textRole="body"
                numberOfLines={kinLines(1, grows)}
                className="min-w-0 flex-1 text-foreground"
              >
                {chat.title}
              </Text>
              <Button
                size="compact"
                tone={chat.pinId === null ? "secondary" : "text"}
                label={m(chat.pinId === null ? KIN_PINS_COPY.pin : KIN_PINS_COPY.unpin)}
                accessibilityLabel={m(
                  chat.pinId === null
                    ? KIN_PINS_COPY.pinIn(chat.title)
                    : KIN_PINS_COPY.unpinFrom(chat.title),
                )}
                loading={pins.busy === chat.chatId}
                disabled={!online || !pins.may(chat.pinId) || pins.busy !== null}
                onPress={() => void pins.press(chat)}
              />
            </View>
          ))
        )}
      </SheetScrollView>
    </Sheet>
  );
}
