import {
  AVALON_OUTSIDE_MEDIA_COPY,
  type AvalonOutsideMediaProblem,
} from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { AvalonAddressText, avalonOutsideAddress } from "./AvalonOutsideCard";

/** Outside media our server didn't send: its words, the reason, and its address to open. */
export function AvalonOutsideRefused(props: {
  readonly address: string;
  readonly label: string;
  readonly problem: AvalonOutsideMediaProblem;
}) {
  const m = useMessages();
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.label}
      accessibilityHint={gt`Opens the address in your browser`}
      onPress={() => void tryOpenWebLink(avalonOutsideAddress(props.address))}
      className="gap-0.5 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
    >
      <Text textRole="footnote" className="text-primary-text">
        {props.label}
      </Text>
      <AvalonAddressText address={avalonOutsideAddress(props.address)} />
      <Text textRole="caption" className="text-foreground-muted">
        {m(AVALON_OUTSIDE_MEDIA_COPY.problem[props.problem])}
      </Text>
    </Pressable>
  );
}
