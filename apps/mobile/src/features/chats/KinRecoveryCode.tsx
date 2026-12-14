import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  KIN_RECOVERY_COPY,
  kinRecoveryCodeLine,
  kinRecoverySignInLink,
  redeemKinRecoveryCode,
} from "@t3tools/client-runtime/kin/kinRecovery";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinOrgId, KinRecoveryCodeMade } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { fetch as expoFetch } from "expo/fetch";
import { useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { Share, TextInput, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useNowMinuteMs } from "../../lib/clock";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinScrollView } from "./components/KinScrollView";
import { KinWorkFieldBox } from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";

interface Target {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}

/** An owner-level person's own recovery code in Your devices; nothing for anyone else. */
export function KinRecoveryCodeSection(props: Target) {
  const may = useAtomValue(kinClient.recoveryCodeMake.permissionAtom(props.environmentId));
  return may ? <KinRecoveryCodeRows {...props} /> : null;
}

function KinRecoveryCodeRows(props: Target) {
  const m = useMessages();
  const atom = kinClient.recoveryCode({
    environmentId: props.environmentId,
    input: { orgId: props.orgId },
  });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const held = Option.getOrNull(AsyncResult.value(result));
  const now = new Date(useNowMinuteMs());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<KinRecoveryCodeMade | null>(null);
  const input = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const options = { reportFailure: false, reportDefect: true } as const;

  const make = async () => {
    setBusy(true);
    setProblem(null);
    const answer = await runAtomCommand(
      appAtomRegistry,
      kinClient.recoveryCodeMake,
      input,
      options,
    );
    setBusy(false);
    if (AsyncResult.isSuccess(answer)) setMade(answer.value);
    else
      setProblem(
        kinFailureText(
          squashAtomCommandFailure(answer),
          m(KIN_RECOVERY_COPY.makeFailed),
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
      kinClient.recoveryCodeRemove,
      input,
      options,
    );
    setBusy(false);
    if (!AsyncResult.isSuccess(answer))
      setProblem(
        kinFailureText(
          squashAtomCommandFailure(answer),
          m(KIN_RECOVERY_COPY.removeFailed),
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
          title={m(KIN_RECOVERY_COPY.shownTitle)}
          footer={m(KIN_RECOVERY_COPY.shownDetail)}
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
            label={m(KIN_RECOVERY_COPY.copy)}
            onPress={() => void tryCopyTextWithHaptic(made.code)}
          />
          <Button
            tone="outline"
            size="compact"
            label={m(KIN_RECOVERY_COPY.save)}
            onPress={() => void Share.share({ message: made.code })}
          />
          <Button
            tone="primary"
            size="compact"
            label={m(KIN_RECOVERY_COPY.done)}
            onPress={() => setMade(null)}
          />
        </View>
      </View>
    );

  const code = held?.code ?? null;
  const failed =
    held === null && AsyncResult.isFailure(result)
      ? kinFailureText(
          squashAtomCommandFailure(result),
          m(KIN_RECOVERY_COPY.makeFailed),
          undefined,
          m,
        )
      : null;
  return (
    <View className="gap-3">
      {(problem ?? failed) === null ? null : <ErrorBanner message={problem ?? failed ?? ""} />}
      {held === null ? null : (
        <ListSection
          title={m(KIN_RECOVERY_COPY.title)}
          footer={code === null ? m(KIN_RECOVERY_COPY.none) : kinRecoveryCodeLine(code, now, m)}
        >
          <ListActionRow
            icon="plus"
            label={m(code === null ? KIN_RECOVERY_COPY.make : KIN_RECOVERY_COPY.remake)}
            loading={busy}
            onPress={() =>
              code !== null && code.usedAt === null
                ? Dialog.confirm({
                    title: m(KIN_RECOVERY_COPY.remake),
                    message: m(KIN_RECOVERY_COPY.replaces),
                    confirmText: m(KIN_RECOVERY_COPY.remake),
                    onConfirm: () => void make(),
                  })
                : void make()
            }
          />
          {code === null ? null : (
            <ListActionRow
              icon="trash"
              tone="danger"
              label={m(KIN_RECOVERY_COPY.remove)}
              onPress={() =>
                Dialog.confirm({
                  title: m(KIN_RECOVERY_COPY.removeTitle),
                  message: m(KIN_RECOVERY_COPY.removeDetail),
                  confirmText: m(KIN_RECOVERY_COPY.remove),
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

/**
 * Signs this phone in with a recovery code: a teammate's code goes on to the join screen, the
 * owner's to the pairing form, each with the one-time credential the host handed back.
 */
export function KinRecoverScreen() {
  const m = useMessages();
  const navigation = useNavigation();
  const addressField = useRef<ComponentRef<typeof TextInput>>(null);
  const codeField = useRef<ComponentRef<typeof TextInput>>(null);
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<{ readonly url: string; readonly pair: boolean } | null>(null);
  const ready = address.trim() !== "" && code.trim() !== "" && !busy;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    const typed = address.trim();
    const base = typed.includes("://") ? typed : `https://${typed}`;
    // Never React Native's fetch: it would follow a redirect with the code.
    const answer = await redeemKinRecoveryCode(base, code, (url, init) =>
      expoFetch(String(url), init as Parameters<typeof expoFetch>[1]),
    );
    setBusy(false);
    if (!answer.ok) return setProblem(m(answer.problem));
    setLink({
      url: kinRecoverySignInLink(answer.origin, answer.result),
      pair: answer.result.signIn === "pair",
    });
  };
  const next = () => {
    if (link === null) return;
    navigation.dispatch(
      link.pair
        ? StackActions.replace("SettingsEnvironmentNew", { pairingUrl: link.url })
        : StackActions.replace("KinJoin", { link: link.url }),
    );
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(KIN_RECOVERY_COPY.entry)}
        onClose={() => navigation.goBack()}
        confirm={
          link === null
            ? {
                label: m(KIN_RECOVERY_COPY.signIn),
                onPress: () => void submit(),
                loading: busy,
                disabled: !ready,
              }
            : { label: m(KIN_RECOVERY_COPY.continue), onPress: next }
        }
      />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <Text textRole="body" className="px-2 text-foreground-muted">
            {m(link === null ? KIN_RECOVERY_COPY.entryDetail : KIN_RECOVERY_COPY.spent)}
          </Text>
          {problem === null ? null : <ErrorBanner message={problem} />}
          {link !== null ? (
            <View className="flex-row px-2">
              <Button tone="primary" label={m(KIN_RECOVERY_COPY.continue)} onPress={next} />
            </View>
          ) : (
            <ListSection>
              <KinWorkFieldBox label={m(KIN_RECOVERY_COPY.address)} input={addressField}>
                <TextInput
                  ref={addressField}
                  accessibilityLabel={m(KIN_RECOVERY_COPY.address)}
                  value={address}
                  editable={!busy}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="next"
                  onChangeText={(value) => {
                    setAddress(value);
                    setProblem(null);
                  }}
                  onSubmitEditing={() => codeField.current?.focus()}
                  className="min-h-8 font-sans text-base text-foreground"
                />
              </KinWorkFieldBox>
              <KinWorkFieldBox label={m(KIN_RECOVERY_COPY.field)} input={codeField}>
                <TextInput
                  ref={codeField}
                  accessibilityLabel={m(KIN_RECOVERY_COPY.field)}
                  value={code}
                  editable={!busy}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  returnKeyType="go"
                  onChangeText={(value) => {
                    setCode(value);
                    setProblem(null);
                  }}
                  onSubmitEditing={() => void submit()}
                  className="min-h-8 font-mono text-base text-foreground"
                />
              </KinWorkFieldBox>
            </ListSection>
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
