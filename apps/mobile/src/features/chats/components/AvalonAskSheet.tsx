import { useAtomValue } from "@effect/atom-react";
import type { AvalonAskId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { rereadAvalonAsk } from "@t3tools/client-runtime/avalon/avalonAskRead";
import { avalonChoiceCardView } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  useWindowDimensions,
  View,
  type EventSubscription,
} from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { Sheet } from "../../../components/ui/Sheet";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonClient } from "../state/avalonClient";
import { AVALON_ASK_PHONE_COPY } from "../widgets/AvalonAskBlocks";
import { AvalonWidgetView } from "../widgets/AvalonWidgetView";
import { AvalonAskFiles } from "./AvalonAskFiles";
import { AvalonFeedReveal } from "./avalonFeedReveal";
import { avalonLiftAboveKeyboard } from "./avalonKeyboardLift";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { useAvalonSheetTyping } from "./AvalonSheetTyping";
import { useAvalonTextGrows } from "./avalonTextGrows";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";

/**
 * An ask's whole card in a sheet, under the files of its message, read by id from the host when the
 * sheet opens and never kept with the chat. A tap on it reads it again, since no chat's stream
 * carries it here.
 */
export function AvalonAskSheet(props: {
  readonly askId: AvalonAskId;
  /** How the asking chat's line says the ask ended; a change reads the card again. */
  readonly ended?: string | null;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: AvalonPersonId | null;
  /** A chat and whether it is someone's own; the card's answer shows to its chat if it is this one. */
  readonly chatId: string;
  readonly direct: boolean | undefined;
  readonly onOpenLink: (url: string) => void;
  /** Jumps straight to the ask's message in its chat when opened from Home. */
  readonly onOpenChat?: () => void;
  readonly onClose: () => void;
  /** After a tap on the card, such as reading Home again. */
  readonly onTapped?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const bottomInset = useUnadjustedBottomInset();
  const read = avalonClient.askCard({
    environmentId: props.environmentId,
    input:
      props.ended == null ? { askId: props.askId } : { askId: props.askId, ended: props.ended },
  });
  const result = useAtomValue(read);
  const card = Option.getOrNull(AsyncResult.value(result));
  const reread = () => appAtomRegistry.refresh(read);
  const files = card?.kind === "card" ? (card.ask.files ?? []) : [];
  // Set larger, a long ask's answers and Dismiss scroll far below its question, so the question
  // stays pinned over them here (only here: a chat shows the card at its own length).
  const grows = useAvalonTextGrows();
  const question =
    grows && card?.kind === "card"
      ? (avalonChoiceCardView(card.ask.widget)?.question ?? null)
      : null;
  // A sticky row pins to the scroll view's top edge, which under the translucent sheet header is
  // behind it. Measured once at rest, the header's overlap moves the scroll view below it instead.
  const frame = useRef<ComponentRef<typeof View>>(null);
  const [barOverlap, setBarOverlap] = useState<number | null>(null);
  const measureOverlap = (pin: ComponentRef<typeof View>, offset: number) => {
    if (barOverlap !== null) return;
    frame.current?.measureInWindow((_x, frameTop) =>
      pin.measureInWindow((_px, pinTop) => {
        const overlap = Math.round(pinTop - frameTop - offset);
        if (overlap > 0) setBarOverlap(overlap);
      }),
    );
  };
  const typing = useAvalonSheetTyping();
  const scroll = useRef<ComponentRef<typeof ScreenScrollView>>(null);
  const waiting = useRef<EventSubscription | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a sheet closed before the keyboard rises lets go of its native keyboard listener
  useEffect(() => () => waiting.current?.remove(), []);
  // The card's fields ask for this in a chat's feed too; here the sheet's own scroll view moves,
  // not the feed behind it. Android's sheet rises over the keyboard and shows the field itself.
  const reveal = (field: ComponentRef<typeof View>) => {
    if (Platform.OS === "android") return;
    waiting.current?.remove();
    waiting.current = null;
    const lift = () => avalonLiftAboveKeyboard(scroll.current, field, 0, true);
    if (Keyboard.isVisible()) return lift();
    waiting.current = Keyboard.addListener("keyboardDidShow", () => {
      waiting.current?.remove();
      waiting.current = null;
      lift();
    });
  };
  return (
    <Sheet title={AVALON_ASK_PHONE_COPY.sheetTitle} onClose={props.onClose}>
      <View
        ref={frame}
        collapsable={false}
        className="flex-1"
        style={barOverlap === null ? undefined : { paddingTop: barOverlap }}
      >
        <ScreenScrollView
          ref={scroll}
          contentInsetAdjustmentBehavior={barOverlap === null ? "automatic" : "never"}
          {...typing}
          contentContainerClassName="px-4 pt-2"
          contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
          {...(question === null ? {} : { stickyHeaderIndices: [0] })}
        >
          {question === null ? null : (
            <AvalonPinnedQuestion question={question} onPlaced={measureOverlap} />
          )}
          {files.length === 0 ? null : (
            <AvalonAskFiles attachments={files} environmentId={props.environmentId} />
          )}
          {card?.kind === "card" ? (
            <AvalonFeedReveal value={reveal}>
              <AvalonWidgetView
                widget={card.ask.widget}
                environmentId={props.environmentId}
                viewerPersonId={props.viewerPersonId}
                direct={card.ask.chatId === props.chatId ? props.direct : undefined}
                onOpenLink={props.onOpenLink}
                onTapped={() => {
                  props.onTapped?.();
                  return rereadAvalonAsk(appAtomRegistry, read);
                }}
              />
            </AvalonFeedReveal>
          ) : card?.kind === "line" ? (
            <Text textRole="footnote" className="px-1 py-4 text-foreground-muted">
              {m(AVALON_SCREEN_COPY.askNotYours)}
            </Text>
          ) : AsyncResult.isFailure(result) ? (
            // A card, not a centred page: in a half-height sheet Try again stays in the first view.
            <AvalonLoadFailed
              title={m(AVALON_SCREEN_COPY.askCardFailed)}
              cause={result}
              onRetry={reread}
              variant="sheet"
            />
          ) : (
            <View className="items-center py-8">
              <AppActivityIndicator />
            </View>
          )}
          {props.onOpenChat === undefined ? null : (
            <View className="mt-3 items-start">
              <Button
                tone="outline"
                size="compact"
                icon="bubble.left"
                label={gt`View in chat`}
                onPress={props.onOpenChat}
              />
            </View>
          )}
        </ScreenScrollView>
      </View>
    </Sheet>
  );
}

/**
 * The ask's question kept over its answers as they scroll: two lines, and a tap shows it whole
 * (up to a third of the screen, scrolling inside), so a clause that tells two asks apart is never
 * out of reach while an answer is.
 */
function AvalonPinnedQuestion(props: {
  readonly question: string;
  readonly onPlaced: (pin: ComponentRef<typeof View>, offset: number) => void;
}) {
  const gt = useGT();
  const [whole, setWhole] = useState(false);
  const { height } = useWindowDimensions();
  const pin = useRef<ComponentRef<typeof View>>(null);
  return (
    <Pressable
      ref={pin}
      onLayout={(event) => {
        if (pin.current !== null) props.onPlaced(pin.current, event.nativeEvent.layout.y);
      }}
      accessibilityRole="button"
      accessibilityLabel={props.question}
      accessibilityHint={whole ? gt`Shows two lines of the question` : gt`Shows the whole question`}
      accessibilityState={{ expanded: whole }}
      onPress={() => setWhole(!whole)}
      className="-mx-4 min-h-11 flex-row items-start gap-2 border-b border-border-subtle bg-sheet-solid px-5 py-2"
    >
      {whole ? (
        <ScrollView
          nestedScrollEnabled
          className="min-w-0 flex-1"
          style={{ maxHeight: height / 3 }}
        >
          <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
            {props.question}
          </Text>
        </ScrollView>
      ) : (
        <Text
          textRole="footnote"
          numberOfLines={2}
          className="min-w-0 flex-1 font-t3-medium text-foreground-secondary"
        >
          {props.question}
        </Text>
      )}
      <SymbolView
        name={whole ? "chevron.up" : "chevron.down"}
        size={14}
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}
