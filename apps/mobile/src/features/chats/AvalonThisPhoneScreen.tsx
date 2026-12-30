import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  AVALON_DEVICES_COPY,
  avalonOwnerSignOutDetail,
} from "@t3tools/client-runtime/avalon/avalonDevices";
import {
  AVALON_THIS_PHONE_COPY,
  avalonForgetsAlone,
  avalonLeftEverything,
  avalonSignOutExits,
  avalonSignOutGroup,
  type AvalonPhoneLeaver,
} from "@t3tools/client-runtime/avalon/avalonDevice";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useNowMinuteMs } from "../../lib/clock";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import { environmentSession } from "../../state/session";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { avalonPushLeaveNotice } from "./notifications/avalonPushRegistration";
import { useAvalonIsHome } from "./state/avalonHome";
import { useChatOnlyEnvironments, useAvalonOwnerLevel } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { useAvalonInbox } from "./state/useAvalonInbox";
import {
  avalonHeldComputersAtom,
  avalonReplacedComputersAtom,
  useAvalonLeaving,
  useAvalonReconnect,
} from "./state/useAvalonReconnect";

const noSessionAtom = Atom.make(null);
const noResultAtom = Atom.make(AsyncResult.initial<never, never>());

export const AVALON_CONNECTION_LABEL: Record<
  EnvironmentPresentation["connection"]["phase"],
  string
> = {
  connected: "Connected",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  offline: "Offline",
  available: "Not connected",
  error: "Can't connect",
  unsupported: "Update this app",
};

/** Reconnect attempts back off but never stop, so a computer silent this long reads Offline. */
const RECONNECT_OFFLINE_AFTER_MS = 30_000;

/** A computer's connection in a word: Reconnecting… until the wait above, then Offline. */
export function useAvalonConnectionLabel(
  connection: EnvironmentPresentation["connection"] | null,
): string | null {
  const phase = connection?.phase ?? null;
  const retrying = phase === "reconnecting" && connection?.awaitingApproval !== true;
  const [gaveUp, setGaveUp] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: no signal says retries gave up
  useEffect(() => {
    if (!retrying) return;
    const stop = scheduleAvalonBounded({ delayMs: RECONNECT_OFFLINE_AFTER_MS, maxRuns: 1 }, () =>
      setGaveUp(true),
    );
    return () => {
      stop();
      setGaveUp(false);
    };
  }, [retrying]);
  if (phase === null) return null;
  return AVALON_CONNECTION_LABEL[retrying && gaveUp ? "offline" : phase];
}

/** "192.168.1.20:3773" for "http://192.168.1.20:3773/": the scheme and the closing slash say nothing. */
const shortAddress = (url: string) =>
  url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/+$/, "");

/**
 * The computers and teams this phone holds, and its one way out of each team. A computer a newer
 * pairing of the same Avalon replaced is not drawn here; Settings forgets it.
 */
export function AvalonThisPhoneScreen() {
  const m = useMessages();
  const inCodingApp = !useAvalonIsHome();
  const navigation = useNavigation();
  const { environments } = useEnvironments();
  const held = useAtomValue(avalonHeldComputersAtom);
  const replaced = useAtomValue(avalonReplacedComputersAtom);
  const { leaving: left, letGo } = useAvalonLeaving();
  const gone = (environmentId: EnvironmentId) =>
    left.includes(environmentId) || (!inCodingApp && replaced.includes(environmentId));
  const teammateIds = useChatOnlyEnvironments().filter((id) => !gone(id));
  const inbox = useAvalonInbox();
  const hostId =
    inbox.host._tag === "host" && !gone(inbox.host.environmentId) ? inbox.host.environmentId : null;
  const probe =
    inbox.host._tag === "host" && inbox.host.probe._tag === "ready" ? inbox.host.probe : null;
  const orgId = probe?.orgs.me[0]?.orgId ?? null;
  const myPersonId = probe?.orgs.me[0]?.personId ?? null;
  const session = useAtomValue(
    hostId === null ? noSessionAtom : environmentSession.sessionStateValueAtom(hostId),
  );
  const ownerLevel = useAvalonOwnerLevel(hostId, session);
  const nowMs = useNowMinuteMs();
  // The owner's devices and recovery code, for what Sign out says about getting back in.
  const ownerHere =
    hostId !== null && orgId !== null && myPersonId !== null && !teammateIds.includes(hostId)
      ? { environmentId: hostId, orgId, personId: myPersonId }
      : null;
  const ownerDevices = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        ownerHere === null
          ? noResultAtom
          : avalonClient.devices({
              environmentId: ownerHere.environmentId,
              input: { orgId: ownerHere.orgId, personId: ownerHere.personId },
            }),
      ),
    ),
  );
  const ownerCode = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        ownerHere === null
          ? noResultAtom
          : avalonClient.recoveryCode({
              environmentId: ownerHere.environmentId,
              input: { orgId: ownerHere.orgId },
            }),
      ),
    ),
  );

  const shown = environments.filter((one) => !gone(one.environmentId));
  // Your Avalon: the computer Avalon opens on, and in the Avalon app any other computer this phone runs.
  const yourAvalon = shown.filter(
    (one) =>
      one.environmentId === hostId || (!inCodingApp && !teammateIds.includes(one.environmentId)),
  );
  const otherTeams = shown.filter(
    (one) => teammateIds.includes(one.environmentId) && one.environmentId !== hostId,
  );
  // Two computers with one name are told apart by the address their rows show.
  const nameOf = (environment: EnvironmentPresentation) =>
    environment.displayUrl !== null &&
    shown.filter((one) => one.label === environment.label).length > 1
      ? `${environment.label} (${shortAddress(environment.displayUrl)})`
      : environment.label;
  const heldOf = (environmentId: EnvironmentId) =>
    held.find((one) => one.environmentId === environmentId) ?? null;
  const knownTeamOf = (environment: EnvironmentPresentation) =>
    (environment.environmentId === hostId ? probe?.orgs.orgs[0]?.name : null) ??
    heldOf(environment.environmentId)?.team ??
    null;
  const teamOf = (environment: EnvironmentPresentation) =>
    knownTeamOf(environment) ?? environment.label;
  // The coding app signs out of a computer it runs from its own Environments.
  const leavable = [...yourAvalon, ...otherTeams].filter(
    (one) => !inCodingApp || teammateIds.includes(one.environmentId),
  );
  const candidates = leavable.map((one) => ({
    environmentId: one.environmentId,
    label: one.label,
    team: knownTeamOf(one),
    connected: one.connection.phase === "connected",
  }));
  const exitIds = avalonSignOutExits(candidates, hostId);
  const exits = exitIds.flatMap((id) => leavable.filter((one) => one.environmentId === id));

  const leaverOf = (environment: EnvironmentPresentation): AvalonPhoneLeaver =>
    !teammateIds.includes(environment.environmentId)
      ? "owner"
      : environment.environmentId === hostId && ownerLevel
        ? "coOwner"
        : "teammate";
  // Lets the computers go together, then says at most one thing, and only when it is true.
  const leave = async (
    group: ReadonlyArray<EnvironmentPresentation>,
    team: string,
    leaver: AvalonPhoneLeaver,
  ) => {
    const ids = group.map((one) => one.environmentId);
    const { outcomes, unreached } = await letGo(ids);
    // Nothing left to show here: back to the first screen, which is Welcome again. A stack that
    // already rebuilt itself around Welcome has taken this screen away.
    const held = shown.map((one) => one.environmentId);
    if (!inCodingApp && avalonLeftEverything(held, ids) && navigation.isFocused()) {
      navigation.dispatch(StackActions.popToTop());
    }
    const notice = avalonPushLeaveNotice(
      {
        team,
        leaver,
        left: group.flatMap((one) => {
          const outcome = outcomes.get(one.environmentId);
          return outcome === undefined ? [] : [{ computer: nameOf(one), outcome }];
        }),
      },
      m,
    );
    // A computer that couldn't sign this phone out keeps it listed and may still alert it.
    if (unreached.length > 0)
      Dialog.alert(
        m(AVALON_THIS_PHONE_COPY.stillListedTitle),
        m(AVALON_THIS_PHONE_COPY.stillListed[leaver]),
      );
    else if (notice !== null) Dialog.alert(notice.title, notice.detail);
  };

  const leaveDetail = (
    detail: string,
    group: ReadonlyArray<EnvironmentPresentation>,
    leaver: AvalonPhoneLeaver,
  ) =>
    group.some((one) => one.connection.phase !== "connected")
      ? `${detail}\n\n${AVALON_THIS_PHONE_COPY.offlineWarning(leaver, m)}`
      : detail;

  const askForget = (environment: EnvironmentPresentation) =>
    Dialog.alert(
      AVALON_THIS_PHONE_COPY.forgetTitle(nameOf(environment)),
      leaveDetail(AVALON_THIS_PHONE_COPY.forgetDetail, [environment], leaverOf(environment)),
      [
        { text: "Cancel", style: "cancel" },
        {
          text: AVALON_THIS_PHONE_COPY.forget,
          style: "destructive",
          onPress: () => void leave([environment], teamOf(environment), leaverOf(environment)),
        },
      ],
      { cancelable: true },
    );
  // One press leaves every computer this phone holds for the team.
  const askSignOut = (environment: EnvironmentPresentation) => {
    const team = teamOf(environment);
    const leaver = leaverOf(environment);
    const group = avalonSignOutGroup(candidates, environment.environmentId).flatMap((id) =>
      leavable.filter((one) => one.environmentId === id),
    );
    Dialog.alert(
      AVALON_THIS_PHONE_COPY.signOutTitle(team),
      leaveDetail(
        AVALON_THIS_PHONE_COPY.signOutDetail({
          team,
          computers: group.map(nameOf),
          teammate: leaver !== "owner",
          ...(leaver === "owner" && environment.environmentId === ownerHere?.environmentId
            ? {
                comeBack: avalonOwnerSignOutDetail(
                  {
                    devices: ownerDevices?.devices ?? null,
                    recoveryCode: ownerCode?.code ?? null,
                    nowMs,
                    device: "phone",
                  },
                  m,
                ),
              }
            : {}),
        }),
        group,
        leaver,
      ),
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () => void leave(group, team, leaver),
        },
      ],
      { cancelable: true },
    );
  };
  // Forget lets one computer go; a team's only computer here leaves by its Sign out below.
  const row = (environment: EnvironmentPresentation) => (
    <AvalonConnection
      key={environment.environmentId}
      environment={environment}
      // The team's name where it is known: the computer's own name ("DESKTOP-…") means nothing here.
      name={knownTeamOf(environment) ?? nameOf(environment)}
      computer={nameOf(environment)}
      onForget={
        inCodingApp || !avalonForgetsAlone(candidates, exitIds, environment.environmentId)
          ? null
          : () => askForget(environment)
      }
    />
  );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={AVALON_THIS_PHONE_COPY.title} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {hostId !== null && orgId !== null && myPersonId !== null ? (
            <SettingsSection>
              <SettingsRow
                labelWholeWords
                icon="iphone"
                label={m(AVALON_DEVICES_COPY.title)}
                value={AVALON_DEVICES_COPY.rowDetail}
                valuePosition="below"
                onPress={() =>
                  navigation.navigate("AvalonDevices", {
                    environmentId: hostId,
                    orgId,
                    personId: myPersonId,
                  })
                }
              />
            </SettingsSection>
          ) : null}
          {yourAvalon.length === 0 ? null : (
            <SettingsSection
              title={AVALON_THIS_PHONE_COPY.yourAvalon}
              footer={AVALON_THIS_PHONE_COPY.yourAvalonFooter}
            >
              {yourAvalon.map(row)}
            </SettingsSection>
          )}
          {otherTeams.length === 0 ? null : (
            <SettingsSection title={AVALON_THIS_PHONE_COPY.otherTeams}>
              {otherTeams.map(row)}
            </SettingsSection>
          )}
          {inCodingApp ? null : (
            <SettingsSection>
              <SettingsRow
                labelWholeWords
                icon="info.circle"
                label={AVALON_THIS_PHONE_COPY.about}
                onPress={() => navigation.navigate("SettingsAbout")}
              />
            </SettingsSection>
          )}
          {exits.map((environment) => (
            <Button
              key={environment.environmentId}
              tone="danger"
              fullWidth
              label={AVALON_THIS_PHONE_COPY.signOut(teamOf(environment))}
              onPress={() => askSignOut(environment)}
            />
          ))}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** One computer this phone holds: where it stands, a way to try again now, and Forget. */
function AvalonConnection(props: {
  readonly environment: EnvironmentPresentation;
  readonly name: string;
  /** The computer as its Forget question names it, told apart by address from a same-named one. */
  readonly computer: string;
  readonly onForget: (() => void) | null;
}) {
  const { environment, onForget } = props;
  const { status, reconnect } = useAvalonReconnect(environment.environmentId);
  const phase = environment.connection.phase;
  const label = useAvalonConnectionLabel(environment.connection);
  return (
    <>
      <View accessible className="bg-grouped-card">
        <ListRowLayout
          icon="desktopcomputer"
          label={props.name}
          description={
            environment.displayUrl === null ? undefined : shortAddress(environment.displayUrl)
          }
          detail={status === "failed" ? "Couldn't reconnect" : (label ?? undefined)}
        />
      </View>
      {phase === "connected" || reconnect === null ? null : (
        <ListActionRow
          label={status === "pending" ? "Reconnecting…" : "Reconnect"}
          disabled={status === "pending"}
          onPress={reconnect}
        />
      )}
      {onForget === null ? null : (
        <ListActionRow
          tone="danger"
          label={AVALON_THIS_PHONE_COPY.forget}
          accessibilityLabel={AVALON_THIS_PHONE_COPY.forgetTitle(props.computer).replace(/\?$/, "")}
          onPress={onForget}
        />
      )}
    </>
  );
}
