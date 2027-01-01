import { AVALON_PINS_COPY } from "@t3tools/client-runtime/avalon/avalonPins";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { AvalonAvatar } from "../components/AvalonAvatar";
import { AvalonLoadFailedRow } from "../components/AvalonLoadFailed";
import { cn } from "../../../lib/cn";
import {
  avalonLines,
  useAvalonTextGrows,
  useAvalonTextStacks,
} from "../components/avalonTextGrows";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonRecordPins } from "../state/useAvalonPins";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

/** The reader's chats, and one press to pin this record at the top of any of them, or take it off. */
export function EnginePinSheet(props: {
  readonly target: AvalonWorkTarget;
  readonly record: string;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const host = useAvalonHostAt(props.target.environmentId);
  const online = avalonHostLink(host) === "connected";
  const pins = useAvalonRecordPins(props.target, props.record, avalonDirectory(host));
  return (
    <Sheet title={m(AVALON_PINS_COPY.pinToChat)} onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8 }}>
        <Text textRole="footnote" className="pb-3 text-foreground-muted">
          {props.title} · {m(AVALON_PINS_COPY.pinDetail)}
        </Text>
        {pins.problem === null ? null : (
          <View className="pb-3">
            <ErrorBanner message={pins.problem} />
          </View>
        )}
        {pins.failed !== null ? (
          <AvalonLoadFailedRow
            title={m(AVALON_PINS_COPY.loadFailed)}
            cause={pins.failed}
            onRetry={pins.retry}
          />
        ) : pins.chats === null ? (
          <View className="flex-row items-center gap-2 py-4">
            <AppActivityIndicator size="small" />
            <Text textRole="footnote" className="min-w-0 shrink text-foreground-muted">
              {m(AVALON_PINS_COPY.loadingChats)}
            </Text>
          </View>
        ) : pins.chats.length === 0 ? (
          <Text textRole="body" className="py-2 text-foreground-muted">
            {m(AVALON_PINS_COPY.noChats)}
          </Text>
        ) : (
          pins.chats.map((chat) => (
            <View
              key={chat.chatId}
              className={cn(
                "min-h-14 border-b border-border-subtle py-2",
                stacks ? "gap-2" : "flex-row items-center gap-3",
              )}
            >
              <View className={cn("flex-row items-center gap-3", !stacks && "min-w-0 flex-1")}>
                <AvalonAvatar avatar={chat.avatar} size="small" />
                <Text
                  textRole="body"
                  numberOfLines={avalonLines(1, grows)}
                  className="min-w-0 flex-1 text-foreground"
                >
                  {chat.title}
                </Text>
              </View>
              <Button
                size="compact"
                tone={chat.pinId === null ? "secondary" : "text"}
                label={m(chat.pinId === null ? AVALON_PINS_COPY.pin : AVALON_PINS_COPY.unpin)}
                accessibilityLabel={m(
                  chat.pinId === null
                    ? AVALON_PINS_COPY.pinIn(chat.title)
                    : AVALON_PINS_COPY.unpinFrom(chat.title),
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
