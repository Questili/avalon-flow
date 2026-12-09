import { kinFoldStart, type KinFold } from "@t3tools/client-runtime/kin/kinFold";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";

/**
 * Long text shown by its start, the whole of it a Show more away, as a pull request's description
 * folds: a long message, a card's detail. Short text shows whole with no button.
 */
export function KinFoldText(props: {
  readonly text: string;
  /** Null shows it whole, as a card still waiting for its answer does. */
  readonly fold: KinFold | null;
  readonly children: (shown: string) => ReactNode;
}) {
  const gt = useGT();
  const [whole, setWhole] = useState(false);
  const start = props.fold === null ? null : kinFoldStart(props.text, props.fold);
  if (start === null) return props.children(props.text);
  return (
    <>
      {props.children(whole ? props.text : `${start}…`)}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: whole }}
        onPress={() => setWhole((current) => !current)}
        className="min-h-11 justify-center self-start active:opacity-70"
      >
        <Text className="text-xs font-t3-medium text-foreground">
          {whole ? gt`Show less` : gt`Show more`}
        </Text>
      </Pressable>
    </>
  );
}
