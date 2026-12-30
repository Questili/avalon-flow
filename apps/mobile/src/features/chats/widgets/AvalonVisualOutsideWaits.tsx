import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonHostAskArmed } from "@t3tools/client-runtime/avalon/react/avalonSettled";
import { AVALON_OUTSIDE_MEDIA_COPY } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { type ComponentRef, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";

const rowTop = (row: ComponentRef<typeof Pressable>) =>
  new Promise<number | null>((resolve) => row.measureInWindow((_x, top) => resolve(top)));

/**
 * A page built after an outside read loads nothing from outside until this viewer taps, as an
 * outside picture in such a turn's message does, and in the same look: the tap is a token for
 * this viewer's session alone, which the server checks on every serve.
 */
export function AvalonVisualOutsideWaits(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly attachmentId: string;
  /** The viewer's own tap, for their page address; `null` when the page never waited. */
  readonly onLoaded: (tap: string | null) => void;
  /** Tapped, and the page is loading again out of sight: the tap is spent. */
  readonly opening: boolean;
}) {
  const m = useMessages();
  const load = useAtomCommand(avalonClient.visualOutsideLoad, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // As every host ask: the tap counts only once the row has sat still where it is.
  const rowRef = useRef<ComponentRef<typeof Pressable>>(null);
  const armed = useAvalonHostAskArmed(`page:${props.attachmentId}`, 0, rowRef, rowTop);
  const run = async () => {
    if (busy || !armed) return;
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
    const failed = m(AVALON_OUTSIDE_MEDIA_COPY.page.failed);
    setProblem(
      AsyncResult.isSuccess(result)
        ? failed
        : avalonFailure(squashAtomCommandFailure(result), failed, undefined, m).text,
    );
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={m(AVALON_OUTSIDE_MEDIA_COPY.page.load)}
      ref={rowRef}
      accessibilityState={{ disabled: busy || props.opening || !armed }}
      disabled={busy || props.opening || !armed}
      onPress={() => void run()}
      className={`flex-row items-center gap-3 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5${armed ? "" : " opacity-50"}`}
    >
      <SymbolView name="globe" size={16} tintColorClassName="accent-icon-subtle" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="caption" className="text-foreground-muted">
          {m(AVALON_OUTSIDE_MEDIA_COPY.page.waits)}
        </Text>
        {problem === null ? null : (
          <Text accessibilityRole="alert" textRole="caption" className="text-danger-foreground">
            {problem}
          </Text>
        )}
        <Text textRole="footnote" className="font-semibold text-primary-text">
          {m(AVALON_OUTSIDE_MEDIA_COPY.page.load)}
        </Text>
      </View>
    </Pressable>
  );
}
