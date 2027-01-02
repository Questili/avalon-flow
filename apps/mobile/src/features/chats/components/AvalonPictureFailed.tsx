import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonConnectionHelp } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import type { AvalonPictureProblem } from "../state/useAvalonPicture";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

/** Where a picture would be: its name, why it isn't there, and the ways on. */
export function AvalonPictureFailed(props: {
  readonly name: string;
  readonly problem: AvalonPictureProblem;
  readonly retrying: boolean;
  readonly onRetry: () => void;
  readonly onOpen?: (() => void) | undefined;
  readonly className?: string;
}) {
  const grows = useAvalonTextGrows();
  const gt = useGT();
  const m = useMessages();
  const help = useAvalonConnectionHelp();
  return (
    <View
      className={cn(
        "w-full items-center justify-center gap-1 bg-subtle-strong px-3 py-4",
        props.className,
      )}
    >
      <SymbolView name="photo" size={20} tintColorClassName="accent-icon-muted" />
      <Text
        textRole="footnote"
        numberOfLines={avalonLines(2, grows)}
        ellipsizeMode="middle"
        className="text-center text-foreground"
      >
        {props.name}
      </Text>
      <Text
        textRole="caption"
        accessibilityLiveRegion="polite"
        className="text-center text-foreground-muted"
      >
        {props.problem === "offline" ? m(help) : gt`This picture couldn't be loaded.`}
      </Text>
      <View className="flex-row flex-wrap items-center justify-center gap-2 pt-1">
        <Button
          size="compact"
          tone="outline"
          label={m(AVALON_RETRY)}
          accessibilityLabel={`${m(AVALON_RETRY)}: ${props.name}`}
          loading={props.retrying}
          onPress={props.onRetry}
        />
        {props.onOpen === undefined ? null : (
          <Button
            size="compact"
            tone="text"
            label={gt({ context: "verb, opens an address" })`Open`}
            accessibilityLabel={gt`Open ${{ name: props.name }}`}
            onPress={props.onOpen}
          />
        )}
      </View>
    </View>
  );
}
