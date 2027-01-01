import { avalonFoldStart, type AvalonFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { MOBILE_TYPOGRAPHY } from "../../../lib/typography";
import { AvalonCardPressable, AvalonCardPresses } from "../widgets/AvalonCardPresses";

/**
 * Long text shown by its start, the whole of it a Show more away, as a pull request's description
 * folds: a long message, a card's detail. Short text shows whole with no button. With `drawn`, the
 * start is also clipped to that many drawn body lines, at the reader's text size.
 */
export function AvalonFoldText(props: {
  readonly text: string;
  /** Null shows it whole, as a card still waiting for its answer does. */
  readonly fold: AvalonFold | null;
  /** Held by a parent that reads as one element, where a screen reader can't reach the button. */
  readonly held?: { readonly whole: boolean; readonly onWhole: (whole: boolean) => void };
  readonly children: (shown: string) => ReactNode;
}) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const [own, setOwn] = useState(false);
  const whole = props.held?.whole ?? own;
  const [height, setHeight] = useState(0);
  const start = props.fold === null ? null : avalonFoldStart(props.text, props.fold);
  const drawn = props.fold?.drawn;
  const shown = whole || start === null ? props.text : `${start}…`;
  if (drawn === undefined && start === null) return props.children(props.text);
  const maxHeight =
    drawn === undefined ? undefined : drawn * MOBILE_TYPOGRAPHY.body.lineHeight * fontScale;
  const over = maxHeight !== undefined && height > maxHeight + 1;
  const folds = start !== null || over;
  return (
    <>
      {maxHeight === undefined ? (
        props.children(shown)
      ) : (
        // Yoga measures a capped box's text no taller than the cap, so it would never read as over
        // and Show more never came; a scroll box measures its child whole. It still clips.
        <View style={whole ? undefined : { maxHeight, overflow: "scroll" }}>
          <View onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
            {props.children(shown)}
          </View>
        </View>
      )}
      {!folds ? null : (
        // Folding slides what is below up to the finger, such as a card's Send.
        <AvalonCardPresses row={whole ? "whole" : "start"} className="self-start">
          <AvalonCardPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: whole }}
            onPress={() => (props.held?.onWhole ?? setOwn)(!whole)}
            className="min-h-11 justify-center active:opacity-70"
          >
            <Text className="text-xs font-t3-medium text-foreground">
              {whole ? gt`Show less` : gt`Show more`}
            </Text>
          </AvalonCardPressable>
        </AvalonCardPresses>
      )}
    </>
  );
}
