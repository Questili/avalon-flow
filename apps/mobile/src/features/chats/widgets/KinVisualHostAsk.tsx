import { KIN_VISUAL_HOSTS } from "@t3tools/client-runtime/kin/kinConnections";
import { KIN_RETRY, kinFailure, type KinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinVisualHostUnicode } from "@t3tools/shared/kinVisual";
import { T, useGT, Var } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { MOBILE_MONO_FONT_FAMILIES } from "../../../lib/fontFamilies";
import { KinInlineConfirm } from "../components/KinInlineConfirm";
import { kinAllowTap } from "./kinRefusal";

/**
 * A visual's request to load from another host. Allow and Try again both open the warning first,
 * so nothing is allowed until the reader has read what it means; a refusal hides the tap.
 */
export function KinVisualHostAsk(props: {
  readonly host: string;
  /** Allows the host for every visual; the failure, if any, is the command's cause. */
  readonly allow: (host: string) => Promise<{ readonly ok: true } | { readonly cause: unknown }>;
  readonly onAllowed: () => void;
  readonly onDecline: () => void;
}) {
  const gt = useGT();
  const { host } = props;
  const [asking, setAsking] = useState(false);
  const [allowing, setAllowing] = useState(false);
  const [problem, setProblem] = useState<KinFailure | null>(null);
  const unicode = kinVisualHostUnicode(host);
  const shownAs = unicode === null ? "" : gt`(shown as “${{ unicode }}”)`;
  const tap = kinAllowTap(problem);

  const allowHost = async () => {
    setAsking(false);
    setAllowing(true);
    setProblem(null);
    const result = await props.allow(host);
    setAllowing(false);
    if ("cause" in result) {
      setProblem(kinFailure(result.cause, KIN_VISUAL_HOSTS.allowFailed));
      return;
    }
    props.onAllowed();
  };

  if (asking)
    return (
      <KinInlineConfirm
        title={gt`Allow this host for every visual?`}
        message={`${host}${shownAs === "" ? "" : `\n${shownAs}`}\n\n${gt`The visual asked for this itself; nobody checked the host. Once allowed, every visual in this workspace can load from it and send it anything a visual shows. Allow only a host you trust. You can remove it later under Team.`}`}
        confirmText={gt`Allow for every visual`}
        onConfirm={() => void allowHost()}
        onCancel={() => setAsking(false)}
      />
    );
  return (
    <View className="gap-1">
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
      {problem === null ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
          {problem.text}
        </Text>
      )}
      <View className="flex-row flex-wrap items-center gap-x-4">
        {tap === null ? null : (
          <Pressable
            accessibilityRole="button"
            disabled={allowing}
            onPress={() => setAsking(true)}
            className="min-h-11 justify-center active:opacity-70"
          >
            <Text textRole="footnote" className="font-t3-medium text-primary-text">
              {allowing ? gt`Allowing…` : tap === "allow" ? gt`Allow` : KIN_RETRY}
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
