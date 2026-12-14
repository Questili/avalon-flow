import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  KIN_JOIN_NEW_LINK,
  kinJoinReadProblem,
  kinJoinNeedsNewLink,
  kinJoinTarget,
  type KinJoinStanding,
  type KinJoinTarget,
} from "@t3tools/client-runtime/kin/kinJoin";
import { inspectKinJoinLink } from "@t3tools/shared/kinJoinLink";
import type { EnvironmentId } from "@t3tools/contracts";
import { kinJoinStandingCopy, kinJoinSwitchCopy } from "@t3tools/client-runtime/kin/kinDevice";
import { useCameraPermissions } from "expo-camera";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Linking, TextInput, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { PairingScanCard } from "../connection/ConnectionsNewRouteScreen";
import { KIN_JOIN_TEAM } from "./kinOnlyCopy";
import { KIN_RECOVERY_COPY } from "@t3tools/client-runtime/kin/kinRecovery";
import { kinHaptics } from "./kinHaptics";
import { appAtomRegistry } from "../../state/atom-registry";
import { kinHomeTabAtom } from "./state/kinHomeTab";
import { readKinIsHome } from "./state/kinHome";
import { joinKin, readKinJoinStanding } from "./state/kinJoin";
import { kinLeavingAtom } from "./state/kinLeaving";
import { KinWorkFieldBox } from "./components/KinWorkPieces";
import { readKinSignedInAs } from "./state/useKinReconnect";
import { useKinHostChooser } from "./state/useKinHost";

export type KinJoinParams = { readonly link?: string };

/** Where a teammate turns the link they were sent into their chats: pasted, scanned or opened. */
export function KinJoinScreen({ route }: StaticScreenProps<KinJoinParams | undefined>) {
  const value = route.params?.link;
  const link = typeof value === "string" ? value.trim() : "";
  // A sign-out still removing a computer keeps it saved meanwhile, so a link opened then would
  // read as already in: the form waits, and starts over once it is gone.
  const signingOut = useAtomValue(kinLeavingAtom).length > 0;
  // A second link opened over the form replaces what it held.
  return <KinJoinForm key={`${link}:${signingOut}`} openedLink={link} signingOut={signingOut} />;
}

type Standing = Exclude<KinJoinStanding, { readonly _tag: "new" }>;

function KinJoinForm(props: { readonly openedLink: string; readonly signingOut: boolean }) {
  const linkField = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const linkLabel = gt`Paste invitation link`;
  const [text, setText] = useState(props.openedLink);
  const [joining, setJoining] = useState(false);
  const { signingOut } = props;
  const [problem, setProblem] = useState<string | null>(() => {
    if (props.openedLink === "") return null;
    const read = inspectKinJoinLink(props.openedLink);
    return read._tag === "Link" ? null : kinJoinReadProblem(read._tag);
  });
  // An opened link is checked at once, so a second tap on it says "already in" without a press.
  const [standing, setStanding] = useState<Standing | null>(() => {
    if (signingOut) return null;
    const opened = kinJoinTarget(props.openedLink);
    const found = opened === null ? null : readKinJoinStanding(opened);
    return found === null || found._tag === "new" ? null : found;
  });
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const focused = useIsFocused();
  const [scanning, setScanning] = useState(false);
  const target = kinJoinTarget(text);

  const chooseHost = useKinHostChooser();
  const openChats = (environmentId: EnvironmentId) => {
    chooseHost(environmentId);
    if (!readKinIsHome()) {
      navigation.dispatch(StackActions.replace("KinChats"));
      // A first join already restarted Home as the Kin list, and this sheet went with it.
    } else {
      appAtomRegistry.set(kinHomeTabAtom, { tab: "chats" });
      if (rootNavigationRef.canGoBack()) rootNavigationRef.dispatch(StackActions.popToTop());
    }
  };

  const redeem = async (joinTarget: KinJoinTarget) => {
    setStanding(null);
    setProblem(null);
    setJoining(true);
    const result = await joinKin(joinTarget);
    setJoining(false);
    if (result.ok) kinHaptics.success();
    else kinHaptics.error();
    if (result.ok) openChats(result.environmentId);
    else setProblem(result.problem);
  };

  const standingCopy = kinJoinStandingCopy("phone");

  // Spending a link for someone else signs out whoever is in, so it asks by name first.
  const askSwitch = (joinTarget: KinJoinTarget, environmentId: Standing["environmentId"]) => {
    const copy = kinJoinSwitchCopy(readKinSignedInAs(environmentId), "phone");
    Dialog.alert(m(copy.title), m(copy.detail), [
      { text: m(standingCopy.cancel), style: "cancel" },
      { text: m(copy.action), style: "destructive", onPress: () => void redeem(joinTarget) },
    ]);
  };

  const join = (value: string) => {
    if (joining || signingOut) return;
    const read = inspectKinJoinLink(value);
    if (read._tag !== "Link") return setProblem(kinJoinReadProblem(read._tag));
    const joinTarget = { link: read.url, address: new URL(read.url).host };
    const found = readKinJoinStanding(joinTarget);
    if (found._tag === "new") void redeem(joinTarget);
    else setStanding(found);
  };

  // An opened link joins at once: the person already chose it by tapping it.
  const autoJoined = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an opened join link is spent once, on arrival, instead of waiting for a second tap on Join
  useEffect(() => {
    if (autoJoined.current || standing !== null || signingOut) return;
    const opened = kinJoinTarget(props.openedLink);
    if (opened === null || readKinJoinStanding(opened)._tag !== "new") return;
    autoJoined.current = true;
    queueMicrotask(() => void redeem(opened));
  });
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
    );
  };

  const onScan = ({ data }: { readonly data: string }) => {
    if (!scanning) return;
    // One read per scan; a code that isn't a join link leaves the camera off and says so.
    setScanning(false);
    setText(data);
    join(data);
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(KIN_JOIN_TEAM)}
        onClose={() => navigation.goBack()}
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
        <KinScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {standing !== null ? (
            <EmptyState
              variant="plain"
              title={
                standing._tag === "member"
                  ? m(standingCopy.alreadyInTitle)
                  : m(standingCopy.fullAccessTitle)
              }
              detail={
                standing._tag === "member"
                  ? m(kinJoinSwitchCopy(readKinSignedInAs(standing.environmentId), "phone").already)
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
              {kinJoinNeedsNewLink(problem) && !joining ? (
                <View className="flex-row px-2">
                  <Button
                    tone="outline"
                    size="compact"
                    label={KIN_JOIN_NEW_LINK}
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
                  <KinWorkFieldBox label={linkLabel} input={linkField}>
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
                  </KinWorkFieldBox>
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
              <View className="items-center">
                <Button
                  tone="text"
                  label={m(KIN_RECOVERY_COPY.entry)}
                  onPress={() => navigation.dispatch(StackActions.replace("KinRecover"))}
                />
              </View>
            </>
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
