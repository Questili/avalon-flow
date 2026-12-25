import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_OUTSIDE_MEDIA_COPY,
  type AvalonOutsideMediaProblem,
} from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { AvalonAddressText, avalonOutsideAddress } from "./AvalonOutsideCard";

/**
 * Outside media our server didn't send: its words, the reason, and its address to open. One that
 * may load on another try offers that here, apart from the way out to the browser.
 */
export function AvalonOutsideRefused(props: {
  readonly address: string;
  readonly label: string;
  readonly problem: AvalonOutsideMediaProblem;
  readonly retry?: { readonly busy: boolean; readonly onPress: () => void } | undefined;
}) {
  const m = useMessages();
  const gt = useGT();
  const { retry } = props;
  const browse = () => void tryOpenWebLink(avalonOutsideAddress(props.address));
  const said = (
    <>
      <Text
        textRole="footnote"
        className={retry === undefined ? "text-primary-text" : "text-foreground"}
      >
        {props.label}
      </Text>
      <AvalonAddressText address={avalonOutsideAddress(props.address)} />
      <Text textRole="caption" accessibilityLiveRegion="polite" className="text-foreground-muted">
        {m(AVALON_OUTSIDE_MEDIA_COPY.problem[props.problem])}
      </Text>
    </>
  );
  if (retry === undefined)
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={props.label}
        accessibilityHint={gt`Opens the address in your browser`}
        onPress={browse}
        className="gap-0.5 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
      >
        {said}
      </Pressable>
    );
  return (
    <View className="gap-0.5 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5">
      {said}
      <View className="flex-row flex-wrap items-center gap-2 pt-1.5">
        <Button
          size="compact"
          tone="outline"
          label={m(AVALON_RETRY)}
          accessibilityLabel={`${m(AVALON_RETRY)}: ${props.label}`}
          loading={retry.busy}
          onPress={retry.onPress}
        />
        <Button
          size="compact"
          tone="text"
          label={gt`Open in browser`}
          accessibilityHint={gt`Opens the address in your browser`}
          onPress={browse}
        />
      </View>
    </View>
  );
}
