import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_OUTSIDE_MEDIA_COPY } from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient } from "../state/kinClient";

/**
 * A page built after an outside read loads nothing from outside until someone who sees it taps,
 * as an outside picture in such a turn's message does, and in the same look. The server keeps the
 * tap and decides.
 */
export function KinVisualOutsideWaits(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly attachmentId: string;
  /** The viewer's own tap, for their page address; `null` when the page never waited. */
  readonly onLoaded: (tap: string | null) => void;
  /** Tapped, and the page is loading again out of sight: the tap is spent. */
  readonly opening: boolean;
}) {
  const m = useMessages();
  const load = useAtomCommand(kinClient.visualOutsideLoad, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await load({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, attachmentId: props.attachmentId },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result) && (result.value.tap !== undefined || !result.value.waits)) {
      props.onLoaded(result.value.tap ?? null);
      return;
    }
    const failed = m(KIN_OUTSIDE_MEDIA_COPY.page.failed);
    setProblem(
      AsyncResult.isSuccess(result)
        ? failed
        : kinFailure(squashAtomCommandFailure(result), failed).text,
    );
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={m(KIN_OUTSIDE_MEDIA_COPY.page.load)}
      accessibilityState={{ disabled: busy || props.opening }}
      disabled={busy || props.opening}
      onPress={() => void run()}
      className="flex-row items-center gap-3 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
    >
      <SymbolView name="globe" size={16} tintColorClassName="accent-icon-subtle" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="caption" className="text-foreground-muted">
          {m(KIN_OUTSIDE_MEDIA_COPY.page.waits)}
        </Text>
        {problem === null ? null : (
          <Text accessibilityRole="alert" textRole="caption" className="text-danger-foreground">
            {problem}
          </Text>
        )}
        <Text textRole="footnote" className="font-semibold text-accent">
          {m(KIN_OUTSIDE_MEDIA_COPY.page.load)}
        </Text>
      </View>
    </Pressable>
  );
}
