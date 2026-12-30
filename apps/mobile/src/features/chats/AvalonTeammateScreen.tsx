import { useGT, useMessages } from "gt-react-native";
import { AVALON_REACH_COPY } from "@t3tools/client-runtime/avalon/avalonReach";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_ACCESS_CHOICES,
  AVALON_HANDOVER_COPY,
  AVALON_HANDOVER_SWITCHES,
  AVALON_PLACE_SWITCHES,
  avalonAccessChangeCopy,
  avalonRemoveAccessCopy,
  AVALON_TEAMMATE_FOLDS,
  AVALON_TEAMMATE_PAGE,
  avalonFoldCount,
  avalonTeamView,
  avalonTeammateAt,
  avalonTeammateActions,
  avalonTeammateAgentsLine,
  avalonTeammateKind,
  avalonTeammatePage,
  type AvalonMadeInvite,
  type AvalonTeammate,
  AVALON_TEAM_COPY,
  AVALON_TEAM_LOAD_FAILED,
  AVALON_TEAM_ONLY_OWNER,
  AVALON_TEAM_TITLE,
} from "@t3tools/client-runtime/avalon/avalonTeam";
import {
  AvalonOrgId,
  avalonOwnerLevel,
  type AvalonPersonAccess,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonPersonPlaceSwitches,
  AvalonPersonPlaces,
} from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { AVALON_PROFILE_COPY } from "@t3tools/client-runtime/avalon/avalonProfiles";
import { AVALON_BRIEFS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonAwayLine } from "@t3tools/client-runtime/avalon/avalonAway";
import { avalonActiveDevices } from "@t3tools/client-runtime/avalon/avalonDevices";
import {
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "./components/AvalonMenu";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { AvalonDeviceList } from "./AvalonDevicesScreen";
import { AvalonInviteLink } from "./components/AvalonInviteLink";
import { EngineHeldSection } from "./engine/EngineMany";
import { EnginePersonSpaces } from "./engine/govern/EnginePersonSpaces";
import { avalonClient } from "./state/avalonClient";
import { avalonMissingEntityState, avalonReadDisplay } from "./state/avalonFormLatch";
import { AvalonPersonReachSections } from "./AvalonReachSections";
import { refreshAvalonTeam, useAvalonTeam, type AvalonTeamTarget } from "./state/useAvalonTeam";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import {
  AvalonGateView,
  AvalonWorkStaleNotice,
  AvalonWorkToggleRow,
} from "./components/AvalonWorkPieces";

export type AvalonTeammateParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The row's key on the Team page: a person, or an invite nobody has opened. */
  readonly teammate: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** One teammate: which leads they can message, their link, and the way to take access away. */
export function AvalonTeammateScreen({ route }: StaticScreenProps<AvalonTeammateParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <Frame title="Teammate" onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title="This link doesn't name a teammate"
          detail="Open Team from your Avalon Flow chats."
        />
      </Frame>
    );
  }
  return (
    <AvalonTeammateBody
      environmentId={environmentId}
      orgId={orgId}
      rowKey={route.params.teammate}
    />
  );
}

function Frame(props: {
  readonly title: string;
  readonly onBack?: () => void;
  readonly guardBack?: boolean;
  readonly onClose?: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        {...(props.guardBack === undefined ? {} : { guardBack: props.guardBack })}
        {...(props.onClose === undefined ? {} : { onClose: props.onClose })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonTeammateBody(props: AvalonTeamTarget & { readonly rowKey: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  const team = useAvalonTeam(props);
  const m = useMessages();
  // Held here and nowhere else; closing the sheet drops it.
  const [made, setMade] = useState<AvalonMadeInvite | null>(null);
  const [inviteUnsaved, setInviteUnsaved] = useState(false);
  const back = () => navigation.goBack();
  if (made !== null) {
    return (
      <Frame title="Invite link" onBack={back} guardBack={inviteUnsaved}>
        <AvalonInviteLink
          key={made.inviteId}
          invite={made}
          environmentId={props.environmentId}
          orgId={props.orgId}
          list={team.list}
          edits={team.edits}
          workspaceName={team.workspaceName}
          inviterName={team.inviterName}
          onUnsavedChange={setInviteUnsaved}
        />
      </Frame>
    );
  }
  const display = avalonReadDisplay({
    hasData: team.list !== null,
    failed: team.readFailed,
    link: team.link,
  });
  const missing = avalonMissingEntityState({
    hasList: team.list !== null,
    failed: team.readFailed,
    link: team.link,
  });
  const teammate =
    team.list === null
      ? null
      : avalonTeammateAt(
          avalonTeamView(team.list, team.edits, team.ownerPersonId, m),
          props.rowKey,
        );
  if (team.gate !== null) {
    return (
      <Frame title={gt`Teammate`} onBack={back}>
        <AvalonGateView
          gate={team.gate}
          refused={AVALON_TEAM_ONLY_OWNER}
          label={AVALON_TEAM_TITLE}
        />
      </Frame>
    );
  }
  if (team.list === null || teammate === null) {
    return (
      <Frame title="Teammate" onBack={back}>
        {missing === "failed" ? (
          <AvalonLoadFailed
            title={AVALON_TEAM_LOAD_FAILED}
            cause={team.failureCause}
            onRetry={team.refresh}
          />
        ) : missing === "offline" ? (
          <AvalonGateView
            gate="offline"
            refused={AVALON_TEAM_ONLY_OWNER}
            label={AVALON_TEAM_TITLE}
          />
        ) : missing === "loading" ? (
          <View className="items-center py-12">
            <AppActivityIndicator />
          </View>
        ) : (
          <EmptyState
            variant="plain"
            title="This person isn't here any more"
            detail="Their invite was cancelled or has been used. Open Team to see who is on it now."
          />
        )}
      </Frame>
    );
  }
  return (
    <Frame title="Teammate" onBack={back}>
      {display.kind === "ready" && display.stale ? (
        <AvalonWorkStaleNotice environmentId={props.environmentId} onRetry={team.refresh} />
      ) : null}
      <AvalonTeammateDetails
        target={props}
        teammate={teammate}
        actions={team.actions}
        viewer={team.viewer}
        problem={team.edits.problem}
        onMade={(invite) => {
          setInviteUnsaved(true);
          setMade(invite);
        }}
        onClose={back}
      />
    </Frame>
  );
}

function AvalonTeammateDetails(props: {
  readonly target: AvalonTeamTarget;
  readonly teammate: AvalonTeammate;
  readonly actions: ReturnType<typeof useAvalonTeam>["actions"];
  readonly viewer: AvalonPersonAccess;
  readonly problem: string | null;
  readonly onMade: (invite: AvalonMadeInvite) => void;
  readonly onClose: () => void;
}) {
  const { teammate, actions } = props;
  const m = useMessages();
  const gt = useGT();
  const navigation = useNavigation();
  // A teammate handed `people` links, cancels and removes teammates, never owners.
  const managesPeople = useAtomValue(
    avalonClient.inviteCreate.permissionAtom(props.target.environmentId),
  );
  const offered = avalonTeammateActions(teammate, props.viewer, managesPeople);
  const profiles = useAvalonProfiles(props.target.environmentId, props.target.orgId).held;
  const profile = profiles?.profiles.find((held) => held.personId === teammate.personId) ?? null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const makeLink = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = await actions.makeLink({
      displayName: teammate.name,
      personId: teammate.personId,
      replaces: teammate.inviteId,
    });
    setBusy(false);
    if (result.ok) props.onMade(result.invite);
    else setProblem(result.problem);
  };

  const askRemove = () => {
    const { personId } = teammate;
    if (personId === null) return;
    const copy = avalonRemoveAccessCopy(teammate.name);
    Dialog.confirm({
      title: copy.title,
      message: copy.detail,
      confirmText: copy.confirm,
      destructive: true,
      onConfirm: () => void actions.removeAccess(personId),
    });
  };

  const kind = avalonTeammateKind(teammate);
  const currentRole = AVALON_ACCESS_CHOICES.find((choice) => choice.access === kind);
  const askKind = (
    access: (typeof AVALON_ACCESS_CHOICES)[number]["access"],
    copy: ReturnType<typeof avalonAccessChangeCopy>,
  ) => {
    const { personId } = teammate;
    if (personId === null || access === kind) return;
    Dialog.confirm({
      title: copy.title,
      message: copy.detail,
      confirmText: copy.confirm,
      onConfirm: () => {
        setBusy(true);
        void actions.setAccess(personId, access).finally(() => setBusy(false));
      },
    });
  };

  const shown = problem ?? props.problem;
  const page = avalonTeammatePage(teammate, props.viewer, managesPeople);
  const away = profile === null ? null : avalonAwayLine(profile, { mine: false });
  const linkSection =
    offered.link === null ? null : (
      <ListSection title={AVALON_TEAMMATE_PAGE.link} footer={offered.link.hint}>
        <ListActionRow
          tone="accent"
          label={offered.link.label}
          icon="link"
          loading={busy}
          disabled={busy}
          onPress={() => void makeLink()}
        />
        {offered.cancel === null ? null : (
          <View className="border-t border-border-subtle">
            <ListActionRow
              tone="accent"
              label={offered.cancel.label}
              icon="xmark"
              disabled={busy}
              onPress={() => {
                const { inviteId } = teammate;
                const { cancel } = offered;
                if (inviteId === null || cancel === null) return;
                Dialog.confirm({
                  title: cancel.title,
                  message: cancel.detail,
                  confirmText: cancel.label,
                  cancelText: cancel.keep,
                  destructive: true,
                  onConfirm: () => {
                    // Shown at once; the Team page says so if the host refuses.
                    void actions.cancelInvite(inviteId);
                    if (teammate.personId === null) props.onClose();
                  },
                });
              }}
            />
          </View>
        )}
      </ListSection>
    );
  const { personId } = teammate;
  return (
    <>
      <View className="items-center gap-3 pt-2">
        <AvalonAvatar avatar={teammate.avatar} size="large" />
        <View className="items-center gap-1">
          <Text textRole="title" className="text-center font-t3-bold text-foreground">
            {teammate.name}
          </Text>
          <Text textRole="footnote" className="text-center text-foreground-muted">
            {teammate.detail}
          </Text>
          {teammate.roles === "" ? null : (
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {teammate.roles}
            </Text>
          )}
          {away === null ? null : (
            <Text textRole="footnote" className="text-center text-foreground">
              {away}
            </Text>
          )}
        </View>
      </View>
      {shown === null ? null : <ErrorBanner message={m(shown)} />}
      {page.canDo && currentRole ? (
        <ListSection
          title={teammate.backAs === null ? AVALON_TEAM_COPY.canDo : AVALON_TEAM_COPY.canDoBack}
          footer={m(currentRole.detail)}
        >
          <Menu
            title={teammate.backAs === null ? AVALON_TEAM_COPY.canDo : AVALON_TEAM_COPY.canDoBack}
            accessibilityRole="button"
            accessibilityLabel={`${AVALON_TEAM_COPY.canDo}: ${m(currentRole.label)}`}
            actions={AVALON_ACCESS_CHOICES.map((choice) => ({
              id: choice.access,
              title: m(choice.label),
              state: choice.access === kind ? ("on" as const) : ("off" as const),
            }))}
            onPressAction={({ nativeEvent }) => {
              const choice = AVALON_ACCESS_CHOICES.find((one) => one.access === nativeEvent.event);
              if (choice === undefined || busy) return;
              askKind(
                choice.access,
                avalonAccessChangeCopy(teammate.name, choice.access, teammate.backAs !== null),
              );
            }}
          >
            <View pointerEvents="none" className="bg-grouped-card">
              <ListRowLayout
                icon="person.crop.circle"
                label={m(currentRole.label)}
                disabled={busy}
                accessory={
                  <SymbolView
                    name="chevron.down"
                    size={13}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                }
              />
            </View>
          </Menu>
        </ListSection>
      ) : null}
      {personId !== null && page.canSee && teammate.places !== null ? (
        <EnginePersonSpaces target={props.target} person={personId} name={teammate.name} />
      ) : null}
      {personId !== null &&
      ((page.canSee && teammate.places !== null) ||
        (page.folds.includes("reach") && !teammate.removed)) ? (
        <AvalonPageFold title={gt`Custom access`} summary={null}>
          {page.canSee && teammate.places !== null ? (
            <AvalonTeammatePlaces
              target={props.target}
              personId={personId}
              places={teammate.places}
            />
          ) : null}
          {page.folds.includes("reach") && !teammate.removed ? (
            <AvalonPersonReachSections
              environmentId={props.target.environmentId}
              orgId={props.target.orgId}
              personId={personId}
              name={teammate.name}
              agentsLine={avalonTeammateAgentsLine(teammate)}
            />
          ) : null}
        </AvalonPageFold>
      ) : null}
      {page.link === "open" ? linkSection : null}
      {personId === null ? (
        <ListSection title={AVALON_REACH_COPY.agentsTitle}>
          <View className="px-4 py-3">
            <Text textRole="body" className="text-foreground-muted">
              {AVALON_REACH_COPY.notJoined(teammate.name)}
            </Text>
          </View>
        </ListSection>
      ) : (
        page.folds.map((fold) => {
          switch (fold) {
            case "reach":
              return null;
            case "profile":
              return (
                <ListSection key={fold}>
                  <ListRow
                    label={AVALON_PROFILE_COPY.title}
                    icon="person.crop.circle"
                    onPress={() =>
                      navigation.navigate("AvalonProfile", {
                        ...props.target,
                        personId,
                      })
                    }
                  />
                </ListSection>
              );
            case "devices":
              return (
                <AvalonTeammateDevicesFold
                  key={fold}
                  target={{ ...props.target, personId }}
                  link={page.link === "devices" ? linkSection : null}
                />
              );
          }
        })
      )}
      {personId !== null && avalonOwnerLevel(props.viewer) ? (
        <EngineHeldSection target={props.target} person={personId} name={teammate.name} />
      ) : null}
      {page.remove ? (
        <ListSection>
          <ListActionRow
            label={AVALON_TEAMMATE_PAGE.removeTitle}
            icon="person.fill.xmark"
            tone="danger"
            disabled={busy}
            onPress={askRemove}
          />
        </ListSection>
      ) : null}
    </>
  );
}

/** The devices signed in as them, and a link for another one, folded under a count. */
function AvalonTeammateDevicesFold(props: {
  readonly target: AvalonTeamTarget & { readonly personId: AvalonPersonId };
  readonly link: React.ReactNode;
}) {
  const { environmentId, orgId, personId } = props.target;
  const held = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(avalonClient.devices({ environmentId, input: { orgId, personId } })),
    ),
  );
  const nowMs = useNowMinuteMs();
  const count = held === null ? null : avalonActiveDevices(held.devices, nowMs).length;
  return (
    <AvalonPageFold
      title={AVALON_TEAMMATE_FOLDS.devices}
      summary={avalonFoldCount(count, "device", "devices")}
    >
      <AvalonDeviceList target={props.target} self={false} />
      {props.link}
    </AvalonPageFold>
  );
}

type AvalonHandoverSwitch = (typeof AVALON_HANDOVER_SWITCHES)[number]["thing"];

const noConnectionsAtom = Atom.make(AsyncResult.initial<never, never>());

/**
 * What a member can see and do beyond Tasks: Money and Clients (`avalon.people.setPlaces`), then each
 * other owner's thing handed to them (`avalon.handovers.*`). A shared mailbox shows only once given.
 */
function AvalonTeammatePlaces(props: {
  readonly target: AvalonTeamTarget;
  readonly personId: AvalonPersonId;
  readonly places: AvalonPersonPlaces;
}) {
  const m = useMessages();
  const { target, personId, places } = props;
  const { environmentId, orgId } = target;
  const maySetPlaces = useAtomValue(avalonClient.personSetPlaces.permissionAtom(environmentId));
  const team = Option.getOrNull(
    AsyncResult.value(useAtomValue(avalonClient.people({ environmentId, input: { orgId } }))),
  );
  // The host leaves `handovers` out when nobody holds one.
  const held = (team?.handovers ?? []).filter((one) => one.personId === personId);
  const mailboxes = held.filter((one) => one.thing === "mailbox" && one.scope !== undefined);
  const connections = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        mailboxes.length > 0
          ? avalonClient.connections({ environmentId, input: { orgId } })
          : noConnectionsAtom,
      ),
    ),
  );
  const mailboxName = (scope: string) =>
    connections?.connections.find((one) => one.connectionId === scope)?.label ?? scope;
  // What the owner just switched, shown until the host's next read agrees or refuses.
  const [asked, setAsked] = useState<Readonly<Record<string, boolean>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const flip = async (
    key: string,
    on: boolean,
    send: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    setProblem(null);
    setAsked((was) => ({ ...was, [key]: on }));
    const result = await send();
    if (AsyncResult.isFailure(result))
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(result),
          AVALON_TEAM_COPY.saveFailed,
          undefined,
          m,
        ),
      );
    await refreshAvalonTeam(target);
    setAsked((was) => {
      const rest = { ...was };
      delete rest[key];
      return rest;
    });
  };
  const run = <W,>(command: AtomCommand<W, unknown, unknown>, value: W) =>
    runAtomCommand(appAtomRegistry, command, value, {
      label: command.label,
      reportFailure: false,
      reportDefect: true,
    });
  const place = (which: keyof AvalonPersonPlaceSwitches, on: boolean) =>
    flip(which, on, () =>
      run(avalonClient.personSetPlaces, {
        environmentId,
        input: { orgId, personId, [which]: on },
      }),
    );
  const hand = (thing: AvalonHandoverSwitch | "mailbox", on: boolean, scope?: string) =>
    flip(scope === undefined ? thing : `${thing}:${scope}`, on, () => {
      const input = { orgId, personId, thing, ...(scope === undefined ? {} : { scope }) };
      return on
        ? run(avalonClient.handoverGive, { environmentId, input })
        : run(avalonClient.handoverTakeBack, { environmentId, input });
    });
  const rows = [
    ...AVALON_PLACE_SWITCHES.map((entry) => ({
      key: entry.place as string,
      label: entry.label,
      on: places[entry.place],
      change: (on: boolean) => void place(entry.place, on),
    })),
    ...AVALON_HANDOVER_SWITCHES.map((entry) => ({
      key: entry.thing as string,
      label: m(entry.label),
      on: held.some((one) => one.thing === entry.thing),
      change: (on: boolean) => void hand(entry.thing, on),
    })),
    ...mailboxes.map((one) => ({
      key: `mailbox:${one.scope}`,
      label: m(AVALON_HANDOVER_COPY.mailbox(mailboxName(one.scope ?? ""))),
      on: true,
      change: (on: boolean) => void hand("mailbox", on, one.scope),
    })),
  ];
  // Without the owner level (a teammate handed `people`), what they can see is read only.
  if (!maySetPlaces)
    return (
      <ListSection title={AVALON_TEAM_COPY.canSee}>
        {AVALON_PLACE_SWITCHES.map((entry, index) => (
          <View
            key={entry.place}
            className={index === 0 ? undefined : "border-t border-border-subtle"}
          >
            <ListRowLayout
              label={entry.label}
              detail={places[entry.place] ? AVALON_BRIEFS.on : AVALON_BRIEFS.off}
            />
          </View>
        ))}
      </ListSection>
    );
  return (
    <View className="gap-2">
      {problem === null ? null : <ErrorBanner message={problem} />}
      <ListSection title={m(AVALON_HANDOVER_COPY.title)}>
        {rows.map((row, index) => (
          <View key={row.key} className={index === 0 ? undefined : "border-t border-border-subtle"}>
            <AvalonWorkToggleRow
              label={row.label}
              value={asked[row.key] ?? row.on}
              disabled={asked[row.key] !== undefined}
              onValueChange={row.change}
            />
          </View>
        ))}
      </ListSection>
    </View>
  );
}
