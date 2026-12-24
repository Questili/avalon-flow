import { AVALON_IMPORT_FILE } from "@t3tools/client-runtime/avalon/engine/importFile";
import type { AvalonReplyButton } from "@t3tools/client-runtime/avalon/avalonReplyButtons";
import type { AvalonMessageLinkTarget, AvalonReactionEmoji } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  Text as SystemText,
  useWindowDimensions,
  View,
} from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { IconButton } from "../../../components/ui/IconButton";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import {
  SelectableMarkdownText,
  type NativeMarkdownTextStyle,
} from "../../../native/SelectableMarkdownText";
import {
  avalonBodyMarkdown,
  avalonImageSource,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  AVALON_PICKER_REACTIONS,
  AVALON_QUICK_REACTIONS,
} from "@t3tools/client-runtime/avalon/avalonReactions";
import { avalonHaptics } from "../avalonHaptics";
import { AvalonPlainSheet } from "./AvalonPlainSheet";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";

const PER_ROW = 6;
// Android's plain sheet pads its content above this sheet's own top row (`pt-4` there).
const SHEET_TOP_PADDING = Platform.OS === "android" ? 16 : 0;

/** A reaction's name as a screen reader says it, in the reader's language. */
function reactionName(gt: ReturnType<typeof useGT>, emoji: AvalonReactionEmoji): string {
  switch (emoji) {
    case "👍":
      return gt`thumbs up`;
    case "✅":
      return gt`check mark`;
    case "👎":
      return gt`thumbs down`;
    case "❌":
      return gt`cross mark`;
    case "❤️":
      return gt`heart`;
    case "👀":
      return gt`eyes`;
    case "😂":
      return gt`laughing`;
    case "🎉":
      return gt`party`;
    case "😮":
      return gt`surprised`;
    case "🔥":
      return gt`fire`;
    case "🙏":
      return gt`thank you`;
    case "😢":
      return gt`sad`;
    case "💯":
      return gt`hundred`;
  }
}

/** The message on one line, so the sheet shows what it acts on. */
export const avalonMessageExcerpt = (body: string) => body.replace(/\s+/g, " ").trim();
const ALL_ROWS = [
  AVALON_PICKER_REACTIONS.slice(0, PER_ROW),
  AVALON_PICKER_REACTIONS.slice(PER_ROW),
];

/**
 * A message's long-press sheet: one row of quick reactions with More, then Reply, Copy and Select
 * text in one group, then what the reply names to open. Mark as unread is left out: read state
 * only moves forward.
 */
export function AvalonMessageSheet(props: {
  readonly body: string;
  readonly markdownStyle: NativeMarkdownTextStyle;
  /** The viewer's own reactions on this message, shown selected. */
  readonly mine: ReadonlySet<AvalonReactionEmoji>;
  /** Null where the viewer can't react here, such as a guest or a privileged card. */
  readonly onReact: ((emoji: AvalonReactionEmoji) => void) | null;
  /** What the reply names, each a row that opens it (`avalonReplyButtons`). */
  readonly opens: ReadonlyArray<AvalonReplyButton>;
  readonly onOpen: (to: AvalonMessageLinkTarget) => void;
  /** Its files whose rows can go to a Space. */
  readonly imports?: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly onPress: () => void;
  }>;
  /** Quotes this message in the composer; absent where the chat takes no replies. */
  readonly onReply?: (() => void) | null;
  readonly onClose: () => void;
}) {
  const bottomInset = useUnadjustedBottomInset();
  const gt = useGT();
  const [selecting, setSelecting] = useState(false);
  const [allReactions, setAllReactions] = useState(false);
  const rows = allReactions ? ALL_ROWS : [AVALON_QUICK_REACTIONS];
  // An explicit height, so the sheet measures the text rather than its own current size.
  const [textHeight, setTextHeight] = useState(0);
  const { height } = useWindowDimensions();
  const m = useMessages();
  const { imports = [], onReact, onClose } = props;
  const hasBody = props.body.trim().length > 0;
  // The list scrolls under its own top row, so at the largest sizes the chat still shows above:
  // the whole sheet, top row included, stays within this share of the screen.
  const [actionsHeight, setActionsHeight] = useState(0);
  const [topHeight, setTopHeight] = useState(0);
  const bodyHeight = Math.max(0, height * 0.7 - topHeight - SHEET_TOP_PADDING);
  const excerpt = avalonMessageExcerpt(props.body);
  return (
    <AvalonPlainSheet title={gt`Message actions`} onClose={onClose}>
      <View
        className="flex-row items-center gap-2 pt-4 pr-2 pl-5"
        onLayout={(event) => setTopHeight(Math.ceil(event.nativeEvent.layout.height))}
      >
        <Text
          textRole="footnote"
          numberOfLines={2}
          className="min-w-0 flex-1 text-foreground-muted"
          accessibilityLabel={hasBody ? gt`Message: ${{ excerpt }}` : undefined}
        >
          {hasBody ? excerpt : ""}
        </Text>
        <IconButton icon="xmark" accessibilityLabel={gt`Close`} onPress={onClose} />
      </View>
      {selecting ? (
        <ScrollView
          style={{ height: Math.min(textHeight, bodyHeight), flexGrow: 0 }}
          onContentSizeChange={(_, contentHeight) => setTextHeight(Math.ceil(contentHeight))}
          contentContainerClassName="px-5 pt-3 pb-10"
          accessibilityLabel={gt`Message text`}
        >
          <SelectableMarkdownText
            markdown={avalonBodyMarkdown(props.body)}
            textStyle={props.markdownStyle}
            preserveSoftBreaks
            resolveImageSource={avalonImageSource}
          />
        </ScrollView>
      ) : (
        <ScrollView
          style={{ height: Math.min(actionsHeight, bodyHeight), flexGrow: 0 }}
          onContentSizeChange={(_, contentHeight) => setActionsHeight(Math.ceil(contentHeight))}
          contentContainerClassName="gap-4 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
        >
          {onReact === null ? null : (
            <View className="gap-3" accessibilityRole="toolbar" accessibilityLabel={gt`Reactions`}>
              {rows.map((row) => (
                <View key={row[0]} className="flex-row justify-between">
                  {Array.from({ length: PER_ROW }, (_, column) => {
                    const emoji = row[column];
                    if (emoji === undefined && !allReactions)
                      return (
                        <Pressable
                          key="more"
                          accessibilityRole="button"
                          accessibilityLabel={gt`More reactions`}
                          onPress={() => setAllReactions(true)}
                          className="size-13 items-center justify-center rounded-full bg-subtle-strong active:opacity-70"
                        >
                          <SymbolView
                            name="ellipsis"
                            size={20}
                            tintColorClassName="accent-icon-muted"
                          />
                        </Pressable>
                      );
                    if (emoji === undefined) return <View key={column} className="size-13" />;
                    const selected = props.mine.has(emoji);
                    return (
                      <Pressable
                        key={emoji}
                        accessibilityRole="button"
                        accessibilityLabel={
                          selected
                            ? gt({ context: "verb, takes your emoji reaction off" })`Remove ${{
                                name: reactionName(gt, emoji),
                              }}`
                            : gt({ context: "verb, adds an emoji reaction" })`React ${{
                                name: reactionName(gt, emoji),
                              }}`
                        }
                        accessibilityState={{ selected }}
                        onPress={() => {
                          avalonHaptics.selection();
                          onReact(emoji);
                          onClose();
                        }}
                        className={cn(
                          "size-13 items-center justify-center rounded-full active:opacity-70",
                          selected ? "border-2 border-primary bg-primary/15" : "bg-subtle-strong",
                        )}
                      >
                        <SystemText style={{ fontSize: 26 }} allowFontScaling={false}>
                          {emoji}
                        </SystemText>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          )}
          {hasBody || props.onReply != null ? (
            <ListSection>
              {props.onReply == null ? null : (
                <ListActionRow
                  icon="arrow.uturn.backward"
                  label={gt({ context: "verb, replies to this message" })`Reply`}
                  onPress={() => {
                    onClose();
                    props.onReply?.();
                  }}
                />
              )}
              {hasBody ? (
                <>
                  <View className={cn(props.onReply != null && "border-t border-border-subtle")}>
                    <ListActionRow
                      icon="doc.on.doc"
                      label={gt({ context: "verb, copies the message text" })`Copy`}
                      onPress={() => {
                        copyTextWithHaptic(props.body, { target: "avalon-message" });
                        onClose();
                      }}
                    />
                  </View>
                  <View className="border-t border-border-subtle">
                    <ListActionRow
                      icon="text.alignleft"
                      label={gt`Select text`}
                      onPress={() => setSelecting(true)}
                    />
                  </View>
                </>
              ) : null}
            </ListSection>
          ) : null}
          {imports.length === 0 ? null : (
            <ListSection>
              {imports.map((one, index) => (
                <View key={one.id} className={cn(index > 0 && "border-t border-border-subtle")}>
                  <ListActionRow
                    icon="tray.and.arrow.down"
                    label={m(AVALON_IMPORT_FILE.action)}
                    description={one.name}
                    onPress={() => {
                      onClose();
                      one.onPress();
                    }}
                  />
                </View>
              ))}
            </ListSection>
          )}
          {props.opens.length === 0 ? null : (
            <ListSection>
              {props.opens.map((open, index) => (
                <View key={open.id} className={cn(index > 0 && "border-t border-border-subtle")}>
                  <ListActionRow
                    icon="arrow.up.right"
                    label={open.label}
                    {...(open.note === null ? {} : { description: open.note })}
                    onPress={() => {
                      onClose();
                      props.onOpen(open.to);
                    }}
                  />
                </View>
              ))}
            </ListSection>
          )}
        </ScrollView>
      )}
    </AvalonPlainSheet>
  );
}
