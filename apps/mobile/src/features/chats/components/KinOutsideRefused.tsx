import {
  KIN_OUTSIDE_MEDIA_COPY,
  type KinOutsideMediaProblem,
} from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { KinAddressText, kinOutsideAddress } from "./KinOutsideCard";

/** Outside media our server didn't send: its words, the reason, and its address to open. */
export function KinOutsideRefused(props: {
  readonly address: string;
  readonly label: string;
  readonly problem: KinOutsideMediaProblem;
}) {
  const m = useMessages();
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.label}
      accessibilityHint={gt`Opens the address in your browser`}
      onPress={() => void tryOpenWebLink(kinOutsideAddress(props.address))}
      className="gap-0.5 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
    >
      <Text textRole="footnote" className="text-primary-text">
        {props.label}
      </Text>
      <KinAddressText address={kinOutsideAddress(props.address)} />
      <Text textRole="caption" className="text-foreground-muted">
        {m(KIN_OUTSIDE_MEDIA_COPY.problem[props.problem])}
      </Text>
    </Pressable>
  );
}
