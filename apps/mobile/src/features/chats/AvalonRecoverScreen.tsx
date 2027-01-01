import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { connectionRoutes } from "@t3tools/client-runtime/connection";
import {
  continueAvalonRecovery,
  AVALON_RECOVERY_COPY,
  makeAvalonRecoveryAttempt,
  readAvalonRecoverySaved,
  redeemAvalonRecoveryCode,
  type AvalonRecoveryAnswer,
} from "@t3tools/client-runtime/avalon/avalonRecovery";
import * as Option from "effect/Option";
import * as Crypto from "expo-crypto";
import { fetch as expoFetch } from "expo/fetch";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { TextInput, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import { pairEnvironment } from "../../state/use-remote-environment-registry";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { avalonRecoverAfterPair, avalonRecoverControls } from "./avalonLeaveGuards";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonWorkFieldBox } from "./components/AvalonWorkPieces";
import { readAvalonIsHome } from "./state/avalonHome";
import { findAvalonRecoveredEnvironmentId, requestAvalonHomeTab } from "./state/avalonHomeTab";

const recoveryAttempt = makeAvalonRecoveryAttempt(Crypto.getRandomBytes);

/** Signs this phone in with a recovery code; `continueAvalonRecovery` decides where it goes next. */
export function AvalonRecoverScreen({
  route,
}: StaticScreenProps<{ readonly code?: string; readonly address?: string } | undefined>) {
  const m = useMessages();
  const gt = useGT();
  const navigation = useNavigation();
  const addressField = useRef<ComponentRef<typeof TextInput>>(null);
  const codeField = useRef<ComponentRef<typeof TextInput>>(null);
  const [address, setAddress] = useState(route.params?.address ?? "");
  const [code, setCode] = useState(route.params?.code ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<Extract<AvalonRecoveryAnswer, { ok: true }> | null>(null);
  const ready = address.trim() !== "" && code.trim() !== "" && !busy;
  const left = useRef(false);
  const leave = () => {
    left.current = true;
  };
  const controls = avalonRecoverControls({ redeemed: link !== null, busy });
  // Guard while redeeming and once redeemed: the code is spent on the server and its credential lives only here.
  useAvalonPreventRemove(controls.guardLeave, ({ data }) => {
    if (left.current) return navigation.dispatch(data.action);
    Dialog.alert(
      gt`Leave without signing in?`,
      controls.leaveWarning === "spent"
        ? gt`Your recovery code has already been used. If you leave now, you'll lose this sign-in and need another way back in.`
        : gt`Your recovery code is being checked. Leaving now may use it without signing this phone in.`,
      [
        { text: gt`Stay`, style: "cancel" },
        {
          text: gt`Leave anyway`,
          style: "destructive",
          onPress: () => navigation.dispatch(data.action),
        },
      ],
      { cancelable: true },
    );
  });

  /** What was saved holds both: pasted whole into either field, it fills the two of them. */
  const enter = (text: string, set: (text: string) => void) => {
    const saved = readAvalonRecoverySaved(text);
    if (saved === null) set(text);
    else {
      setCode(saved.code);
      if (saved.address !== null) setAddress(saved.address);
    }
    setProblem(null);
  };
  const redeem = () => {
    const typed = address.trim();
    const base = typed.includes("://") ? typed : `https://${typed}`;
    // Never React Native's fetch: it would follow a redirect with the code.
    return redeemAvalonRecoveryCode(
      base,
      code,
      (url, init) => expoFetch(String(url), init as Parameters<typeof expoFetch>[1]),
      recoveryAttempt(),
    );
  };
  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setProblem(null);
    const answer = await redeem();
    setBusy(false);
    if (!answer.ok) return setProblem(m(answer.problem));
    setLink(answer);
  };
  const next = async () => {
    if (link === null || busy) return;
    setBusy(true);
    setProblem(null);
    const beforeIds = new Set(
      appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries.keys(),
    );
    const outcome = await continueAvalonRecovery(link, {
      pair: pairEnvironment,
      again: redeem,
      join: (url) => {
        leave();
        navigation.dispatch(StackActions.replace("AvalonJoin", { link: url }));
      },
    });
    setBusy(false);
    if (link.result.signIn === "invite") return;
    // A null error means the pairing already said why in its own dialog.
    if (!outcome.ok)
      return setProblem(outcome.problem === undefined ? outcome.error : m(outcome.problem));
    leave();
    const { entries } = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    const recoveredEnvironmentId = findAvalonRecoveredEnvironmentId({
      beforeIds,
      origin: link.origin,
      entries: [...entries].map(([environmentId, entry]) => ({
        environmentId,
        httpBaseUrls: connectionRoutes(entry).flatMap((route) => {
          const profile = Option.getOrNull(route.profile);
          return profile !== null && "httpBaseUrl" in profile ? [profile.httpBaseUrl] : [];
        }),
      })),
    });
    const afterPair = avalonRecoverAfterPair({
      isHome: readAvalonIsHome(),
      canGoBack: navigation.canGoBack(),
    });
    if (afterPair === "popToTop") {
      if (recoveredEnvironmentId !== null) {
        requestAvalonHomeTab(appAtomRegistry, "chats", recoveredEnvironmentId);
      }
      navigation.dispatch(StackActions.popToTop());
    } else if (afterPair === "replaceHome") {
      if (readAvalonIsHome() && recoveredEnvironmentId !== null) {
        requestAvalonHomeTab(appAtomRegistry, "chats", recoveredEnvironmentId);
      }
      navigation.dispatch(StackActions.replace("Home"));
    } else {
      leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
    }
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(AVALON_RECOVERY_COPY.entry)}
        guardBack={controls.guardLeave}
        onBack={() => navigation.goBack()}
        confirm={
          controls.showAppBarConfirm
            ? {
                label: m(AVALON_RECOVERY_COPY.signIn),
                onPress: () => void submit(),
                loading: busy,
                disabled: !ready,
              }
            : undefined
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
          {link !== null ? (
            <Text textRole="body" className="px-2 text-foreground-muted">
              {m(AVALON_RECOVERY_COPY.pairOpen)}
            </Text>
          ) : null}
          {problem === null ? null : <ErrorBanner message={problem} />}
          {controls.showBodyContinue ? (
            <Button
              fullWidth
              tone="primary"
              label={m(AVALON_RECOVERY_COPY.continue)}
              loading={busy}
              disabled={busy}
              onPress={() => void next()}
            />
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
                  onChangeText={(value) => enter(value, setAddress)}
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
                  onChangeText={(value) => enter(value, setCode)}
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
