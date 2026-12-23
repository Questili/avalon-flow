import { useGT, useMessages } from "gt-react";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { useAtomValue } from "@effect/atom-react";
import { kinFeedViewer } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  KIN_TEAM_LIST,
  KIN_TEAM_SEARCH_FROM,
  kinTeamSearch,
  KIN_TEAM_ADD,
  KIN_TEAM_PAGE,
  KIN_TEAMMATE_PAGE,
  KIN_TEAM_NO_EDITS,
  KIN_TEAM_ONLY_OWNER,
  KIN_TEAM_TITLE,
  createKinTeamActions,
  kinRemoveAccessCopy,
  kinTeamShareContext,
  kinTeamView,
  kinTeammateAt,
  KIN_ACCESS_CHOICES,
  KIN_HANDOVER_COPY,
  KIN_HANDOVER_SWITCHES,
  KIN_PLACE_SWITCHES,
  kinAccessChangeCopy,
  kinTeammateActions,
  kinTeammateAgentsLine,
  kinTeammateKind,
  kinTeammateKindEditable,
  type KinMadeInvite,
  type KinTeamActions,
  type KinTeamList,
  type KinTeammate,
  KIN_TEAM_COPY,
  KIN_TEAM_GROUPS as GROUPS,
  kinTeamGroups,
} from "@t3tools/client-runtime/kin/kinTeam";
import {
  type AtomCommandResult,
  executeAtomQuery,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import type {
  EnvironmentId,
  KinOrgId,
  KinPeopleSetAccessInput,
  KinPersonAccess,
  KinPersonId,
  KinPersonPlaceSwitches,
  KinPersonPlaces,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { KinAvatar } from "./KinAvatar";
import { KinTeammateDevices } from "./KinDevices";
import { KinGithubLoginRow, KinTeammateStatus } from "./KinGithubLogin";
import { KinInviteDialog, type KinInviteDialogState } from "./KinInviteDialog";
import { KinAwayRow } from "./KinAway";
import { KinConfirm } from "./KinConfirm";
import { useKinProfiles } from "./kinPictures";
import { KIN_BRIEFS } from "@t3tools/client-runtime/kin/kinCheckIns";
import { kinClient } from "./kinClient";
import { kinTeamAddRequestAtom } from "./kinTeamForm";
import { openKinProfile } from "./kinProfileState";
import { KinPersonReach, KinReachList } from "./KinReach";
import { KIN_REACH_COPY } from "@t3tools/client-runtime/kin/kinReach";
import { EngineHeldRow } from "./engine/EngineMany";
import { EnginePersonSpaces } from "./engine/EnginePersonSpaces";
import { useKinHostAt } from "./useKinHost";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { useKinGate } from "./useKinHost";
import { KinGateView } from "./KinWorkParts";
import { KinSettingsChoice } from "./settings/KinSettingsControls";
import { KinSettingsSubpage } from "./settings/KinSettingsSubpage";
import {
  KinSettingsEmpty,
  KinSettingsFold,
  KinSettingsLoadFailed,
  KinSettingsLoading,
  KinSettingsPage,
  KinSettingsRow,
  KinSettingsSection,
  KinSettingsStatus,
} from "./settings/KinSettingsLayout";

interface KinTeamTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}

const teamAtoms = ({ environmentId, orgId }: KinTeamTarget) => ({
  peopleAtom: kinClient.people({ environmentId, input: { orgId } }),
  invitesAtom: kinClient.invites({ environmentId, input: { orgId } }),
});

async function refreshKinTeam(target: KinTeamTarget) {
  const { peopleAtom, invitesAtom } = teamAtoms(target);
  // A failed read keeps what is on screen; the page has its own retry.
  const quiet = { refresh: true, reportFailure: false } as const;
  await Promise.all([
    executeAtomQuery(appAtomRegistry, peopleAtom, quiet),
    executeAtomQuery(appAtomRegistry, invitesAtom, quiet),
  ]);
}

/** The people and unopened links, once both have been read; what was last read stays up. */
function useKinTeam(target: KinTeamTarget) {
  const { environmentId, orgId } = target;
  const { peopleAtom, invitesAtom } = teamAtoms(target);
  const people = useAtomValue(peopleAtom);
  const invites = useAtomValue(invitesAtom);
  const profiles = useKinProfiles(environmentId, orgId)?.pipe(
    AsyncResult.value,
    Option.getOrNull,
  )?.profiles;
  const host = useKinHostAt(environmentId);
  const orgs = host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null;
  const { personId } = kinFeedViewer(orgs, orgId);
  const viewer = useAtomValue(kinAccessAtom(connectionAtomRuntime, environmentId));
  const heldPeople = Option.getOrNull(AsyncResult.value(people));
  const heldInvites = Option.getOrNull(AsyncResult.value(invites));
  const list: KinTeamList | null =
    heldPeople === null || heldInvites === null
      ? null
      : {
          people: heldPeople.people,
          joined: heldPeople.joined,
          places: heldPeople.places,
          removed: heldPeople.removed,
          invites: heldInvites.invites,
          profiles,
        };
  const { workspaceName, inviterName } = kinTeamShareContext(orgs, orgId, list, personId);
  return {
    list,
    failed: list === null && (AsyncResult.isFailure(people) || AsyncResult.isFailure(invites)),
    ownerPersonId: personId,
    workspaceName,
    inviterName,
    viewer: viewer ?? "member",
    refresh: () => void refreshKinTeam(target),
  };
}

/** Who is on the team, whether each has joined, and the links that bring them in. */
export function KinTeamView(props: KinTeamTarget) {
  const gate = useKinGate(
    kinClient.inviteCreate.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate === null) return <KinTeamBody {...props} />;
  if (gate !== "loading")
    return <KinGateView gate={gate} refused={KIN_TEAM_ONLY_OWNER} label={KIN_TEAM_TITLE} />;
  return (
    <KinSettingsPage>
      <KinSettingsSection title={KIN_TEAM_PAGE.people}>
        <KinSettingsLoading rows={5} />
      </KinSettingsSection>
    </KinSettingsPage>
  );
}

function KinTeamBody(props: KinTeamTarget) {
  const { environmentId, orgId } = props;
  const team = useKinTeam(props);
  const createInvite = useAtomCommand(kinClient.inviteCreate, { reportFailure: false });
  const revokeInvite = useAtomCommand(kinClient.inviteCancel, { reportFailure: false });
  const removeAccess = useAtomCommand(kinClient.personRemoveAccess, { reportFailure: false });
  const setAccess = useAtomCommand(kinClient.personSetAccess, { reportFailure: false });
  const [edits, setEdits] = useState(KIN_TEAM_NO_EDITS);
  const [actions] = useState(() =>
    createKinTeamActions({
      orgId,
      createInvite: (input) => createInvite({ environmentId, input }),
      revokeInvite: (input) => revokeInvite({ environmentId, input }),
      removeAccess: (input) => removeAccess({ environmentId, input }),
      setAccess: (input) => setAccess({ environmentId, input }),
      update: setEdits,
      refresh: () => refreshKinTeam({ environmentId, orgId }),
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the team again when the owner returns to this window after sending a link, so "Joined" is current
  useEffect(() => {
    const reread = () => void refreshKinTeam({ environmentId, orgId });
    window.addEventListener("focus", reread);
    return () => window.removeEventListener("focus", reread);
  }, [environmentId, orgId]);
  // The link the host just made. Held here and nowhere else, and dropped when its dialog closes.
  const [made, setMade] = useState<KinInviteDialogState | null>(null);
  const [adding, setAdding] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [invitesOpen, setInvitesOpen] = useState(false);
  const [reachOpen, setReachOpen] = useState(false);
  const [query, setQuery] = useState("");
  const addRequested = useAtomValue(kinTeamAddRequestAtom);
  const mayRestrict = useAtomValue(kinClient.reachSet.permissionAtom(environmentId));
  const reach = useAtomValue(kinClient.reach({ environmentId, input: { orgId } }));
  const dialog: KinInviteDialogState | null =
    made ?? (adding || addRequested ? { stage: "name" } : null);
  const closeDialog = () => {
    setMade(null);
    setAdding(false);
    appAtomRegistry.set(kinTeamAddRequestAtom, false);
  };

  const { list } = team;
  const gt = useGT();
  const m = useMessages();
  const rows = list === null ? null : kinTeamView(list, edits, team.ownerPersonId, m);
  const open = kinTeammateAt(rows ?? [], openKey);
  const alone = rows !== null && rows.every((row) => row.state === "you");
  const grouped = kinTeamGroups(rows ?? []);
  const githubToConfirm = (personId: KinPersonId | null) =>
    list?.profiles?.some(
      (profile) =>
        profile.personId === personId &&
        profile.canEdit === true &&
        profile.githubLoginPending === true &&
        typeof profile.githubLogin === "string",
    ) === true;
  const teammateRow = (row: KinTeammate) => {
    const toConfirm = githubToConfirm(row.personId);
    return (
      <KinSettingsRow
        key={row.key}
        wrap={row.state === "you"}
        leading={<KinAvatar avatar={row.avatar} size="sm" />}
        title={row.name}
        detail={row.line === "" ? undefined : row.line}
        status={
          row.status === null && !toConfirm ? undefined : (
            <KinTeammateStatus status={row.status} githubToConfirm={toConfirm} />
          )
        }
        openLabel={KIN_TEAM_PAGE.open(row.name)}
        onOpen={() => {
          // Your own row is your profile; there is no access of yours to manage here.
          if (row.state === "you" && row.personId !== null)
            openKinProfile({ environmentId, orgId, personId: row.personId });
          else setOpenKey(row.key);
          // They may have joined since this was read; their page then opens as their own.
          if (row.personId === null) team.refresh();
        }}
      />
    );
  };
  // A long team gets a search; the list is already all here, so it filters in place.
  const searchable = grouped.people.length > KIN_TEAM_SEARCH_FROM;
  const shown = searchable ? kinTeamSearch(grouped.people, query) : grouped.people;
  const limits = Option.getOrNull(AsyncResult.value(reach))?.limits ?? null;
  const reachFailed = mayRestrict && limits === null && AsyncResult.isFailure(reach);
  const reachLimits = mayRestrict && limits !== null && limits.length > 0 ? limits : null;
  const inviteDialog =
    dialog === null || list === null ? null : (
      <KinInviteDialog
        state={dialog}
        environmentId={environmentId}
        actions={actions}
        list={list}
        edits={edits}
        workspaceName={team.workspaceName}
        inviterName={team.inviterName}
        onMade={(invite) => setMade({ stage: "link", invite })}
        onClose={closeDialog}
      />
    );
  if (open !== null)
    return (
      <KinSettingsSubpage title={open.name} backTo={KIN_TEAM_TITLE} onBack={() => setOpenKey(null)}>
        <KinTeammatePage
          teammate={open}
          environmentId={environmentId}
          orgId={orgId}
          actions={actions}
          viewer={team.viewer}
          problem={edits.problem}
          onMade={(invite) => {
            setOpenKey(null);
            setMade({ stage: "link", invite });
          }}
          onClose={() => setOpenKey(null)}
        />
        {inviteDialog}
      </KinSettingsSubpage>
    );
  return (
    <KinSettingsPage>
      <KinSettingsSection
        title={rows === null ? KIN_TEAM_PAGE.people : KIN_TEAM_LIST.heading(grouped.people.length)}
        {...(alone || rows === null
          ? {}
          : {
              action: (
                <div className="flex items-center gap-2">
                  {searchable ? (
                    <div className="w-48">
                      <Input
                        type="search"
                        size="sm"
                        aria-label={KIN_TEAM_LIST.search}
                        placeholder={KIN_TEAM_LIST.search}
                        value={query}
                        onChange={(event) => setQuery(event.currentTarget.value)}
                      />
                    </div>
                  ) : null}
                  <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
                    <PlusIcon />
                    {KIN_TEAM_ADD}
                  </Button>
                </div>
              ),
            })}
        problem={edits.problem}
      >
        {rows === null ? (
          team.failed ? (
            <KinSettingsLoadFailed onRetry={team.refresh}>
              {KIN_TEAM_PAGE.loadFailed}
            </KinSettingsLoadFailed>
          ) : (
            <KinSettingsLoading rows={5} />
          )
        ) : (
          <>
            {alone ? (
              // A new company: one thing to do, not a lone owner row.
              <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
                <p className="text-sm font-medium text-foreground">{GROUPS.aloneTitle}</p>
                <p className="max-w-sm text-pretty text-sm text-muted-foreground">
                  {GROUPS.aloneDetail}
                </p>
                <Button size="sm" className="mt-2" onClick={() => setAdding(true)}>
                  <PlusIcon />
                  {KIN_TEAM_ADD}
                </Button>
              </div>
            ) : shown.length === 0 ? (
              <KinSettingsEmpty>{KIN_TEAM_LIST.noMatch}</KinSettingsEmpty>
            ) : (
              shown.map(teammateRow)
            )}
          </>
        )}
      </KinSettingsSection>
      {/* An honest end for a long list, so nobody wonders whether more are below. */}
      {searchable ? (
        <p className="-mt-6 px-1 text-xs text-muted-foreground">
          {query.trim() === ""
            ? KIN_TEAM_LIST.everyone(grouped.people.length)
            : KIN_TEAM_LIST.matching(shown.length, grouped.people.length)}
        </p>
      ) : null}
      {grouped.invited.length === 0 ? null : (
        <KinSettingsFold
          title={GROUPS.invited}
          count={grouped.invited.length}
          open={invitesOpen}
          onOpenChange={setInvitesOpen}
          hideLabel={GROUPS.hideInvites}
        >
          {grouped.invited.map(teammateRow)}
        </KinSettingsFold>
      )}
      {reachLimits !== null ? (
        <KinSettingsFold
          title={gt`Messaging permissions`}
          count={reachLimits.length}
          open={reachOpen}
          onOpenChange={setReachOpen}
          hideLabel={gt`Hide`}
        >
          <div className="p-2">
            <KinReachList environmentId={environmentId} orgId={orgId} />
          </div>
        </KinSettingsFold>
      ) : reachFailed ? (
        <KinReachList environmentId={environmentId} orgId={orgId} />
      ) : null}
      {inviteDialog}
    </KinSettingsPage>
  );
}

/**
 * One teammate's own page inside Team: their profile and away, what they can do and see, their
 * Spaces, who they can message, their link and devices, and Remove access last.
 */
function KinTeammatePage(props: {
  readonly teammate: KinTeammate;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly actions: KinTeamActions;
  readonly viewer: KinPersonAccess;
  /** The team's last refused change, said here as on the list. */
  readonly problem: string | null;
  readonly onMade: (invite: KinMadeInvite) => void;
  readonly onClose: () => void;
}) {
  const { teammate, actions } = props;
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const mayManagePeople = useAtomValue(kinClient.inviteCreate.permissionAtom(props.environmentId));
  const offered = kinTeammateActions(teammate, props.viewer, mayManagePeople);
  const [kindAsked, setKindAsked] = useState<KinPeopleSetAccessInput["access"] | null>(null);
  const kind = kinTeammateKind(teammate);
  const m = useMessages();
  const kindDetail = KIN_ACCESS_CHOICES.find((choice) => choice.access === kind)?.detail;
  const kindCopy =
    kindAsked === null
      ? null
      : kinAccessChangeCopy(teammate.name, kindAsked, teammate.backAs !== null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const removal = kinRemoveAccessCopy(teammate.name);
  const personId = teammate.personId;
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const agentsLine = kinTeammateAgentsLine(teammate);
  const removable = offered.remove && personId !== null;

  const makeLink = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const made = await actions.makeLink({
      displayName: teammate.name,
      personId: teammate.personId,
      replaces: teammate.inviteId,
    });
    setBusy(false);
    if (made.ok) props.onMade(made.invite);
    else setProblem(made.problem);
  };

  return (
    // Their kind is on the Team row already; the line earns the top only when something is out.
    <KinSettingsPage {...(teammate.status === null ? {} : { purpose: teammate.detail })}>
      {personId === null ? null : (
        <KinSettingsSection>
          <KinSettingsRow
            leading={<KinAvatar avatar={teammate.avatar} size="sm" />}
            title={KIN_TEAMMATE_PAGE.profile}
            detail={teammate.roles === "" ? undefined : teammate.roles}
            openLabel={KIN_TEAMMATE_PAGE.openProfile(teammate.name)}
            onOpen={() => {
              props.onClose();
              openKinProfile({ ...target, personId });
            }}
          />
          <KinTeammateAway {...target} personId={personId} />
          {props.viewer === "owner" || props.viewer === "co_owner" ? (
            <KinTeammateGithubLogin {...target} personId={personId} />
          ) : null}
        </KinSettingsSection>
      )}
      {kinTeammateKindEditable(teammate, props.viewer) ? (
        <KinSettingsSection
          title={teammate.backAs === null ? KIN_TEAM_COPY.canDo : KIN_TEAM_COPY.canDoBack}
          description={kindDetail === undefined ? undefined : m(kindDetail)}
          problem={props.problem}
        >
          <KinSettingsRow
            title={KIN_TEAMMATE_PAGE.access}
            control={
              <KinSettingsChoice
                label={KIN_TEAMMATE_PAGE.access}
                value={kind === "owner" ? null : kind}
                disabled={busy}
                options={KIN_ACCESS_CHOICES.map((choice) => ({
                  value: choice.access,
                  label: m(choice.label),
                }))}
                onChange={setKindAsked}
              />
            }
          />
        </KinSettingsSection>
      ) : null}
      {teammate.places === null || personId === null ? null : (
        <KinTeammatePlaces {...target} places={teammate.places} personId={personId} />
      )}
      {teammate.places === null || personId === null || !ownerLevel ? null : (
        <EnginePersonSpaces target={target} person={personId} name={teammate.name} />
      )}
      {personId === null ? (
        <KinSettingsSection title={KIN_REACH_COPY.agentsTitle}>
          <KinSettingsEmpty>{KIN_REACH_COPY.notJoined(teammate.name)}</KinSettingsEmpty>
        </KinSettingsSection>
      ) : (
        <>
          {agentsLine === null ? null : (
            <KinSettingsSection title={KIN_REACH_COPY.agentsTitle}>
              <KinSettingsEmpty>{agentsLine}</KinSettingsEmpty>
            </KinSettingsSection>
          )}
          <KinPersonReach
            {...target}
            personId={personId}
            name={teammate.name}
            ownerLevel={agentsLine !== null}
            onOpenAgent={props.onClose}
          />
        </>
      )}
      {offered.link === null ? null : (
        <KinSettingsSection problem={problem}>
          <KinSettingsRow
            title={KIN_TEAMMATE_PAGE.link}
            wrap
            detail={offered.link.hint}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void makeLink()}
              >
                {offered.link.label}
              </Button>
            }
          />
        </KinSettingsSection>
      )}
      {removable && teammate.state === "joined" ? (
        <KinTeammateDevices {...target} personId={personId} />
      ) : null}
      {offered.cancel === null && !removable ? null : (
        <KinSettingsSection>
          {!removable || !ownerLevel ? null : (
            <EngineHeldRow target={target} person={personId} name={teammate.name} />
          )}
          {offered.cancel === null ? null : (
            <KinSettingsRow
              title={KIN_TEAMMATE_PAGE.unopened}
              wrap
              detail={KIN_TEAMMATE_PAGE.cancelDetail}
              control={
                <Button
                  size="sm"
                  variant="destructive-outline"
                  disabled={busy}
                  onClick={() => setCancelling(true)}
                >
                  {offered.cancel.label}
                </Button>
              }
            />
          )}
          {removable ? (
            <KinSettingsRow
              title={KIN_TEAMMATE_PAGE.removeTitle}
              wrap
              detail={KIN_TEAMMATE_PAGE.removeDetail}
              control={
                <Button
                  size="sm"
                  variant="destructive-outline"
                  disabled={busy}
                  onClick={() => setConfirming(true)}
                >
                  {KIN_TEAMMATE_PAGE.remove}
                </Button>
              }
            />
          ) : null}
        </KinSettingsSection>
      )}
      <KinConfirm
        ask={
          kindCopy === null
            ? null
            : { title: kindCopy.title, detail: kindCopy.detail, action: kindCopy.confirm }
        }
        onConfirm={() => {
          const access = kindAsked;
          if (teammate.personId === null || access === null) return;
          setBusy(true);
          void actions.setAccess(teammate.personId, access).finally(() => setBusy(false));
        }}
        onClose={() => setKindAsked(null)}
      />
      <KinConfirm
        ask={
          confirming
            ? {
                title: removal.title,
                detail: removal.detail,
                action: removal.confirm,
                destructive: true,
              }
            : null
        }
        onConfirm={() => {
          if (teammate.personId !== null) void actions.removeAccess(teammate.personId);
        }}
        onClose={() => setConfirming(false)}
      />
      {offered.cancel === null ? null : (
        <KinConfirm
          ask={
            cancelling
              ? {
                  title: offered.cancel.title,
                  detail: offered.cancel.detail,
                  action: offered.cancel.label,
                  cancel: offered.cancel.keep,
                  destructive: true,
                }
              : null
          }
          onConfirm={() => {
            if (teammate.inviteId === null) return;
            // Shown at once; the page says so if the host refuses.
            void actions.cancelInvite(teammate.inviteId);
            if (teammate.personId === null) props.onClose();
          }}
          onClose={() => setCancelling(false)}
        />
      )}
    </KinSettingsPage>
  );
}

type KinHandoverSwitch = (typeof KIN_HANDOVER_SWITCHES)[number]["thing"];

/**
 * What a teammate can see and do beside their Spaces: money docs and files
 * (`kin.people.setPlaces`), then each other owner's thing handed to them (`kin.handovers.*`). A shared mailbox shows only once given.
 */
function KinTeammatePlaces(props: {
  readonly places: KinPersonPlaces;
  readonly personId: KinPersonId;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const m = useMessages();
  const { places, personId, environmentId, orgId } = props;
  const maySetPlaces = useAtomValue(kinClient.personSetPlaces.permissionAtom(environmentId));
  const setPlaces = useAtomCommand(kinClient.personSetPlaces, { reportFailure: false });
  const give = useAtomCommand(kinClient.handoverGive, { reportFailure: false });
  const takeBack = useAtomCommand(kinClient.handoverTakeBack, { reportFailure: false });
  const team = Option.getOrNull(
    AsyncResult.value(useAtomValue(kinClient.people({ environmentId, input: { orgId } }))),
  );
  const held = (team?.handovers ?? []).filter((one) => one.personId === personId);
  const mailboxes = held.filter((one) => one.thing === "mailbox" && one.scope !== undefined);
  const connections = useKinMailboxNames(environmentId, orgId, mailboxes.length > 0);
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
        kinFailureText(squashAtomCommandFailure(result), KIN_TEAM_COPY.saveFailed, undefined, m),
      );
    await refreshKinTeam({ environmentId, orgId });
    setAsked((was) => {
      const rest = { ...was };
      delete rest[key];
      return rest;
    });
  };
  const place = (which: keyof KinPersonPlaceSwitches, on: boolean) =>
    flip(which, on, () => setPlaces({ environmentId, input: { orgId, personId, [which]: on } }));
  const hand = (thing: KinHandoverSwitch | "mailbox", on: boolean, scope?: string) =>
    flip(scope === undefined ? thing : `${thing}:${scope}`, on, () => {
      const input = { orgId, personId, thing, ...(scope === undefined ? {} : { scope }) };
      return on ? give({ environmentId, input }) : takeBack({ environmentId, input });
    });
  const row = (
    key: string,
    label: string,
    detail: string,
    on: boolean,
    change: (on: boolean) => void,
  ) => (
    <KinSettingsRow
      key={key}
      title={label}
      wrap
      detail={detail}
      control={
        <Switch
          aria-label={label}
          checked={asked[key] ?? on}
          disabled={asked[key] !== undefined}
          onCheckedChange={change}
        />
      }
    />
  );
  return (
    <KinSettingsSection
      title={maySetPlaces ? m(KIN_HANDOVER_COPY.title) : KIN_TEAM_COPY.canSee}
      description={maySetPlaces ? m(KIN_HANDOVER_COPY.description) : KIN_TEAM_COPY.sharedAlwaysLine}
      problem={problem}
    >
      {maySetPlaces ? (
        <>
          {KIN_PLACE_SWITCHES.map((entry) =>
            row(
              entry.place,
              m(entry.label),
              m(entry.detail),
              places[entry.place],
              (on) => void place(entry.place, on),
            ),
          )}
          {KIN_HANDOVER_SWITCHES.map((entry) =>
            row(
              entry.thing,
              m(entry.label),
              m(entry.detail),
              held.some((one) => one.thing === entry.thing),
              (on) => void hand(entry.thing, on),
            ),
          )}
          {mailboxes.map((one) =>
            row(
              `mailbox:${one.scope}`,
              m(KIN_HANDOVER_COPY.mailbox(connections?.get(one.scope ?? "") ?? one.scope ?? "")),
              m(KIN_HANDOVER_COPY.mailboxDetail),
              true,
              (on) => void hand("mailbox", on, one.scope),
            ),
          )}
        </>
      ) : (
        KIN_PLACE_SWITCHES.map((entry) => (
          <KinSettingsRow
            key={entry.place}
            title={m(entry.label)}
            wrap
            detail={m(entry.detail)}
            status={
              <KinSettingsStatus tone="quiet">
                {places[entry.place] ? KIN_BRIEFS.on : KIN_BRIEFS.off}
              </KinSettingsStatus>
            }
          />
        ))
      )}
    </KinSettingsSection>
  );
}

const kinNoConnectionsAtom = Atom.make(AsyncResult.initial<never, never>());

/** Shared mailboxes' names by connection id, read only when the teammate holds one. */
function useKinMailboxNames(environmentId: EnvironmentId, orgId: KinOrgId, wanted: boolean) {
  const result = useAtomValue(
    wanted ? kinClient.connections({ environmentId, input: { orgId } }) : kinNoConnectionsAtom,
  );
  const read = Option.getOrNull(AsyncResult.value(result));
  return read === null
    ? null
    : new Map(read.connections.map((one) => [one.connectionId as string, one.label]));
}

function useKinProfile(environmentId: EnvironmentId, orgId: KinOrgId, personId: KinPersonId) {
  const result = useKinProfiles(environmentId, orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  return held?.profiles.find((profile) => profile.personId === personId) ?? null;
}

function KinTeammateGithubLogin(props: KinTeamTarget & { readonly personId: KinPersonId }) {
  const profile = useKinProfile(props.environmentId, props.orgId, props.personId);
  if (profile?.canEdit !== true) return null;
  return <KinGithubLoginRow {...props} profile={profile} mine={false} editable confirmPending />;
}

/** Their Away row, beside their profile on the teammate's own page. */
function KinTeammateAway(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
}) {
  const profile = useKinProfile(props.environmentId, props.orgId, props.personId);
  if (profile === null) return null;
  return (
    <KinAwayRow
      environmentId={props.environmentId}
      orgId={props.orgId}
      profile={profile}
      mine={false}
      mayEdit={profile.canEdit === true}
    />
  );
}
