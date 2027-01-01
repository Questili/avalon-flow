import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  createAvalonGitHubActions,
  AVALON_GITHUB_COPY as COPY,
  avalonGitHubSheet,
} from "@t3tools/client-runtime/avalon/avalonGitHub";
import { AVALON_GITHUB_VIEW_COPY as VIEW } from "@t3tools/client-runtime/avalon/avalonGitHubView";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Linking, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../../../components/ui/AppBar";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ErrorBanner } from "../../../components/ui/ErrorBanner";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SecretTextInput } from "../../../components/ui/SecretTextInput";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { AvalonFoldRow, useAvalonAskBeforeDiscard } from "../components/AvalonWorkPieces";
import { avalonClient } from "../state/avalonClient";
import type { AvalonConnectionsTarget } from "./avalonConnectionTarget";

export function useAvalonGitHub(environmentId: EnvironmentId, orgId: AvalonOrgId) {
  const statusAtom = avalonClient.github({ environmentId, input: { orgId } });
  const result = useAtomValue(statusAtom);
  const reload = useAtomRefresh(statusAtom);
  const start = useAtomCommand(avalonClient.githubStart, { reportFailure: false });
  const cancel = useAtomCommand(avalonClient.githubCancel, { reportFailure: false });
  const disconnect = useAtomCommand(avalonClient.githubDisconnect, { reportFailure: false });
  return {
    result,
    reload,
    status: Option.getOrNull(AsyncResult.value(result)),
    actions: createAvalonGitHubActions({
      orgId,
      start: (input) => start({ environmentId, input }),
      cancel: (input) => cancel({ environmentId, input }),
      disconnect: (input) => disconnect({ environmentId, input }),
      refresh: reload,
    }),
  };
}

/** Connects GitHub with a code it opens on, which one button copies and takes to GitHub. */
export function AvalonGitHubConnectSheet(props: { readonly target: AvalonConnectionsTarget }) {
  const navigation = useNavigation();
  const m = useMessages();
  const { result, reload, status, actions } = useAvalonGitHub(
    props.target.environmentId,
    props.target.orgId,
  );
  const step = avalonGitHubSheet(status);
  const loaded = status !== null;
  const [busy, setBusy] = useState<"code" | "token" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [copyFailed, setCopyFailed] = useState(false);
  const opened = useRef(false);

  const getCode = async () => {
    if (busy !== null) return;
    setBusy("code");
    setProblem(null);
    const outcome = await actions.getCode();
    setBusy(null);
    if (!outcome.ok) setProblem(outcome.problem);
  };
  const connectWithToken = async (typed: string) => {
    if (busy !== null || typed.trim() === "") return;
    setBusy("token");
    setProblem(null);
    const outcome = await actions.connectWithToken(typed);
    setBusy(null);
    if (outcome.ok) setToken("");
    else setProblem(outcome.problem);
  };
  const onLoaded = useEffectEvent(() => {
    if (step.step === "start") void getCode();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening the sheet asks GitHub for a code, once its status is known
  useEffect(() => {
    if (!loaded || opened.current) return;
    opened.current = true;
    onLoaded();
  }, [loaded]);

  const cancelCode = () => {
    if (step.step === "code") void actions.cancel();
  };
  const typed = step.step !== "done" && token.trim() !== "";
  useAvalonAskBeforeDiscard(typed && busy !== "token", cancelCode);
  const close = () => {
    if (!typed) cancelCode();
    navigation.goBack();
  };
  const said = problem ?? (step.step === "start" && busy === null ? step.failed : null);

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={COPY.sheetTitle}
        onClose={close}
        {...(step.step === "done"
          ? { confirm: { label: COPY.done, onPress: () => navigation.goBack() } }
          : {})}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {status === null ? (
            AsyncResult.isFailure(result) ? (
              <Notice
                tone="danger"
                message={COPY.loadFailed}
                action={{ label: m(AVALON_RETRY), onPress: reload }}
              />
            ) : (
              <AppActivityIndicator />
            )
          ) : step.step === "done" ? (
            <Notice icon="checkmark.circle" message={step.detail} />
          ) : (
            <>
              <Notice message={m(VIEW.connectNotice)} />
              <View className="items-center gap-4 px-2 py-4">
                {step.step === "code" ? (
                  <>
                    <Text
                      selectable
                      accessibilityLabel={VIEW.codeLabel(step.code, m)}
                      className="font-mono text-3xl font-semibold tracking-widest text-foreground"
                    >
                      {step.code}
                    </Text>
                    <Button
                      tone="primary"
                      fullWidth
                      icon="doc.on.doc"
                      label={m(VIEW.copyAndOpen)}
                      onPress={() => {
                        const { code, url } = step;
                        void tryCopyTextWithHaptic(code, { target: "code" }).then((copied) => {
                          setCopyFailed(!copied);
                          // Leaving without the code would only send them back for it.
                          if (copied) void Linking.openURL(url);
                        });
                      }}
                    />
                    {copyFailed ? (
                      <Notice
                        tone="danger"
                        message={m(VIEW.copyFailed)}
                        action={{
                          label: m(VIEW.openOnly),
                          onPress: () => void Linking.openURL(step.url),
                        }}
                      />
                    ) : null}
                    <Text textRole="footnote" className="text-center text-foreground-muted">
                      {m(VIEW.codeSteps)}
                    </Text>
                    <View
                      accessibilityLiveRegion="polite"
                      className="flex-row items-center justify-center gap-2"
                    >
                      <AppActivityIndicator />
                      <Text textRole="footnote" className="min-w-0 shrink text-foreground-muted">
                        {COPY.waiting}
                      </Text>
                    </View>
                  </>
                ) : (
                  <Button
                    tone="primary"
                    fullWidth
                    label={busy === "code" ? COPY.gettingCode : m(VIEW.newCode)}
                    loading={busy === "code"}
                    disabled={busy !== null}
                    onPress={() => void getCode()}
                  />
                )}
              </View>
              {said === null ? null : <ErrorBanner message={said} />}
              <ListSection>
                <AvalonFoldRow title={m(VIEW.otherWays)} summary={null}>
                  {step.step === "code" && !copyFailed ? (
                    <ListActionRow
                      tone="accent"
                      label={m(VIEW.openOnly)}
                      onPress={() => void Linking.openURL(step.url)}
                    />
                  ) : null}
                  <View className="gap-2 border-t border-border-subtle px-4 py-3">
                    <Text className="text-sm text-foreground-muted">{COPY.tokenLabel}</Text>
                    <SecretTextInput
                      accessibilityLabel={COPY.tokenLabel}
                      placeholder={COPY.tokenPlaceholder}
                      value={token}
                      editable={busy === null}
                      onChangeText={setToken}
                      onSubmitEditing={(typed) => void connectWithToken(typed)}
                    />
                    <Text textRole="footnote" className="text-foreground-muted">
                      {COPY.tokenHint}
                    </Text>
                    <Button
                      tone="outline"
                      size="compact"
                      label={busy === "token" ? COPY.connecting : COPY.tokenConnect}
                      loading={busy === "token"}
                      disabled={busy !== null || token.trim() === ""}
                      onPress={() => void connectWithToken(token)}
                    />
                  </View>
                </AvalonFoldRow>
              </ListSection>
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
