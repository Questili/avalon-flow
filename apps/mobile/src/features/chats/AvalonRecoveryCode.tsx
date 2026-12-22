import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AVALON_RECOVERY_COPY,
  avalonRecoveryCodeLine,
} from "@t3tools/client-runtime/avalon/avalonRecovery";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonOrgId, AvalonRecoveryCodeMade } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Share, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../state/atom-registry";
import { avalonClient } from "./state/avalonClient";

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

/** An owner-level person's own recovery code in Your devices; nothing for anyone else. */
export function AvalonRecoveryCodeSection(props: Target) {
  const may = useAtomValue(avalonClient.recoveryCodeMake.permissionAtom(props.environmentId));
  return may ? <AvalonRecoveryCodeRows {...props} /> : null;
}

function AvalonRecoveryCodeRows(props: Target) {
  const m = useMessages();
  const atom = avalonClient.recoveryCode({
    environmentId: props.environmentId,
    input: { orgId: props.orgId },
  });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const held = Option.getOrNull(AsyncResult.value(result));
  const now = new Date(useNowMinuteMs());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<AvalonRecoveryCodeMade | null>(null);
  const input = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const options = { reportFailure: false, reportDefect: true } as const;

  const make = async () => {
    setBusy(true);
    setProblem(null);
    const answer = await runAtomCommand(
      appAtomRegistry,
      avalonClient.recoveryCodeMake,
      input,
      options,
    );
    setBusy(false);
    if (AsyncResult.isSuccess(answer)) setMade(answer.value);
    else
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(answer),
          m(AVALON_RECOVERY_COPY.makeFailed),
          undefined,
          m,
        ),
      );
    refresh();
  };
  const remove = async () => {
    setBusy(true);
    setProblem(null);
    const answer = await runAtomCommand(
      appAtomRegistry,
      avalonClient.recoveryCodeRemove,
      input,
      options,
    );
    setBusy(false);
    if (!AsyncResult.isSuccess(answer))
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(answer),
          m(AVALON_RECOVERY_COPY.removeFailed),
          undefined,
          m,
        ),
      );
    refresh();
  };

  if (made !== null)
    return (
      <View className="gap-3">
        <ListSection
          title={m(AVALON_RECOVERY_COPY.shownTitle)}
          footer={m(AVALON_RECOVERY_COPY.shownDetail)}
        >
          <Text
            selectable
            textRole="body"
            className="px-4 py-3 text-center font-mono text-foreground"
          >
            {made.code}
          </Text>
        </ListSection>
        <View className="flex-row flex-wrap gap-2 px-2">
          <Button
            tone="outline"
            size="compact"
            label={m(AVALON_RECOVERY_COPY.copy)}
            onPress={() => void tryCopyTextWithHaptic(made.code)}
          />
          <Button
            tone="outline"
            size="compact"
            label={m(AVALON_RECOVERY_COPY.share)}
            onPress={() => void Share.share({ message: made.code })}
          />
          <Button
            tone="primary"
            size="compact"
            label={m(AVALON_RECOVERY_COPY.done)}
            onPress={() => setMade(null)}
          />
        </View>
      </View>
    );

  const code = held?.code ?? null;
  const failed =
    held === null && AsyncResult.isFailure(result)
      ? avalonFailureText(
          squashAtomCommandFailure(result),
          m(AVALON_RECOVERY_COPY.makeFailed),
          undefined,
          m,
        )
      : null;
  return (
    <View className="gap-3">
      {(problem ?? failed) === null ? null : <ErrorBanner message={problem ?? failed ?? ""} />}
      {held === null ? null : (
        <ListSection
          title={m(AVALON_RECOVERY_COPY.title)}
          footer={
            code === null ? m(AVALON_RECOVERY_COPY.none) : avalonRecoveryCodeLine(code, now, m)
          }
        >
          <ListActionRow
            icon="plus"
            label={m(code === null ? AVALON_RECOVERY_COPY.make : AVALON_RECOVERY_COPY.remake)}
            loading={busy}
            onPress={() =>
              code !== null && code.usedAt === null
                ? Dialog.confirm({
                    title: m(AVALON_RECOVERY_COPY.remake),
                    message: m(AVALON_RECOVERY_COPY.replaces),
                    confirmText: m(AVALON_RECOVERY_COPY.remake),
                    onConfirm: () => void make(),
                  })
                : void make()
            }
          />
          {code === null ? null : (
            <ListActionRow
              icon="trash"
              tone="danger"
              label={m(AVALON_RECOVERY_COPY.remove)}
              onPress={() =>
                Dialog.confirm({
                  title: m(AVALON_RECOVERY_COPY.removeTitle),
                  message: m(AVALON_RECOVERY_COPY.removeDetail),
                  confirmText: m(AVALON_RECOVERY_COPY.remove),
                  destructive: true,
                  onConfirm: () => void remove(),
                })
              }
            />
          )}
        </ListSection>
      )}
    </View>
  );
}
