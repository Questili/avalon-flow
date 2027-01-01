import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_RECOVERY_COPY,
  avalonRecoveryCodeLine,
} from "@t3tools/client-runtime/avalon/avalonRecovery";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonRecoveryCodeMade } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, Share, View } from "react-native";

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
import { avalonShareConfirmsSave } from "./avalonLeaveGuards";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { avalonClient } from "./state/avalonClient";
import { type AvalonShownOnceQuestion, useAvalonShownOnce } from "./state/useAvalonShownOnce";

const LEAVE_WHILE_MAKING = {
  leave: msg("Leave anyway"),
  makingTitle: msg("Creating your recovery code"),
  makingDetail: msg("You won't see the new code if you leave now."),
} as const;

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  /** True while Your devices is creating a device link, so the two actions never race. */
  readonly linkingDevice?: boolean;
  /** Reports whether a new recovery code request is in flight. */
  readonly onBusyChange?: (busy: boolean) => void;
  /** Reports what to ask before the code on screen goes, or null when nothing would be lost. */
  readonly onAskChange?: (ask: AvalonShownOnceQuestion | null) => void;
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
  const [making, setMaking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<AvalonRecoveryCodeMade | null>(null);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const unsaved = made !== null && !saved;
  const linkingDevice = props.linkingDevice === true;
  const input = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const options = { reportFailure: false, reportDefect: true } as const;

  const once = useAvalonShownOnce({
    what: "recoveryCode",
    unsaved,
    over: made === null,
    receipt:
      made?.unseenUntil === undefined
        ? null
        : {
            environmentId: props.environmentId,
            input: { orgId: props.orgId, what: { _tag: "recoveryCode", madeAt: made.madeAt } },
          },
  });

  const reportAsk = useEffectEvent((ask: typeof once.ask) => props.onAskChange?.(ask));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the screen's Back and Link a device asking until the code is saved and the host knows it arrived
  useEffect(() => {
    reportAsk(once.ask);
    return () => reportAsk(null);
  }, [once.ask]);
  useAvalonPreventRemove(once.asks || making, ({ data }) => {
    const leaveNow = () => {
      props.onAskChange?.(null);
      props.onBusyChange?.(false);
      navigation.dispatch(data.action);
    };
    if (making && !once.asks) {
      Dialog.confirm({
        title: m(LEAVE_WHILE_MAKING.makingTitle),
        message: m(LEAVE_WHILE_MAKING.makingDetail),
        confirmText: m(LEAVE_WHILE_MAKING.leave),
        destructive: true,
        onConfirm: leaveNow,
      });
      return;
    }
    once.close(leaveNow);
  });

  const clearMade = () => {
    setMade(null);
    setCopied(false);
    setSaved(false);
    refresh();
  };

  const make = async () => {
    if (busy || linkingDevice) return;
    setBusy(true);
    setMaking(true);
    props.onBusyChange?.(true);
    setProblem(null);
    const answer = await runAtomCommand(
      appAtomRegistry,
      avalonClient.recoveryCodeMake,
      { ...input, input: { ...input.input, untilSeen: true } },
      options,
    );
    setBusy(false);
    setMaking(false);
    props.onBusyChange?.(false);
    if (AsyncResult.isSuccess(answer)) {
      setMade(answer.value);
      setCopied(false);
      setSaved(false);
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
        {once.notice === null ? null : <ErrorBanner message={once.notice} />}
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
                  setSaved(true);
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
                  if (
                    avalonShareConfirmsSave({
                      platformOs: Platform.OS,
                      action: outcome?.action,
                      dismissedAction: Share.dismissedAction,
                    })
                  ) {
                    setSaved(true);
                  }
                })
                .catch(() => undefined)
            }
          />
          <Button
            tone="primary"
            size="compact"
            label={m(AVALON_RECOVERY_COPY.done)}
            onPress={() => once.close(clearMade)}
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
            disabled={busy || linkingDevice}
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
              disabled={busy || linkingDevice}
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
