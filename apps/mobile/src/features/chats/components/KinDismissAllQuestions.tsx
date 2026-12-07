import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_DISMISS_ALL, kinDismissAllDone } from "@t3tools/client-runtime/kin/kinWorkHome";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient } from "../state/kinClient";
import { KinInlineConfirm } from "./KinInlineConfirm";

/**
 * Dismiss all the questions waiting on the viewer, offered from two: asked first in the page with
 * the count and what agents will see, then what went and what stayed (a card that would send money
 * or mail stays for its own answer). One question has its own Dismiss on its card.
 */
export function KinDismissAllQuestions(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly count: number;
  /** Reads the list again once the questions are gone. */
  readonly onDone: () => void;
}) {
  const m = useMessages();
  const dismiss = useAtomCommand(kinClient.asksDismissAll, { reportFailure: false });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await dismiss({
      environmentId: props.environmentId,
      input: { orgId: props.orgId },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result)) {
      setAsking(false);
      setDone(kinDismissAllDone(result.value, m));
      props.onDone();
      return;
    }
    setProblem(
      kinFailureText(
        AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
        m(KIN_DISMISS_ALL.failed),
      ),
    );
  };

  if (asking)
    return (
      <View className="gap-2">
        <KinInlineConfirm
          title={m(KIN_DISMISS_ALL.confirm(props.count))}
          message={m(KIN_DISMISS_ALL.detail)}
          confirmText={m(KIN_DISMISS_ALL.dismiss)}
          onConfirm={() => void confirm()}
          onCancel={() => {
            if (!busy) setAsking(false);
          }}
        />
        {problem === null ? null : (
          <Text
            accessibilityRole="alert"
            textRole="footnote"
            className="px-1 text-danger-foreground"
          >
            {problem}
          </Text>
        )}
      </View>
    );
  return (
    <View className="gap-1">
      {done === null ? null : (
        <Text
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className="px-1 text-foreground-muted"
        >
          {done}
        </Text>
      )}
      {props.count < 2 ? null : (
        <View className="self-start">
          <Button
            tone="secondary"
            size="compact"
            label={m(KIN_DISMISS_ALL.action)}
            onPress={() => {
              setDone(null);
              setProblem(null);
              setAsking(true);
            }}
          />
        </View>
      )}
    </View>
  );
}
