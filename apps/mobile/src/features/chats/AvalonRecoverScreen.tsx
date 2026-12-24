import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  continueAvalonRecovery,
  AVALON_RECOVERY_COPY,
  redeemAvalonRecoveryCode,
  type AvalonRecoveryAnswer,
} from "@t3tools/client-runtime/avalon/avalonRecovery";
import { fetch as expoFetch } from "expo/fetch";
import { useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { TextInput, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { pairEnvironment } from "../../state/use-remote-environment-registry";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonWorkFieldBox, useAvalonAskBeforeDiscard } from "./components/AvalonWorkPieces";

/** Signs this phone in with a recovery code; `continueAvalonRecovery` decides where it goes next. */
export function AvalonRecoverScreen({
  route,
}: StaticScreenProps<{ readonly code?: string } | undefined>) {
  const m = useMessages();
  const navigation = useNavigation();
  const addressField = useRef<ComponentRef<typeof TextInput>>(null);
  const codeField = useRef<ComponentRef<typeof TextInput>>(null);
  const [address, setAddress] = useState("");
  const [code, setCode] = useState(route.params?.code ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<Extract<AvalonRecoveryAnswer, { ok: true }> | null>(null);
  const ready = address.trim() !== "" && code.trim() !== "" && !busy;
  // Guard while redeeming and once redeemed: the code is spent on the server and its credential lives only here.
  const leave = useAvalonAskBeforeDiscard(link !== null || busy);

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    const typed = address.trim();
    const base = typed.includes("://") ? typed : `https://${typed}`;
    // Never React Native's fetch: it would follow a redirect with the code.
    const answer = await redeemAvalonRecoveryCode(base, code, (url, init) =>
      expoFetch(String(url), init as Parameters<typeof expoFetch>[1]),
    );
    setBusy(false);
    if (!answer.ok) return setProblem(m(answer.problem));
    setLink(answer);
  };
  const next = async () => {
    if (link === null || busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await continueAvalonRecovery(link, {
      pair: pairEnvironment,
      join: (url) => {
        leave();
        navigation.dispatch(StackActions.replace("AvalonJoin", { link: url }));
      },
    });
    setBusy(false);
    if (link.result.signIn === "invite") return;
    // A null error means the pairing already said why in its own dialog.
    if (!outcome.ok) return setProblem(outcome.error);
    leave();
    // As the connection form: the new environment shows where it was added from.
    if (!navigation.canGoBack()) navigation.dispatch(StackActions.replace("Home"));
    else leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(AVALON_RECOVERY_COPY.entry)}
        onBack={() => navigation.goBack()}
        confirm={
          link === null
            ? {
                label: m(AVALON_RECOVERY_COPY.signIn),
                onPress: () => void submit(),
                loading: busy,
                disabled: !ready,
              }
            : {
                label: m(AVALON_RECOVERY_COPY.continue),
                onPress: () => void next(),
                loading: busy,
                disabled: busy,
              }
        }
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
          <Text textRole="body" className="px-2 text-foreground-muted">
            {m(link === null ? AVALON_RECOVERY_COPY.entryDetail : AVALON_RECOVERY_COPY.spent)}
          </Text>
          {link?.result.signIn === "pair" && problem !== null ? (
            <Text textRole="body" className="px-2 text-foreground-muted">
              {m(AVALON_RECOVERY_COPY.pairOpen)}
            </Text>
          ) : null}
          {problem === null ? null : <ErrorBanner message={problem} />}
          {link !== null ? (
            <View className="flex-row px-2">
              <Button
                tone="primary"
                label={m(AVALON_RECOVERY_COPY.continue)}
                loading={busy}
                disabled={busy}
                onPress={() => void next()}
              />
            </View>
          ) : (
            <ListSection>
              <AvalonWorkFieldBox label={m(AVALON_RECOVERY_COPY.address)} input={addressField}>
                <TextInput
                  ref={addressField}
                  accessibilityLabel={m(AVALON_RECOVERY_COPY.address)}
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
              </AvalonWorkFieldBox>
              <AvalonWorkFieldBox label={m(AVALON_RECOVERY_COPY.field)} input={codeField}>
                <TextInput
                  ref={codeField}
                  accessibilityLabel={m(AVALON_RECOVERY_COPY.field)}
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
              </AvalonWorkFieldBox>
            </ListSection>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
