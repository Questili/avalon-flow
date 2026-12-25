import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_RECOVERY_COPY,
  avalonRecoveryCodeLine,
} from "@t3tools/client-runtime/avalon/avalonRecovery";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonOrgId, AvalonRecoveryCodeMade } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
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
import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { avalonClient } from "./state/avalonClient";

export const AVALON_RECOVERY_UNSAVED_COPY = {
  title: msg("Have you saved this code?"),
  detail: msg("You won't be able to see it again once you leave."),
  leave: msg("Leave anyway"),
} as const;

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  /** Reports whether an unsaved one-time recovery code is currently shown. */
  readonly onUnsavedChange?: (unsaved: boolean) => void;
}

/** An owner-level person's own recovery code in Your devices; nothing for anyone else. */
export function AvalonRecoveryCodeSection(props: Target) {
  const may = useAtomValue(avalonClient.recoveryCodeMake.permissionAtom(props.environmentId));
  return may ? <AvalonRecoveryCodeRows {...props} /> : null;
}

function AvalonRecoveryCodeRows(props: Target) {
  const m = useMessages();
  const gt = useGT();
  const navigation = useNavigation();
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
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const unsaved = made !== null && !saved;
  const input = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const options = { reportFailure: false, reportDefect: true } as const;

  const confirmLeaveUnsaved = (onConfirm: () => void) => {
    Dialog.confirm({
      title: m(AVALON_RECOVERY_UNSAVED_COPY.title),
      message: m(AVALON_RECOVERY_UNSAVED_COPY.detail),
      confirmText: m(AVALON_RECOVERY_UNSAVED_COPY.leave),
      destructive: true,
      onConfirm,
    });
  };

  useAvalonPreventRemove(unsaved, ({ data }) => {
    confirmLeaveUnsaved(() => {
      props.onUnsavedChange?.(false);
      navigation.dispatch(data.action);
    });
  });

  const markSaved = () => {
    setSaved(true);
    props.onUnsavedChange?.(false);
  };

  const clearMade = () => {
    setMade(null);
    setCopied(false);
    setSaved(false);
    props.onUnsavedChange?.(false);
  };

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
    if (AsyncResult.isSuccess(answer)) {
      setMade(answer.value);
      setCopied(false);
      setSaved(false);
      props.onUnsavedChange?.(true);
    } else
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
            icon={copied ? "checkmark" : "doc.on.doc"}
            label={m(copied ? AVALON_RECOVERY_COPY.copied : AVALON_RECOVERY_COPY.copy)}
            onPress={() =>
              void tryCopyTextWithHaptic(made.code, { target: "recovery code" }).then((ok) => {
                if (ok) {
                  setCopied(true);
                  markSaved();
                }
              })
            }
          />
          <Button
            tone="outline"
            size="compact"
            label={m(AVALON_RECOVERY_COPY.share)}
            onPress={() =>
              void Share.share({ message: made.code })
                .then((outcome) => {
                  if (outcome?.action !== Share.dismissedAction) markSaved();
                })
                .catch(() => undefined)
            }
          />
          <Button
            tone="primary"
            size="compact"
            label={m(AVALON_RECOVERY_COPY.done)}
            onPress={() => (unsaved ? confirmLeaveUnsaved(clearMade) : clearMade())}
          />
        </View>
      </View>
    );

  const code = held?.code ?? null;
  const loadFailed = held === null && AsyncResult.isFailure(result);
  return (
    <View className="gap-3">
      {problem === null ? null : <ErrorBanner message={problem} />}
      {loadFailed ? (
        <ListSection title={m(AVALON_RECOVERY_COPY.title)}>
          <AvalonLoadFailedRow
            title={gt`Couldn't load recovery code`}
            cause={result}
            onRetry={refresh}
          />
        </ListSection>
      ) : held === null ? null : (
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
