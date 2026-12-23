import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  AVALON_JOIN_NEW_LINK,
  avalonJoinArrived,
  avalonJoinNeedsNewLink,
  avalonJoinPressed,
  avalonJoinTarget,
  type AvalonJoinStanding,
  type AvalonJoinTarget,
} from "@t3tools/client-runtime/avalon/avalonJoin";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  avalonJoinStandingCopy,
  avalonJoinSwitchCopy,
} from "@t3tools/client-runtime/avalon/avalonDevice";
import { useCameraPermissions } from "expo-camera";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { Linking, TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { PairingScanCard } from "../connection/ConnectionsNewRouteScreen";
import { AVALON_JOIN_TEAM } from "./avalonOnlyCopy";
import { AVALON_RECOVERY_COPY } from "@t3tools/client-runtime/avalon/avalonRecovery";
import { avalonHaptics } from "./avalonHaptics";
import { appAtomRegistry } from "../../state/atom-registry";
import { avalonHomeTabAtom } from "./state/avalonHomeTab";
import { readAvalonIsHome } from "./state/avalonHome";
import { joinAvalon, avalonSavedSignInAtom, readAvalonJoinStanding } from "./state/avalonJoin";
import { avalonLeavingAtom } from "./state/avalonLeaving";
import { AvalonWorkFieldBox } from "./components/AvalonWorkPieces";
import { readAvalonSignedInAs } from "./state/useAvalonReconnect";
import { useAvalonHostChooser } from "./state/useAvalonHost";

export type AvalonJoinParams = { readonly link?: string };

/** Where a teammate turns the link they were sent into their chats: pasted, scanned or opened. */
export function AvalonJoinScreen({ route }: StaticScreenProps<AvalonJoinParams | undefined>) {
  const value = route.params?.link;
  const link = typeof value === "string" ? value.trim() : "";
  // A sign-out still removing a computer keeps it saved meanwhile, so a link opened then would
  // read as already in: the form waits, and starts over once it is gone.
  const signingOut = useAtomValue(avalonLeavingAtom).length > 0;
  // A second link opened over the form replaces what it held.
  return <AvalonJoinForm key={`${link}:${signingOut}`} openedLink={link} signingOut={signingOut} />;
}

type Standing = Exclude<AvalonJoinStanding, { readonly _tag: "new" }>;

function AvalonJoinForm(props: { readonly openedLink: string; readonly signingOut: boolean }) {
  const linkField = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const linkLabel = gt`Paste invitation link`;
  const [text, setText] = useState(props.openedLink);
  const [joining, setJoining] = useState(false);
  const { signingOut } = props;
  // An opened link fills the form and shows its host; nothing is sent until Join is pressed.
  const [arrived] = useState(() => avalonJoinArrived(props.openedLink, readAvalonJoinStanding));
  const [problem, setProblem] = useState<string | null>(arrived.problem);
  const [found, setStanding] = useState<Standing | null>(signingOut ? null : arrived.standing);
  // Full access is read from what is saved, before the host has said whether it still holds.
  const signIn = useAtomValue(
    avalonSavedSignInAtom(found?._tag === "fullAccess" ? found.environmentId : null),
  );
  const standing = signIn === "refused" ? null : found;
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const focused = useIsFocused();
  const [scanning, setScanning] = useState(false);
  const target = avalonJoinTarget(text);

  const chooseHost = useAvalonHostChooser();
  const openChats = (environmentId: EnvironmentId) => {
    chooseHost(environmentId);
    if (!readAvalonIsHome()) {
      navigation.dispatch(StackActions.replace("AvalonChats"));
      // A first join already restarted Home as the Avalon list, and this sheet went with it.
    } else {
      appAtomRegistry.set(avalonHomeTabAtom, { tab: "chats" });
      if (rootNavigationRef.canGoBack()) rootNavigationRef.dispatch(StackActions.popToTop());
    }
  };

  const redeem = async (joinTarget: AvalonJoinTarget) => {
    setStanding(null);
    setProblem(null);
    setJoining(true);
    const result = await joinAvalon(joinTarget);
    setJoining(false);
    if (result.ok) avalonHaptics.success();
    else avalonHaptics.error();
    if (result.ok) openChats(result.environmentId);
    else setProblem(result.problem);
  };

  const standingCopy = avalonJoinStandingCopy("phone");

  // Spending a link for someone else signs out whoever is in, so it asks by name first.
  const askSwitch = (joinTarget: AvalonJoinTarget, environmentId: Standing["environmentId"]) => {
    const copy = avalonJoinSwitchCopy(readAvalonSignedInAs(environmentId), "phone");
    Dialog.alert(
      m(copy.title),
      m(copy.detail),
      [
        { text: m(standingCopy.cancel), style: "cancel" },
        { text: m(copy.action), style: "destructive", onPress: () => void redeem(joinTarget) },
      ],
      { cancelable: true },
    );
  };

  const join = (value: string) => {
    if (joining || signingOut) return;
    const pressed = avalonJoinPressed(value, readAvalonJoinStanding);
    if (pressed._tag === "problem") setProblem(pressed.problem);
    else if (pressed._tag === "known") setStanding(pressed.standing);
    else void redeem(pressed.target);
  };

  const startScanning = async () => {
    linkField.current?.blur();
    const permission = await requestCameraPermission();
    if (permission.granted) return setScanning(true);
    if (permission.canAskAgain) return;
    Dialog.alert(
      gt`Camera access needed`,
      gt`Allow camera access in Settings or paste your invitation link.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
      ],
      { cancelable: true },
    );
  };

  const onScan = ({ data }: { readonly data: string }) => {
    if (!scanning) return;
    // One read per scan. Like an opened link it only fills the form; Join sends it.
    setScanning(false);
    setText(data);
    const scanned = avalonJoinArrived(data, readAvalonJoinStanding);
    setProblem(scanned.problem);
    if (!signingOut) setStanding(scanned.standing);
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(AVALON_JOIN_TEAM)}
        onBack={() => navigation.goBack()}
        confirm={
          standing === null
            ? {
                label: gt`Join`,
                onPress: () => join(text),
                loading: joining || signingOut,
                disabled: joining || signingOut || text.trim() === "",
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
          {standing !== null && signIn === "asking" ? (
            <View className="items-center py-12">
              <AppActivityIndicator />
            </View>
          ) : standing !== null ? (
            <EmptyState
              variant="plain"
              title={
                standing._tag === "member"
                  ? m(standingCopy.alreadyInTitle)
                  : m(standingCopy.fullAccessTitle)
              }
              detail={
                standing._tag === "member"
                  ? m(
                      avalonJoinSwitchCopy(readAvalonSignedInAs(standing.environmentId), "phone")
                        .already,
                    )
                  : m(standingCopy.fullAccessDetail)
              }
              action={
                <View className="items-center gap-3">
                  <Button
                    tone="primary"
                    label={m(standingCopy.openChats)}
                    onPress={() => openChats(standing.environmentId)}
                  />
                  {standing._tag === "member" && target !== null ? (
                    <Button
                      tone="text"
                      label={m(standingCopy.signInInstead)}
                      onPress={() => askSwitch(target, standing.environmentId)}
                    />
                  ) : null}
                </View>
              }
            />
          ) : (
            <>
              <Text textRole="body" className="px-2 text-foreground-muted">
                {joining || signingOut
                  ? gt`Joining your team…`
                  : gt`Your invitation works only once.`}
              </Text>
              {problem === null ? null : <ErrorBanner message={m(problem)} />}
              {/* A used or expired link dead-ended; a new one goes in the same field. */}
              {avalonJoinNeedsNewLink(problem) && !joining ? (
                <View className="flex-row px-2">
                  <Button
                    tone="outline"
                    size="compact"
                    label={AVALON_JOIN_NEW_LINK}
                    onPress={() => {
                      setText("");
                      setProblem(null);
                      linkField.current?.focus();
                    }}
                  />
                </View>
              ) : null}
              <View className="gap-2">
                <ListSection>
                  <AvalonWorkFieldBox label={linkLabel} input={linkField}>
                    <TextInput
                      ref={linkField}
                      accessibilityLabel={linkLabel}
                      value={text}
                      editable={!joining}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      returnKeyType="join"
                      onChangeText={(value) => {
                        setText(value);
                        setProblem(null);
                      }}
                      onSubmitEditing={() => join(text)}
                      textAlignVertical="center"
                      className="min-h-8 font-sans text-base text-foreground"
                    />
                  </AvalonWorkFieldBox>
                </ListSection>
                {target === null ? null : (
                  <Text textRole="footnote" className="px-4 text-foreground-muted">
                    {gt`This joins Avalon Flow at ${{ address: target.address }}.`}
                  </Text>
                )}
              </View>
              <PairingScanCard
                caption={gt`Team invitation QR code`}
                cameraActive={scanning && cameraPermission?.granted === true && focused}
                onScan={onScan}
                onScanPress={() => void startScanning()}
              />
              <Button
                tone="text"
                fullWidth
                label={m(AVALON_RECOVERY_COPY.entry)}
                onPress={() => navigation.dispatch(StackActions.replace("AvalonRecover"))}
              />
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
