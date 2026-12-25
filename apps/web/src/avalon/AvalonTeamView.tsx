import { useGT, useMessages } from "gt-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  AVALON_TEAM_LIST,
  AVALON_TEAM_SEARCH_FROM,
  avalonTeamSearch,
  AVALON_TEAM_ADD,
  AVALON_TEAM_PAGE,
  AVALON_TEAMMATE_PAGE,
  AVALON_TEAM_NO_EDITS,
  AVALON_TEAM_ONLY_OWNER,
  AVALON_TEAM_TITLE,
  createAvalonTeamActions,
  avalonRemoveAccessCopy,
  avalonTeamShareContext,
  avalonTeamView,
  avalonTeammateAt,
  AVALON_ACCESS_CHOICES,
  AVALON_HANDOVER_COPY,
  AVALON_HANDOVER_SWITCHES,
  AVALON_PLACE_SWITCHES,
  avalonAccessChangeCopy,
  avalonTeammateActions,
  avalonTeammateAgentsLine,
  avalonTeammateKind,
  avalonTeammateKindEditable,
  type AvalonMadeInvite,
  type AvalonTeamActions,
  type AvalonTeamList,
  type AvalonTeammate,
  AVALON_TEAM_COPY,
  AVALON_TEAM_GROUPS as GROUPS,
  avalonTeamGroups,
} from "@t3tools/client-runtime/avalon/avalonTeam";
import {
  type AtomCommandResult,
  executeAtomQuery,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import type {
  EnvironmentId,
  AvalonOrgId,
  AvalonPeopleSetAccessInput,
  AvalonPersonAccess,
  AvalonPersonId,
  AvalonPersonPlaceSwitches,
  AvalonPersonPlaces,
} from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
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
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonTeammateDevices } from "./AvalonDevices";
import { AvalonGithubLoginRow, AvalonTeammateStatus } from "./AvalonGithubLogin";
import { AvalonInviteDialog, type AvalonInviteDialogState } from "./AvalonInviteDialog";
import { AvalonAwayRow } from "./AvalonAway";
import { AvalonConfirm } from "./AvalonConfirm";
import { useAvalonProfiles } from "./avalonPictures";
import { AVALON_BRIEFS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonClient } from "./avalonClient";
import { avalonSettingsAtIn, useAvalonSettingsSubpage } from "./avalonSettingsAddress";
import { avalonTeamAddRequestAtom } from "./avalonTeamForm";
import { openAvalonProfile } from "./avalonProfileState";
import { AvalonPersonReach, AvalonReachList } from "./AvalonReach";
import { AVALON_REACH_COPY } from "@t3tools/client-runtime/avalon/avalonReach";
import { EngineHeldRow } from "./engine/EngineMany";
import { EnginePersonSpaces } from "./engine/EnginePersonSpaces";
import { useAvalonHostAt } from "./useAvalonHost";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useAvalonGate } from "./useAvalonHost";
import { AvalonGateView } from "./AvalonWorkParts";
import { AvalonSettingsChoice } from "./settings/AvalonSettingsControls";
import { AvalonSettingsSubpage } from "./settings/AvalonSettingsSubpage";
import {
  AvalonSettingsEmpty,
  AvalonSettingsFold,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";

interface AvalonTeamTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

const teamAtoms = ({ environmentId, orgId }: AvalonTeamTarget) => ({
  peopleAtom: avalonClient.people({ environmentId, input: { orgId } }),
  invitesAtom: avalonClient.invites({ environmentId, input: { orgId } }),
});

async function refreshAvalonTeam(target: AvalonTeamTarget) {
  const { peopleAtom, invitesAtom } = teamAtoms(target);
  // A failed read keeps what is on screen; the page has its own retry.
  const quiet = { refresh: true, reportFailure: false } as const;
  await Promise.all([
    executeAtomQuery(appAtomRegistry, peopleAtom, quiet),
    executeAtomQuery(appAtomRegistry, invitesAtom, quiet),
  ]);
}

/** The people and unopened links, once both have been read; what was last read stays up. */
function useAvalonTeam(target: AvalonTeamTarget) {
  const { environmentId, orgId } = target;
  const { peopleAtom, invitesAtom } = teamAtoms(target);
  const people = useAtomValue(peopleAtom);
  const invites = useAtomValue(invitesAtom);
  const profiles = useAvalonProfiles(environmentId, orgId)?.pipe(
    AsyncResult.value,
    Option.getOrNull,
  )?.profiles;
  const host = useAvalonHostAt(environmentId);
  const orgs = host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null;
  const { personId } = avalonFeedViewer(orgs, orgId);
  const viewer = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  const heldPeople = Option.getOrNull(AsyncResult.value(people));
  const heldInvites = Option.getOrNull(AsyncResult.value(invites));
  const list: AvalonTeamList | null =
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
  const { workspaceName, inviterName } = avalonTeamShareContext(orgs, orgId, list, personId);
  return {
    list,
    failed: list === null && (AsyncResult.isFailure(people) || AsyncResult.isFailure(invites)),
    ownerPersonId: personId,
    workspaceName,
    inviterName,
    viewer: viewer ?? "member",
    refresh: () => void refreshAvalonTeam(target),
  };
}

/** Who is on the team, whether each has joined, and the links that bring them in. */
export function AvalonTeamView(props: AvalonTeamTarget) {
  const gate = useAvalonGate(
    avalonClient.inviteCreate.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate === null) return <AvalonTeamBody {...props} />;
  if (gate !== "loading")
    return (
      <AvalonGateView gate={gate} refused={AVALON_TEAM_ONLY_OWNER} label={AVALON_TEAM_TITLE} />
    );
  return (
    <AvalonSettingsPage>
      <AvalonSettingsSection title={AVALON_TEAM_PAGE.people}>
        <AvalonSettingsLoading rows={5} />
      </AvalonSettingsSection>
    </AvalonSettingsPage>
  );
}

function AvalonTeamBody(props: AvalonTeamTarget) {
  const { environmentId, orgId } = props;
  const team = useAvalonTeam(props);
  const createInvite = useAtomCommand(avalonClient.inviteCreate, { reportFailure: false });
  const revokeInvite = useAtomCommand(avalonClient.inviteCancel, { reportFailure: false });
  const removeAccess = useAtomCommand(avalonClient.personRemoveAccess, { reportFailure: false });
  const setAccess = useAtomCommand(avalonClient.personSetAccess, { reportFailure: false });
  const [edits, setEdits] = useState(AVALON_TEAM_NO_EDITS);
  const [actions] = useState(() =>
    createAvalonTeamActions({
      orgId,
      createInvite: (input) => createInvite({ environmentId, input }),
      revokeInvite: (input) => revokeInvite({ environmentId, input }),
      removeAccess: (input) => removeAccess({ environmentId, input }),
      setAccess: (input) => setAccess({ environmentId, input }),
      update: setEdits,
      refresh: () => refreshAvalonTeam({ environmentId, orgId }),
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the team again when the owner returns to this window after sending a link, so "Joined" is current
  useEffect(() => {
    const reread = () => void refreshAvalonTeam({ environmentId, orgId });
    window.addEventListener("focus", reread);
    return () => window.removeEventListener("focus", reread);
  }, [environmentId, orgId]);
  // The link the host just made. Held here and nowhere else, and dropped when its dialog closes.
  const [made, setMade] = useState<AvalonInviteDialogState | null>(null);
  const [adding, setAdding] = useState(false);
  const subpage = useAvalonSettingsSubpage();
  const [invitesOpen, setInvitesOpen] = useState(false);
  const [reachOpen, setReachOpen] = useState(false);
  // A search for who can message finds every restriction, or that there are none, unfolded. As the
  // address said on arrival: the landing takes `at` away at the first scroll or click.
  const sought = useLocation({
    select: (location) => avalonSettingsAtIn(location.searchStr) === "avalon-who-can-message",
  });
  const [reachSought] = useState(sought);
  const [query, setQuery] = useState("");
  const addRequested = useAtomValue(avalonTeamAddRequestAtom);
  const mayRestrict = useAtomValue(avalonClient.reachSet.permissionAtom(environmentId));
  const reach = useAtomValue(avalonClient.reach({ environmentId, input: { orgId } }));
  const dialog: AvalonInviteDialogState | null =
    made ?? (adding || addRequested ? { stage: "name" } : null);
  const closeDialog = () => {
    setMade(null);
    setAdding(false);
    appAtomRegistry.set(avalonTeamAddRequestAtom, false);
  };

  const { list } = team;
  const gt = useGT();
  const m = useMessages();
  const rows = list === null ? null : avalonTeamView(list, edits, team.ownerPersonId, m);
  const named = avalonTeammateAt(rows ?? [], subpage.open === "" ? null : subpage.open);
  // Your own row is your profile; there is no access of yours to manage here.
  const open = named?.state === "you" ? null : named;
  const alone = rows !== null && rows.every((row) => row.state === "you");
  const grouped = avalonTeamGroups(rows ?? []);
  const githubToConfirm = (personId: AvalonPersonId | null) =>
    list?.profiles?.some(
      (profile) =>
        profile.personId === personId &&
        profile.canEdit === true &&
        profile.githubLoginPending === true &&
        typeof profile.githubLogin === "string",
    ) === true;
  const teammateRow = (row: AvalonTeammate) => {
    const toConfirm = githubToConfirm(row.personId);
    return (
      <AvalonSettingsRow
        key={row.key}
        wrap={row.state === "you"}
        leading={<AvalonAvatar avatar={row.avatar} size="sm" />}
        title={row.name}
        detail={row.line === "" ? undefined : row.line}
        status={
          row.status === null && !toConfirm ? undefined : (
            <AvalonTeammateStatus status={row.status} githubToConfirm={toConfirm} />
          )
        }
        openLabel={AVALON_TEAM_PAGE.open(row.name)}
        onOpen={() => {
          if (row.state === "you" && row.personId !== null)
            openAvalonProfile({ environmentId, orgId, personId: row.personId });
          else subpage.enter(row.key);
          // They may have joined since this was read; their page then opens as their own.
          if (row.personId === null) team.refresh();
        }}
      />
    );
  };
  // A long team gets a search; the list is already all here, so it filters in place.
  const searchable = grouped.people.length > AVALON_TEAM_SEARCH_FROM;
  const shown = searchable ? avalonTeamSearch(grouped.people, query) : grouped.people;
  const limits = Option.getOrNull(AsyncResult.value(reach))?.limits ?? null;
  const reachFailed = mayRestrict && limits === null && AsyncResult.isFailure(reach);
  const reachLimits = mayRestrict && limits !== null && limits.length > 0 ? limits : null;
  const inviteDialog =
    dialog === null || list === null ? null : (
      <AvalonInviteDialog
        state={dialog}
        environmentId={environmentId}
        orgId={orgId}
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
      <AvalonSettingsSubpage
        title={open.name}
        backTo={AVALON_TEAM_TITLE}
        onBack={() => subpage.leave()}
      >
        <AvalonTeammatePage
          teammate={open}
          environmentId={environmentId}
          orgId={orgId}
          actions={actions}
          viewer={team.viewer}
          problem={edits.problem}
          onMade={(invite) => {
            subpage.leave();
            setMade({ stage: "link", invite });
          }}
          onClose={() => subpage.leave()}
        />
        {inviteDialog}
      </AvalonSettingsSubpage>
    );
  return (
    <AvalonSettingsPage>
      <AvalonSettingsSection
        title={
          rows === null ? AVALON_TEAM_PAGE.people : AVALON_TEAM_LIST.heading(grouped.people.length)
        }
        searchId="avalon-invite"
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
                        aria-label={AVALON_TEAM_LIST.search}
                        placeholder={AVALON_TEAM_LIST.search}
                        value={query}
                        onChange={(event) => setQuery(event.currentTarget.value)}
                      />
                    </div>
                  ) : null}
                  <Button size="xs" variant="outline" onClick={() => setAdding(true)}>
                    <PlusIcon />
                    {AVALON_TEAM_ADD}
                  </Button>
                </div>
              ),
            })}
        problem={edits.problem}
      >
        {rows === null ? (
          team.failed ? (
            <AvalonSettingsLoadFailed onRetry={team.refresh}>
              {AVALON_TEAM_PAGE.loadFailed}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsLoading rows={5} />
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
                  {AVALON_TEAM_ADD}
                </Button>
              </div>
            ) : shown.length === 0 ? (
              <AvalonSettingsEmpty>{AVALON_TEAM_LIST.noMatch}</AvalonSettingsEmpty>
            ) : (
              shown.map(teammateRow)
            )}
          </>
        )}
      </AvalonSettingsSection>
      {/* An honest end for a long list, so nobody wonders whether more are below. */}
      {searchable ? (
        <p className="-mt-6 px-1 text-xs text-muted-foreground">
          {query.trim() === ""
            ? AVALON_TEAM_LIST.everyone(grouped.people.length)
            : AVALON_TEAM_LIST.matching(shown.length, grouped.people.length)}
        </p>
      ) : null}
      {grouped.invited.length === 0 ? null : (
        <AvalonSettingsFold
          title={GROUPS.invited}
          count={grouped.invited.length}
          open={invitesOpen}
          onOpenChange={setInvitesOpen}
          hideLabel={GROUPS.hideInvites}
        >
          {grouped.invited.map(teammateRow)}
        </AvalonSettingsFold>
      )}
      {reachSought || reachFailed ? (
        <AvalonReachList environmentId={environmentId} orgId={orgId} />
      ) : reachLimits !== null ? (
        <AvalonSettingsFold
          title={gt`Messaging permissions`}
          count={reachLimits.length}
          open={reachOpen}
          onOpenChange={setReachOpen}
          hideLabel={gt`Hide`}
        >
          <div className="p-2">
            <AvalonReachList environmentId={environmentId} orgId={orgId} />
          </div>
        </AvalonSettingsFold>
      ) : null}
      {inviteDialog}
    </AvalonSettingsPage>
  );
}

/**
 * One teammate's own page inside Team: their profile and away, what they can do and see, their
 * Spaces, who they can message, their link and devices, and Remove access last.
 */
function AvalonTeammatePage(props: {
  readonly teammate: AvalonTeammate;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly actions: AvalonTeamActions;
  readonly viewer: AvalonPersonAccess;
  /** The team's last refused change, said here as on the list. */
  readonly problem: string | null;
  readonly onMade: (invite: AvalonMadeInvite) => void;
  readonly onClose: () => void;
}) {
  const { teammate, actions } = props;
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const mayManagePeople = useAtomValue(
    avalonClient.inviteCreate.permissionAtom(props.environmentId),
  );
  const offered = avalonTeammateActions(teammate, props.viewer, mayManagePeople);
  const [kindAsked, setKindAsked] = useState<AvalonPeopleSetAccessInput["access"] | null>(null);
  const kind = avalonTeammateKind(teammate);
  const m = useMessages();
  const kindDetail = AVALON_ACCESS_CHOICES.find((choice) => choice.access === kind)?.detail;
  const kindCopy =
    kindAsked === null
      ? null
      : avalonAccessChangeCopy(teammate.name, kindAsked, teammate.backAs !== null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const removal = avalonRemoveAccessCopy(teammate.name);
  const personId = teammate.personId;
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const agentsLine = avalonTeammateAgentsLine(teammate);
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
    <AvalonSettingsPage {...(teammate.status === null ? {} : { purpose: teammate.detail })}>
      {personId === null ? null : (
        <AvalonSettingsSection>
          <AvalonSettingsRow
            leading={<AvalonAvatar avatar={teammate.avatar} size="sm" />}
            title={AVALON_TEAMMATE_PAGE.profile}
            detail={teammate.roles === "" ? undefined : teammate.roles}
            openLabel={AVALON_TEAMMATE_PAGE.openProfile(teammate.name)}
            onOpen={() => {
              props.onClose();
              openAvalonProfile({ ...target, personId });
            }}
          />
          <AvalonTeammateAway {...target} personId={personId} />
          {props.viewer === "owner" || props.viewer === "co_owner" ? (
            <AvalonTeammateGithubLogin {...target} personId={personId} />
          ) : null}
        </AvalonSettingsSection>
      )}
      {avalonTeammateKindEditable(teammate, props.viewer) ? (
        <AvalonSettingsSection
          title={teammate.backAs === null ? AVALON_TEAM_COPY.canDo : AVALON_TEAM_COPY.canDoBack}
          description={kindDetail === undefined ? undefined : m(kindDetail)}
          problem={props.problem}
        >
          <AvalonSettingsRow
            title={AVALON_TEAMMATE_PAGE.access}
            control={
              <AvalonSettingsChoice
                label={AVALON_TEAMMATE_PAGE.access}
                value={kind === "owner" ? null : kind}
                disabled={busy}
                options={AVALON_ACCESS_CHOICES.map((choice) => ({
                  value: choice.access,
                  label: m(choice.label),
                }))}
                onChange={setKindAsked}
              />
            }
          />
        </AvalonSettingsSection>
      ) : null}
      {teammate.places === null || personId === null ? null : (
        <AvalonTeammatePlaces {...target} places={teammate.places} personId={personId} />
      )}
      {teammate.places === null || personId === null || !ownerLevel ? null : (
        <EnginePersonSpaces target={target} person={personId} name={teammate.name} />
      )}
      {personId === null ? (
        <AvalonSettingsSection title={AVALON_REACH_COPY.agentsTitle}>
          <AvalonSettingsEmpty>{AVALON_REACH_COPY.notJoined(teammate.name)}</AvalonSettingsEmpty>
        </AvalonSettingsSection>
      ) : (
        <>
          {agentsLine === null ? null : (
            <AvalonSettingsSection title={AVALON_REACH_COPY.agentsTitle}>
              <AvalonSettingsEmpty>{agentsLine}</AvalonSettingsEmpty>
            </AvalonSettingsSection>
          )}
          <AvalonPersonReach
            {...target}
            personId={personId}
            name={teammate.name}
            ownerLevel={agentsLine !== null}
            onOpenAgent={props.onClose}
          />
        </>
      )}
      {offered.link === null ? null : (
        <AvalonSettingsSection problem={problem}>
          <AvalonSettingsRow
            title={AVALON_TEAMMATE_PAGE.link}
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
        </AvalonSettingsSection>
      )}
      {removable && teammate.state === "joined" ? (
        <AvalonTeammateDevices {...target} personId={personId} />
      ) : null}
      {offered.cancel === null && !removable ? null : (
        <AvalonSettingsSection>
          {!removable || !ownerLevel ? null : (
            <EngineHeldRow target={target} person={personId} name={teammate.name} />
          )}
          {offered.cancel === null ? null : (
            <AvalonSettingsRow
              title={AVALON_TEAMMATE_PAGE.unopened}
              wrap
              detail={AVALON_TEAMMATE_PAGE.cancelDetail}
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
            <AvalonSettingsRow
              title={AVALON_TEAMMATE_PAGE.removeTitle}
              wrap
              detail={AVALON_TEAMMATE_PAGE.removeDetail}
              control={
                <Button
                  size="sm"
                  variant="destructive-outline"
                  disabled={busy}
                  onClick={() => setConfirming(true)}
                >
                  {AVALON_TEAMMATE_PAGE.remove}
                </Button>
              }
            />
          ) : null}
        </AvalonSettingsSection>
      )}
      <AvalonConfirm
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
      <AvalonConfirm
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
        <AvalonConfirm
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
    </AvalonSettingsPage>
  );
}

type AvalonHandoverSwitch = (typeof AVALON_HANDOVER_SWITCHES)[number]["thing"];

/**
 * What a teammate can see and do beside their Spaces: money docs and files
 * (`avalon.people.setPlaces`), then each other owner's thing handed to them (`avalon.handovers.*`). A shared mailbox shows only once given.
 */
function AvalonTeammatePlaces(props: {
  readonly places: AvalonPersonPlaces;
  readonly personId: AvalonPersonId;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const m = useMessages();
  const { places, personId, environmentId, orgId } = props;
  const maySetPlaces = useAtomValue(avalonClient.personSetPlaces.permissionAtom(environmentId));
  const setPlaces = useAtomCommand(avalonClient.personSetPlaces, { reportFailure: false });
  const give = useAtomCommand(avalonClient.handoverGive, { reportFailure: false });
  const takeBack = useAtomCommand(avalonClient.handoverTakeBack, { reportFailure: false });
  const team = Option.getOrNull(
    AsyncResult.value(useAtomValue(avalonClient.people({ environmentId, input: { orgId } }))),
  );
  const held = (team?.handovers ?? []).filter((one) => one.personId === personId);
  const mailboxes = held.filter((one) => one.thing === "mailbox" && one.scope !== undefined);
  const connections = useAvalonMailboxNames(environmentId, orgId, mailboxes.length > 0);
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
    await refreshAvalonTeam({ environmentId, orgId });
    setAsked((was) => {
      const rest = { ...was };
      delete rest[key];
      return rest;
    });
  };
  const place = (which: keyof AvalonPersonPlaceSwitches, on: boolean) =>
    flip(which, on, () => setPlaces({ environmentId, input: { orgId, personId, [which]: on } }));
  const hand = (thing: AvalonHandoverSwitch | "mailbox", on: boolean, scope?: string) =>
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
    <AvalonSettingsRow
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
    <AvalonSettingsSection
      title={maySetPlaces ? m(AVALON_HANDOVER_COPY.title) : AVALON_TEAM_COPY.canSee}
      description={
        maySetPlaces ? m(AVALON_HANDOVER_COPY.description) : AVALON_TEAM_COPY.sharedAlwaysLine
      }
      problem={problem}
    >
      {maySetPlaces ? (
        <>
          {AVALON_PLACE_SWITCHES.map((entry) =>
            row(
              entry.place,
              m(entry.label),
              m(entry.detail),
              places[entry.place],
              (on) => void place(entry.place, on),
            ),
          )}
          {AVALON_HANDOVER_SWITCHES.map((entry) =>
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
              m(AVALON_HANDOVER_COPY.mailbox(connections?.get(one.scope ?? "") ?? one.scope ?? "")),
              m(AVALON_HANDOVER_COPY.mailboxDetail),
              true,
              (on) => void hand("mailbox", on, one.scope),
            ),
          )}
        </>
      ) : (
        AVALON_PLACE_SWITCHES.map((entry) => (
          <AvalonSettingsRow
            key={entry.place}
            title={m(entry.label)}
            wrap
            detail={m(entry.detail)}
            status={
              <AvalonSettingsStatus tone="quiet">
                {places[entry.place] ? AVALON_BRIEFS.on : AVALON_BRIEFS.off}
              </AvalonSettingsStatus>
            }
          />
        ))
      )}
    </AvalonSettingsSection>
  );
}

const avalonNoConnectionsAtom = Atom.make(AsyncResult.initial<never, never>());

/** Shared mailboxes' names by connection id, read only when the teammate holds one. */
function useAvalonMailboxNames(environmentId: EnvironmentId, orgId: AvalonOrgId, wanted: boolean) {
  const result = useAtomValue(
    wanted
      ? avalonClient.connections({ environmentId, input: { orgId } })
      : avalonNoConnectionsAtom,
  );
  const read = Option.getOrNull(AsyncResult.value(result));
  return read === null
    ? null
    : new Map(read.connections.map((one) => [one.connectionId as string, one.label]));
}

function useAvalonProfile(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const result = useAvalonProfiles(environmentId, orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  return held?.profiles.find((profile) => profile.personId === personId) ?? null;
}

function AvalonTeammateGithubLogin(
  props: AvalonTeamTarget & { readonly personId: AvalonPersonId },
) {
  const profile = useAvalonProfile(props.environmentId, props.orgId, props.personId);
  if (profile?.canEdit !== true) return null;
  return <AvalonGithubLoginRow {...props} profile={profile} mine={false} editable confirmPending />;
}

/** Their Away row, beside their profile on the teammate's own page. */
function AvalonTeammateAway(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
}) {
  const profile = useAvalonProfile(props.environmentId, props.orgId, props.personId);
  if (profile === null) return null;
  return (
    <AvalonAwayRow
      environmentId={props.environmentId}
      orgId={props.orgId}
      profile={profile}
      mine={false}
      mayEdit={profile.canEdit === true}
    />
  );
}
