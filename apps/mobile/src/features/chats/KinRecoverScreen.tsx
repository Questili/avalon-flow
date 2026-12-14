import { StackActions, useNavigation } from "@react-navigation/native";
import {
  KIN_RECOVERY_COPY,
  kinRecoverySignInLink,
  redeemKinRecoveryCode,
} from "@t3tools/client-runtime/kin/kinRecovery";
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
import { KinScrollView } from "./components/KinScrollView";
import { KinWorkFieldBox } from "./components/KinWorkPieces";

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
