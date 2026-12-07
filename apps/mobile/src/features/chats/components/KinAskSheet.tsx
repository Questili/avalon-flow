import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, KinAskId, KinPersonId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { kinChoiceCardView } from "@t3tools/client-runtime/kin/kinChoicePresentation";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { Sheet } from "../../../components/ui/Sheet";
import { appAtomRegistry } from "../../../state/atom-registry";
import { kinClient } from "../state/kinClient";
import { KIN_ASK_PHONE_COPY } from "../widgets/KinAskBlocks";
import { KinWidgetView } from "../widgets/KinWidgetView";
import { KinLoadFailed } from "./KinLoadFailed";
import { useKinTextGrows } from "./kinTextGrows";

/**
 * An ask's whole card in a sheet, read by id from the host when the sheet opens and never kept
 * with the chat. A tap on it reads it again, since no chat's stream carries it here.
 */
export function KinAskSheet(props: {
  readonly askId: KinAskId;
  /** How the asking chat's line says the ask ended; a change reads the card again. */
  readonly ended?: string | null;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: KinPersonId | null;
  readonly onOpenLink: (url: string) => void;
  readonly onClose: () => void;
  /** After a tap on the card, such as reading Waiting on you again. */
  readonly onTapped?: () => void;
}) {
  const read = kinClient.askCard({
    environmentId: props.environmentId,
    input:
      props.ended == null ? { askId: props.askId } : { askId: props.askId, ended: props.ended },
  });
  const result = useAtomValue(read);
  const card = Option.getOrNull(AsyncResult.value(result));
  const reread = () => appAtomRegistry.refresh(read);
  // Set larger, a long ask's answers and Dismiss scroll far below its question, so the question
  // stays pinned over them here (only here: a chat shows the card at its own length).
  const grows = useKinTextGrows();
  const question =
    grows && card?.kind === "card" ? (kinChoiceCardView(card.ask.widget)?.question ?? null) : null;
  return (
    <Sheet title={KIN_ASK_PHONE_COPY.sheetTitle} onClose={props.onClose}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="px-4 pt-2 pb-10"
        {...(question === null ? {} : { stickyHeaderIndices: [0] })}
      >
        {question === null ? null : <KinPinnedQuestion question={question} />}
        {card?.kind === "card" ? (
          <KinWidgetView
            widget={card.ask.widget}
            environmentId={props.environmentId}
            viewerPersonId={props.viewerPersonId}
            onOpenLink={props.onOpenLink}
            onTapped={() => {
              reread();
              props.onTapped?.();
            }}
          />
        ) : card?.kind === "line" ? (
          <Text textRole="footnote" className="px-1 py-4 text-foreground-muted">
            {KIN_ASK_PHONE_COPY.notYours}
          </Text>
        ) : AsyncResult.isFailure(result) ? (
          // A card, not a centred page: in a half-height sheet Try again stays in the first view.
          <KinLoadFailed
            title={KIN_ASK_PHONE_COPY.loadFailed}
            cause={result}
            onRetry={reread}
            variant="sheet"
          />
        ) : (
          <View className="items-center py-8">
            <AppActivityIndicator />
          </View>
        )}
      </ScreenScrollView>
    </Sheet>
  );
}

/**
 * The ask's question kept over its answers as they scroll: two lines, and a tap shows it whole
 * (up to a third of the screen, scrolling inside), so a clause that tells two asks apart is never
 * out of reach while an answer is.
 */
function KinPinnedQuestion(props: { readonly question: string }) {
  const gt = useGT();
  const [whole, setWhole] = useState(false);
  const { height } = useWindowDimensions();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.question}
      accessibilityHint={whole ? gt`Shows two lines of the question` : gt`Shows the whole question`}
      accessibilityState={{ expanded: whole }}
      onPress={() => setWhole(!whole)}
      className="-mx-4 min-h-11 flex-row items-start gap-2 border-b border-border-subtle bg-sheet px-5 py-2"
    >
      {whole ? (
        <ScrollView className="min-w-0 flex-1" style={{ maxHeight: height / 3 }}>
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
