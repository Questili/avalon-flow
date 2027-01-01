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
  avalonPairingPressed,
  avalonPairingTarget,
  type AvalonJoinStanding,
  type AvalonJoinTarget,
} from "@t3tools/client-runtime/avalon/avalonJoin";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  avalonJoinStandingCopy,
  avalonJoinSwitchCopy,
} from "@t3tools/client-runtime/avalon/avalonDevice";
import {
  AVALON_INVITE_LOOK_COPY,
  AVALON_PAIRING_TITLE,
  lookAtAvalonInvite,
  type AvalonInviteSeen,
} from "@t3tools/client-runtime/avalon/avalonInviteLook";
import {
  AVALON_JOIN_LINK_SPENT,
  avalonJoinUnanswered,
} from "@t3tools/client-runtime/avalon/avalonInviteOnboarding";
import { useCameraPermissions } from "expo-camera";
import { fetch as expoFetch } from "expo/fetch";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState, type ComponentRef } from "react";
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
import { pairEnvironment } from "../../state/use-remote-environment-registry";
import { PairingScanCard } from "../connection/ConnectionsNewRouteScreen";
import { buildPairingUrl } from "../connection/pairing";
import { avalonJoinTyped } from "./avalonJoinTyped";
import { AVALON_JOIN_FIELD, AVALON_JOIN_TEAM } from "./avalonOnlyCopy";
import { AVALON_RECOVERY_COPY } from "@t3tools/client-runtime/avalon/avalonRecovery";
import { avalonHaptics } from "./avalonHaptics";
import { appAtomRegistry } from "../../state/atom-registry";
import { requestAvalonHomeTab } from "./state/avalonHomeTab";
import { readAvalonIsHome } from "./state/avalonHome";
import { joinAvalon, avalonSavedSignInAtom, readAvalonJoinStanding } from "./state/avalonJoin";
import { avalonLeavingAtom } from "./state/avalonLeaving";
import { AvalonWorkFieldBox } from "./components/AvalonWorkPieces";
import { readAvalonSignedInAs } from "./state/useAvalonReconnect";
import { useAvalonHostChooser } from "./state/useAvalonHost";

export type AvalonJoinParams = { readonly link?: string };

/** Where what someone was sent gets them in: an invite, a pairing link or a code. */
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
  const [text, setText] = useState(props.openedLink);
  /** Where a code is for, asked only once one was given alone. */
  const [address, setAddress] = useState<string | null>(null);
  const addressField = useRef<ComponentRef<typeof TextInput>>(null);
  const [joining, setJoining] = useState(false);
  const { signingOut } = props;
  // An opened link shows whose it is; its secret is sent only once Join is pressed.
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
  /** The pairing link being asked about: one opened, scanned or submitted, never one half typed. */
  const [pairing, setPairing] = useState(() => avalonPairingTarget(props.openedLink));
  /** They asked for the field again, to put another link in it. */
  const [retyping, setRetyping] = useState(false);

  const chooseHost = useAvalonHostChooser();
  const openChats = (environmentId: EnvironmentId) => {
    chooseHost(environmentId);
    if (!readAvalonIsHome()) {
      navigation.dispatch(StackActions.replace("AvalonChats"));
      // A first join already restarted Home as the Avalon list, and this sheet went with it.
    } else {
      requestAvalonHomeTab(appAtomRegistry, "chats", environmentId);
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
  const askSwitch = (environmentId: Standing["environmentId"], onSwitch: () => void) => {
    const copy = avalonJoinSwitchCopy(readAvalonSignedInAs(environmentId), "phone");
    Dialog.alert(
      m(copy.title),
      m(copy.detail),
      [
        { text: m(standingCopy.cancel), style: "cancel" },
        { text: m(copy.action), style: "destructive", onPress: onSwitch },
      ],
      { cancelable: true },
    );
  };

  const joinInvite = (link: string) => {
    if (joining || signingOut) return;
    const pressed = avalonJoinPressed(link, readAvalonJoinStanding);
    if (pressed._tag === "problem") setProblem(pressed.problem);
    else if (pressed._tag === "known") setStanding(pressed.standing);
    else void redeem(pressed.target);
  };
  const pair = async (pairingUrl: string) => {
    setStanding(null);
    setProblem(null);
    setJoining(true);
    const outcome = await pairEnvironment(pairingUrl);
    setJoining(false);
    // A null error means the pairing already said why in its own dialog.
    if (!outcome.ok) return setProblem(outcome.error);
    avalonHaptics.success();
    if (rootNavigationRef.canGoBack()) rootNavigationRef.dispatch(StackActions.popToTop());
  };
  /** Names the host a pairing link signs in to, or where this phone already stands with it. */
  const askPairing = (asked: AvalonJoinTarget) => {
    const next = avalonPairingPressed(asked, readAvalonJoinStanding);
    setProblem(null);
    setPairing(asked);
    setStanding(signingOut || next._tag === "redeem" ? null : next.standing);
  };
  // Read again at the press: this phone may have signed in there since the link was shown.
  const pairPressed = (asked: AvalonJoinTarget) => {
    if (joining || signingOut) return;
    if (avalonPairingPressed(asked, readAvalonJoinStanding)._tag === "redeem")
      void pair(asked.link);
    else askPairing(asked);
  };
  const submit = () => {
    if (joining || signingOut) return;
    const typed = avalonJoinTyped(text);
    switch (typed._tag) {
      case "invite":
        return joinInvite(typed.link);
      case "pairing":
        return askPairing(pairingTarget(typed.host, typed.code));
      case "recovery":
        return navigation.dispatch(StackActions.replace("AvalonRecover", { code: typed.code }));
      case "problem":
        return setProblem(typed.problem);
      case "code":
        if (address === null) return setAddress("");
        if (address.trim() !== "") return pairPressed(pairingTarget(address, typed.code));
    }
  };

  const startScanning = async () => {
    linkField.current?.blur();
    const permission = await requestCameraPermission();
    if (permission.granted) return setScanning(true);
    if (permission.canAskAgain) return;
    Dialog.alert(
      gt`Camera access needed`,
      gt`Allow camera access in Settings, or paste what you were sent.`,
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
    const typed = avalonJoinTyped(data);
    if (typed._tag === "pairing") return askPairing(pairingTarget(typed.host, typed.code));
    setProblem(typed._tag === "problem" ? typed.problem : null);
    if (!signingOut) setStanding(avalonJoinArrived(data, readAvalonJoinStanding).standing);
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={target === null && pairing === null ? m(AVALON_JOIN_TEAM) : ""}
        onBack={() => navigation.goBack()}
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
                standing._tag === "member" || pairing !== null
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
                  {pairing !== null ? (
                    <Button
                      tone="text"
                      label={m(standingCopy.signInInstead)}
                      onPress={() =>
                        askSwitch(standing.environmentId, () => void pair(pairing.link))
                      }
                    />
                  ) : standing._tag === "member" && target !== null ? (
                    <Button
                      tone="text"
                      label={m(standingCopy.signInInstead)}
                      onPress={() => askSwitch(standing.environmentId, () => void redeem(target))}
                    />
                  ) : null}
                </View>
              }
            />
          ) : (
            <>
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
                      setPairing(null);
                      setProblem(null);
                      setRetyping(true);
                      linkField.current?.focus();
                    }}
                  />
                </View>
              ) : null}
              {target !== null && avalonJoinNeedsNewLink(problem) ? null : target !== null ? (
                <AvalonInvite
                  key={target.link}
                  target={target}
                  busy={joining || signingOut}
                  onJoin={() => joinInvite(target.link)}
                  onSpent={() => setProblem(AVALON_JOIN_LINK_SPENT)}
                />
              ) : pairing !== null ? (
                <AvalonPairing
                  address={pairing.address}
                  busy={joining || signingOut}
                  onSignIn={() => pairPressed(pairing)}
                  onCancel={() => {
                    setPairing(null);
                    setProblem(null);
                  }}
                />
              ) : (
                <>
                  <ListSection>
                    <AvalonWorkFieldBox label={m(AVALON_JOIN_FIELD)} input={linkField}>
                      <TextInput
                        ref={linkField}
                        accessibilityLabel={m(AVALON_JOIN_FIELD)}
                        value={text}
                        editable={!joining}
                        autoFocus={retyping}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        returnKeyType="join"
                        onChangeText={(value) => {
                          setText(value);
                          setAddress(null);
                          setProblem(null);
                        }}
                        onSubmitEditing={submit}
                        textAlignVertical="center"
                        className="min-h-8 font-sans text-base text-foreground"
                      />
                    </AvalonWorkFieldBox>
                    {address === null ? null : (
                      <AvalonWorkFieldBox
                        label={m(AVALON_RECOVERY_COPY.address)}
                        input={addressField}
                      >
                        <TextInput
                          ref={addressField}
                          accessibilityLabel={m(AVALON_RECOVERY_COPY.address)}
                          value={address}
                          editable={!joining}
                          autoFocus
                          autoCapitalize="none"
                          autoCorrect={false}
                          keyboardType="url"
                          returnKeyType="join"
                          onChangeText={(value) => {
                            setAddress(value);
                            setProblem(null);
                          }}
                          onSubmitEditing={submit}
                          textAlignVertical="center"
                          className="min-h-8 font-sans text-base text-foreground"
                        />
                      </AvalonWorkFieldBox>
                    )}
                  </ListSection>
                  <Button
                    fullWidth
                    tone="primary"
                    label={m(AVALON_INVITE_LOOK_COPY.action)}
                    loading={joining || signingOut}
                    disabled={joining || signingOut || text.trim() === "" || address?.trim() === ""}
                    onPress={submit}
                  />
                  <PairingScanCard
                    caption={gt`Invite or device link QR code`}
                    cameraActive={scanning && cameraPermission?.granted === true && focused}
                    onScan={onScan}
                    onScanPress={() => void startScanning()}
                  />
                  <Button
                    fullWidth
                    tone="text"
                    label={m(AVALON_RECOVERY_COPY.entry)}
                    onPress={() => navigation.navigate("AvalonRecover")}
                  />
                </>
              )}
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function pairingTarget(host: string, code: string): AvalonJoinTarget {
  const link = buildPairingUrl(host, code);
  return { link, address: URL.canParse(link) ? new URL(link).host : host };
}

/** A pairing link before it is spent: which Avalon Flow it signs this phone in to, and a way back. */
function AvalonPairing(props: {
  readonly address: string;
  readonly busy: boolean;
  readonly onSignIn: () => void;
  readonly onCancel: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  return (
    <View className="gap-6 px-2 pt-6">
      <View className="gap-1.5">
        <Text textRole="title" accessibilityRole="header" className="font-t3-bold text-foreground">
          {m(AVALON_PAIRING_TITLE)}
        </Text>
        <Text textRole="body" className="text-foreground-muted">
          {gt`This link signs this phone in to ${{ address: props.address }}. Continue only if you trust it.`}
        </Text>
      </View>
      <Button
        fullWidth
        tone="primary"
        label={gt`Sign in`}
        loading={props.busy}
        disabled={props.busy}
        onPress={props.onSignIn}
      />
      <Button
        fullWidth
        tone="text"
        label={gt`Cancel`}
        disabled={props.busy}
        onPress={props.onCancel}
      />
    </View>
  );
}

/** An invite before it is taken: whose company, who sent it, and one button. */
function AvalonInvite(props: {
  readonly target: AvalonJoinTarget;
  readonly busy: boolean;
  readonly onJoin: () => void;
  /** The host says the link can't be taken any more. */
  readonly onSpent: () => void;
}) {
  const { link, address } = props.target;
  const m = useMessages();
  const [seen, setSeen] = useState<Exclude<AvalonInviteSeen, { _tag: "spent" }> | null>(null);
  const [details, setDetails] = useState(false);
  const onSpent = useEffectEvent(props.onSpent);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host whose invite an opened link is
  useEffect(() => {
    let current = true;
    void lookAtAvalonInvite(link, (url, init) =>
      expoFetch(String(url), init as Parameters<typeof expoFetch>[1]),
    ).then((found) => {
      if (!current) return;
      if (found._tag !== "spent") setSeen(found);
      // Join can still finish what this phone started; the host refuses it if it can't.
      else if (avalonJoinUnanswered(link)) setSeen({ _tag: "unknown" });
      else onSpent();
    });
    return () => {
      current = false;
    };
  }, [link]);
  if (seen === null)
    return (
      <View className="items-center py-12">
        <AppActivityIndicator />
      </View>
    );
  const { company, inviter } = seen._tag === "seen" ? seen : { company: null, inviter: null };
  return (
    <View className="gap-6 px-2 pt-6">
      <View className="gap-1.5">
        <Text textRole="title" accessibilityRole="header" className="font-t3-bold text-foreground">
          {m(AVALON_INVITE_LOOK_COPY.join(company))}
        </Text>
        {inviter === null ? null : (
          <Text textRole="body" className="text-foreground-muted">
            {m(AVALON_INVITE_LOOK_COPY.invitedBy(inviter))}
          </Text>
        )}
      </View>
      <Button
        fullWidth
        tone="primary"
        label={m(AVALON_INVITE_LOOK_COPY.action)}
        loading={props.busy}
        disabled={props.busy}
        onPress={props.onJoin}
      />
      {details ? (
        <Text selectable textRole="footnote" className="text-center text-foreground-muted">
          {address}
        </Text>
      ) : (
        <Button
          tone="text"
          size="compact"
          label={m(AVALON_INVITE_LOOK_COPY.details)}
          onPress={() => setDetails(true)}
        />
      )}
    </View>
  );
}
