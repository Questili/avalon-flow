import { AVALON_VISUAL_HOSTS } from "@t3tools/client-runtime/avalon/avalonConnections";
import {
  AVALON_RETRY,
  avalonFailure,
  type AvalonFailure,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonHostAskArmed } from "@t3tools/client-runtime/avalon/react/avalonSettled";
import { avalonVisualHostUnicode } from "@t3tools/shared/avalonVisual";
import { T, useGT, Var, useMessages } from "gt-react-native";
import { type ComponentRef, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { MOBILE_MONO_FONT_FAMILIES } from "../../../lib/fontFamilies";
import { avalonAllowTap } from "./avalonRefusal";

const rowTop = (row: ComponentRef<typeof View>) =>
  new Promise<number | null>((resolve) => row.measureInWindow((_x, top) => resolve(top)));

/**
 * A sealed visual's request to load from another host. The warning sits above the one tap that allows it,
 * so it is read before anything is allowed; a refusal hides the tap. The visual can raise this and
 * size its frame above it, so the tap counts only once the row has sat still where it is.
 */
export function AvalonVisualHostAsk(props: {
  readonly host: string;
  /** The frame's height above this row; a change moves the row, so the tap waits again. */
  readonly frameHeight: number;
  /** Allows the host for every visual; the failure, if any, is the command's cause. */
  readonly allow: (host: string) => Promise<{ readonly ok: true } | { readonly cause: unknown }>;
  readonly onAllowed: () => void;
  readonly onDecline: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const { host } = props;
  const [allowing, setAllowing] = useState(false);
  const [problem, setProblem] = useState<AvalonFailure | null>(null);
  const unicode = avalonVisualHostUnicode(host);
  const shownAs = unicode === null ? "" : gt`(shown as “${{ unicode }}”)`;
  const tap = avalonAllowTap(problem);
  const rowRef = useRef<ComponentRef<typeof View>>(null);
  const settled = useAvalonHostAskArmed(host, props.frameHeight, rowRef, rowTop);

  const allowHost = async () => {
    if (!settled || allowing) return;
    setAllowing(true);
    setProblem(null);
    const result = await props.allow(host);
    setAllowing(false);
    if ("cause" in result) {
      setProblem(avalonFailure(result.cause, m(AVALON_VISUAL_HOSTS.allowFailed), undefined, m));
      return;
    }
    props.onAllowed();
  };

  return (
    <View ref={rowRef} className="gap-1">
      <Text textRole="caption" className="text-foreground-muted">
        {/* The host keeps a code face, so a look-alike address stands out. */}
        <T>
          This visual asks to load from{" "}
          <Var>
            <Text
              textRole="caption"
              className="text-foreground"
              style={{ fontFamily: MOBILE_MONO_FONT_FAMILIES.system }}
            >
              {host}
            </Text>
          </Var>
          .
        </T>
        {shownAs === "" ? "" : ` ${shownAs}`}
      </Text>
      <Text textRole="footnote" className="text-foreground-secondary">
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          {gt`Allow this host for every visual?`}
        </Text>{" "}
        {gt`The visual asked for this itself; nobody checked the host. Once allowed, every visual in this workspace can load from it and send it anything a visual shows. Allow only a host you trust. You can remove it later under Team.`}
      </Text>
      {problem === null ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
          {problem.text}
        </Text>
      )}
      <View className="flex-row flex-wrap items-center gap-x-4">
        {tap === null ? null : (
          <Pressable
            accessibilityRole="button"
            disabled={allowing || !settled}
            onPress={() => void allowHost()}
            className={`min-h-11 justify-center active:opacity-70${settled ? "" : " opacity-50"}`}
          >
            <Text textRole="footnote" className="font-t3-medium text-primary-text">
              {allowing
                ? gt`Allowing…`
                : tap === "allow"
                  ? gt`Allow for every visual`
                  : m(AVALON_RETRY)}
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={allowing}
          onPress={props.onDecline}
          className="min-h-11 justify-center active:opacity-70"
        >
          <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
            {gt`Not now`}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
