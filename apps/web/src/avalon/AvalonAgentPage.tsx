import { useAvalonChatCaps } from "@t3tools/client-runtime/avalon/react/avalonLevelHooks";
import { avalonHookApp } from "./avalonHookApp";
import { useGT, useMessages } from "gt-react";
import { AvalonWait } from "./AvalonWait";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_AGENT_CHANGES,
  AVALON_AGENT_PAGE,
  avalonAgentChangeLine,
  avalonAgentChangeOffer,
  avalonAgentModelLine,
  avalonAgentPageCan,
  avalonAgentRewriteStarter,
  avalonAgentUsageLine,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  avalonRestoreCopy,
  avalonRetiredWhen,
} from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonDocMarkdown } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  avalonCheckInLine,
  avalonCheckInName,
} from "@t3tools/client-runtime/avalon/avalonCheckIns";
import {
  avalonAgentArea,
  avalonAgentInHand,
  avalonLeadModelName,
  AVALON_AGENT_CHAT_PRIVACY,
  avalonLeadTrackingDetail,
  avalonProviderLimitLine,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { AVALON_SETTINGS_PAGE_TITLES } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AvalonOrgId, type AvalonAgentId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonAgentChange,
  AvalonAgentPage,
  AvalonLeadProfile,
} from "@t3tools/contracts/avalonLead";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { Link, useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { BrainIcon, ChevronRightIcon, PencilIcon } from "lucide-react";
import { useContext, useId, useRef, useState } from "react";

import { AvalonMarkdown } from "./AvalonMarkdown";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { connectionAtomRuntime } from "../connection/runtime";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonRestoreAgent, AvalonRetireAgent } from "./AvalonAgentRetire";
import { AvalonAgentModelPicker } from "./AvalonAgentModelPicker";
import { useAvalonAgentModels } from "./useAvalonAgentModels";
import { AvalonAvatar } from "./AvalonAvatar";
import { prefillAvalonDraft } from "./avalonDraft";
import { openAvalonSettingsInstead, openAvalonSettingsOver } from "./avalonSettingsAddress";
import { avalonClient, refreshAvalonAgents } from "./avalonClient";
import { AvalonAgentLook, AvalonAgentSection, AvalonAgentText } from "./AvalonLeadAccess";
import { AvalonAgentInstructions } from "./AvalonAgentInstructions";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { AvalonAgentReach } from "./AvalonReach";
import { useAvalonModalCloseGuardHost } from "./AvalonRouteModalGuard";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";
import { avalonChatRecordPlace } from "./avalonPlaces";
import { AVALON_FILES_PATH } from "./avalonPlaceSearch";
import type { AvalonAgentPageTarget } from "./avalonAgentPageLink";
import { AvalonLoadFailed } from "./AvalonWorkParts";
import {
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";
import { AvalonSettingsSubpage } from "./settings/AvalonSettingsSubpage";
import { avalonHostKeptTarget, useAvalonHost, useAvalonWorkingAgents } from "./useAvalonHost";
import { useAvalonWorkDirectory } from "./useAvalonWork";
import { useNowMinuteMs } from "./useAvalonClock";
import { Skeleton } from "../components/ui/skeleton";

type AvalonAgentOpenSettings = (
  section: "connections" | "memory" | "providers" | "team",
  find?: string,
) => void;

const agentSubtitle = (lead: AvalonLeadProfile, working: boolean) =>
  [avalonAgentArea(lead), working ? "Working now" : null]
    .filter((part) => part !== null)
    .join(" · ") || null;

/** Who the viewer is to an agent's page; the host decides again on every read and write. */
function useAvalonAgentPageCan(environmentId: EnvironmentId) {
  const manages = useAtomValue(avalonClient.leadUpdate.permissionAtom(environmentId));
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  return avalonAgentPageCan({
    access: manages
      ? me?.access === "co_owner"
        ? "co_owner"
        : "owner"
      : me === null
        ? undefined
        : (me.access ?? null),
  });
}

/** Mounted once on Avalon's page, like the lead form. */
export function AvalonAgentPageHost() {
  const { agent } = useSearch({ from: "/_chat/avalon" });
  const params = useParams({ strict: false });
  // The bare Chats screen names no place: the link opens on this Avalon's own host, as the nav does.
  const host = avalonHostKeptTarget(useAvalonHost());
  const environmentId = params.environmentId ?? host?.environmentId;
  const orgId = params.orgId ?? host?.orgId;
  if (agent === undefined || environmentId === undefined || orgId === undefined) return null;
  const target = {
    environmentId: environmentId as EnvironmentId,
    orgId: AvalonOrgId.make(orgId),
    agentId: agent,
  };
  return <AvalonAgentSheet key={`${environmentId}:${orgId}:${agent}`} target={target} />;
}

/**
 * An agent's page within Settings › Agents. What it links to pushes over it, so Back returns here;
 * nothing has to close first.
 */
export function AvalonAgentSettingsPage(props: {
  readonly target: AvalonAgentPageTarget;
  readonly name: string;
  readonly activeAgents: number;
  readonly onBack: () => void;
}) {
  const { history } = useRouter();
  const m = useMessages();
  return (
    <AvalonSettingsSubpage
      title={props.name}
      backTo={m(AVALON_SETTINGS_PAGE_TITLES.agents)}
      onBack={props.onBack}
    >
      <AvalonSettingsPage>
        <AvalonAgentLook value="settings">
          <AvalonAgentDetails
            {...props.target}
            activeAgents={props.activeAgents}
            onClose={(then) => then?.()}
            onOpenSettings={(section, find) =>
              openAvalonSettingsOver(history, section, find, props.name)
            }
          />
        </AvalonAgentLook>
      </AvalonSettingsPage>
    </AvalonSettingsSubpage>
  );
}

function AvalonAgentSheet(props: { readonly target: AvalonAgentPageTarget }) {
  const m = useMessages();
  const { environmentId, orgId, agentId } = props.target;
  const navigate = useNavigate();
  const router = useRouter();
  const closePage = () =>
    void navigate({ to: ".", search: ({ agent: _closed, ...rest }) => rest, replace: true });
  const popup = useRef<HTMLDivElement>(null);
  const guard = useAvalonModalCloseGuardHost(popup, closePage);
  const can = useAvalonAgentPageCan(environmentId);
  const working = useAvalonWorkingAgents(environmentId, orgId);
  const leads = Option.getOrNull(
    AsyncResult.value(useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }))),
  );
  const own = leads?.leads.find((lead) => lead.agentId === agentId);
  const contact = leads?.contacts?.find((one) => one.agentId === agentId);
  const name = own?.name ?? contact?.name ?? "Agent";
  const subtitle = own === undefined ? null : agentSubtitle(own, working.has(agentId));
  return (
    <Sheet
      open
      onOpenChange={(open, details) => {
        if (!open && !guard.holds(details)) closePage();
      }}
    >
      <SheetPopup ref={popup} side="right">
        <SheetHeader>
          <div className="flex items-center gap-3 pe-8">
            <AvalonAvatar avatar={avalonAgentAvatar(agentId)} />
            <div className="flex min-w-0 flex-col">
              <SheetTitle>{name}</SheetTitle>
              {subtitle === null ? null : <SheetDescription>{subtitle}</SheetDescription>}
            </div>
          </div>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5">
          {can.card === "full" ? (
            guard.provide(
              <AvalonAgentDetails
                environmentId={environmentId}
                orgId={orgId}
                agentId={agentId}
                activeAgents={
                  (leads?.leads ?? []).filter((lead) => lead.retired === undefined).length
                }
                onClose={guard.close}
                onOpenSettings={(section, find) =>
                  openAvalonSettingsInstead(router.history, section, "agent", find)
                }
              />,
            )
          ) : can.card === "unknown" ? (
            <AvalonWait
              className="flex flex-col gap-2"
              role="status"
              aria-label={`Loading ${name}`}
            >
              <Skeleton className="h-3.5 w-3/5" />
              <Skeleton className="h-3.5 w-2/5" />
            </AvalonWait>
          ) : contact === undefined ? (
            <p className="text-sm text-muted-foreground">{AVALON_AGENT_PAGE.ownerLevelOnly}</p>
          ) : (
            <AvalonAgentSection title="About">
              <p className="whitespace-pre-line text-sm text-foreground">
                {contact.intro.trim() === ""
                  ? `Message ${contact.name} here like a colleague.`
                  : contact.intro}
              </p>
              <p className="text-xs text-muted-foreground">{m(AVALON_AGENT_CHAT_PRIVACY)}</p>
              <Button
                size="sm"
                variant="outline"
                className="self-start"
                render={
                  <Link
                    to="/avalon/$environmentId/$orgId/$chatId"
                    params={{ environmentId, orgId, chatId: contact.chatId }}
                  />
                }
                onClick={closePage}
              >
                Message {contact.name}
              </Button>
            </AvalonAgentSection>
          )}
          {can.card !== "full" && contact !== undefined ? (
            <AvalonAgentInstructions
              environmentId={environmentId}
              orgId={orgId}
              agentId={agentId}
              name={contact.name}
            />
          ) : null}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

/**
 * Everything owner-level people see and change about one agent, read from the host's page, in
 * three tiers: Pause, Edit and the viewer's mute on top; what it is for and their instructions;
 * then one Advanced fold for its character, check-ins, reach, playbooks and changes.
 */
export function AvalonAgentDetails(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly activeAgents: number;
  /** Closes this agent's details, once the person agrees to lose what they typed, then goes on. */
  readonly onClose: (then?: () => void) => void;
  /** Avalon's Settings dialog on a section, in place of this agent's details; Memory filtered to `find`. */
  readonly onOpenSettings: AvalonAgentOpenSettings;
  /** The viewer's mute and pin for its chat, beside Pause. */
  readonly top?: React.ReactNode;
  /** Rarer actions the caller adds at the end of Advanced, such as clearing its chat. */
  readonly advanced?: React.ReactNode;
}) {
  const { environmentId, orgId, agentId } = props;
  const pageAtom = avalonClient.agentPage({ environmentId, input: { orgId, agentId } });
  const result = useAtomValue(pageAtom);
  // What was last read stays up while a change is read again.
  const page = Option.getOrNull(AsyncResult.value(result));
  const inSettings = useContext(AvalonAgentLook) === "settings";
  if (page === null)
    return AsyncResult.isFailure(result) ? (
      <AvalonLoadFailed
        what={AVALON_AGENT_PAGE.loadFailed}
        cause={result}
        onRetry={() => appAtomRegistry.refresh(pageAtom)}
      />
    ) : inSettings ? (
      <AvalonSettingsSection>
        <AvalonSettingsLoading rows={3} />
      </AvalonSettingsSection>
    ) : (
      <p className="text-sm text-muted-foreground">Loading…</p>
    );
  return (
    <AgentPageBody
      {...props}
      page={page}
      onChanged={() => {
        appAtomRegistry.refresh(pageAtom);
        refreshAvalonAgents(environmentId, orgId);
      }}
    />
  );
}

function AgentPageBody(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly page: AvalonAgentPage;
  readonly activeAgents: number;
  readonly onClose: (then?: () => void) => void;
  readonly onOpenSettings: AvalonAgentOpenSettings;
  readonly onChanged: () => void;
  readonly top?: React.ReactNode;
  readonly advanced?: React.ReactNode;
}) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId, page } = props;
  const canOpenMemory = useAtomValue(
    avalonClient.memorySetVisibility.permissionAtom(environmentId),
  );
  const lead = page.profile;
  const nowMs = useNowMinuteMs();
  const navigate = useNavigate();
  const retired = lead.retired !== undefined;
  const target = { environmentId, orgId, agentId: lead.agentId, name: lead.name };
  const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(environmentId));
  const canRetire = useAtomValue(avalonClient.leadRetire.permissionAtom(environmentId));
  const canEdit = useAtomValue(avalonClient.leadUpdate.permissionAtom(environmentId)) && !retired;
  const canShare = useAtomValue(avalonClient.reachSet.permissionAtom(environmentId)) && !retired;
  const canPause = useAtomValue(avalonClient.leadPause.permissionAtom(environmentId)) && !retired;
  const seesConnections = useAtomValue(avalonClient.connectionAdd.permissionAtom(environmentId));
  const pause = useAtomCommand(avalonClient.leadPause, { reportFailure: false });
  const resume = useAtomCommand(avalonClient.leadResume, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const caps = useAvalonChatCaps(avalonHookApp, environmentId, lead, m);
  const pauseId = useId();
  const inSettings = useContext(AvalonAgentLook) === "settings";
  const working = useAvalonWorkingAgents(environmentId, orgId);

  const setPaused = async (paused: boolean) => {
    setBusy(true);
    const input = { orgId, agentId: lead.agentId };
    const outcome = await (paused ? pause : resume)({ environmentId, input });
    setBusy(false);
    setProblem(
      AsyncResult.isFailure(outcome)
        ? avalonFailureText(
            squashAtomCommandFailure(outcome),
            AVALON_AGENT_PAGE.changeFailed,
            undefined,
            m,
          )
        : null,
    );
    props.onChanged();
  };

  const editButton = (
    <Button
      size="xs"
      variant="outline"
      onClick={() =>
        props.onClose(() => {
          appAtomRegistry.set(avalonPeoplePickAtom, null);
          appAtomRegistry.set(avalonGroupFormAtom, null);
          appAtomRegistry.set(avalonLeadFormAtom, { environmentId, orgId, lead });
        })
      }
    >
      <PencilIcon />
      Edit agent
    </Button>
  );
  const openChatWith = (line: string) => {
    prefillAvalonDraft(environmentId, orgId, lead.ownerChatId, line);
    props.onClose(
      () =>
        void navigate({
          to: "/avalon/$environmentId/$orgId/$chatId",
          params: { environmentId, orgId, chatId: lead.ownerChatId },
        }),
    );
  };

  return (
    <>
      {retired ? (
        <AvalonAgentSection title="Retired">
          <p className="text-sm text-foreground">
            {canRestore
              ? `${avalonRetiredWhen(lead.retired!.at, nowMs)}. ${avalonRestoreCopy(lead.name).detail}`
              : `${lead.name} is retired, so it won't see new messages.`}
          </p>
          {canRestore ? (
            <div className="flex flex-col items-start gap-2">
              <AvalonRestoreAgent agent={target} />
            </div>
          ) : null}
        </AvalonAgentSection>
      ) : lead.paused === undefined ? null : (
        <Alert variant="info">
          <AlertDescription>
            {AVALON_AGENT_PAGE.pausedLine(lead.name)}
            {canPause ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void setPaused(false)}
              >
                {AVALON_AGENT_PAGE.resume}
              </Button>
            ) : null}
            {problem === null ? null : <span role="alert">{problem}</span>}
          </AlertDescription>
        </Alert>
      )}
      <AgentModels
        {...props}
        retired={retired}
        onSignIn={() => props.onOpenSettings("providers")}
      />
      {inSettings ? (
        <AvalonSettingsSection>
          <AvalonSettingsRow
            leading={<AvalonAvatar avatar={avalonAgentAvatar(lead.agentId)} size="sm" />}
            title={lead.name}
            detail={agentSubtitle(lead, working.has(lead.agentId)) ?? undefined}
            control={canEdit ? editButton : null}
          />
          {canOpenMemory ? (
            <AvalonSettingsRow
              title={m(AVALON_SETTINGS_PAGE_TITLES.memory)}
              onOpen={() => props.onOpenSettings("memory", lead.name)}
            />
          ) : null}
        </AvalonSettingsSection>
      ) : (
        <div className="flex flex-col gap-3">
          {props.top}
          {canEdit || canOpenMemory ? (
            <div className="flex flex-wrap gap-1">
              {canEdit ? editButton : null}
              {canOpenMemory ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => props.onOpenSettings("memory", lead.name)}
                >
                  <BrainIcon />
                  {m(AVALON_SETTINGS_PAGE_TITLES.memory)}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      <AvalonAgentSection title="Responsible for">
        <p className="whitespace-pre-line text-sm text-foreground">
          {lead.charter.trim() === "" ? AVALON_AGENT_PAGE.charterNone : lead.charter}
        </p>
        {(lead.intro ?? "").trim() === "" ? null : (
          <p className="text-xs text-muted-foreground">Teammates see: {lead.intro}</p>
        )}
      </AvalonAgentSection>
      <AvalonAgentInstructions
        environmentId={environmentId}
        orgId={orgId}
        agentId={lead.agentId}
        name={lead.name}
        retired={retired}
      />
      <AgentInHand
        lead={lead}
        environmentId={environmentId}
        orgId={orgId}
        onClose={props.onClose}
      />
      <AgentCheckIns environmentId={environmentId} orgId={orgId} page={page} />
      {seesConnections || page.connections.length > 0 ? (
        <AvalonAgentSection
          title={AVALON_AGENT_PAGE.reach}
          action={
            isChatOnlySession() || !seesConnections ? null : (
              <Button size="xs" variant="ghost" onClick={() => props.onOpenSettings("connections")}>
                Connections
              </Button>
            )
          }
        >
          {page.connections.length === 0 ? (
            <p className="text-sm text-muted-foreground">{AVALON_AGENT_PAGE.reachNone}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {page.connections.map((connection, index) => (
                // Labels can repeat and carry no id here; the host's order is stable.
                // oxlint-disable-next-line react/no-array-index-key
                <li key={index} className="text-sm text-foreground">
                  {connection.label}
                  {connection.account === null || connection.account === connection.label
                    ? ""
                    : ` · ${connection.account}`}
                  {connection.paused ? " · paused" : ""}
                </li>
              ))}
            </ul>
          )}
        </AvalonAgentSection>
      ) : null}
      <AvalonAgentSection title={AVALON_AGENT_PAGE.playbooks}>
        {page.playbooks.length === 0 ? (
          <p className="text-sm text-muted-foreground">{AVALON_AGENT_PAGE.playbooksNone}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {page.playbooks.map((playbook) => (
              <li key={playbook.key}>
                <Link
                  to={AVALON_FILES_PATH}
                  params={{ environmentId, orgId }}
                  search={{ doc: playbook.key }}
                  onClick={() => props.onClose()}
                  className="text-sm text-foreground underline-offset-4 hover:underline"
                >
                  {playbook.title}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </AvalonAgentSection>
      <Collapsible>
        <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md py-1 text-start text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronRightIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none"
          />
          {gt`Advanced`}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className={inSettings ? "flex flex-col gap-5 pt-3" : "flex flex-col gap-4 pt-3"}>
            {inSettings ? (
              <AvalonSettingsSection problem={problem}>
                {canPause ? (
                  <AvalonSettingsRow
                    title={`${AVALON_AGENT_PAGE.pause} ${lead.name}`}
                    control={
                      <Switch
                        aria-label={`${AVALON_AGENT_PAGE.pause} ${lead.name}`}
                        checked={lead.paused !== undefined}
                        disabled={busy}
                        onCheckedChange={(checked) => void setPaused(checked)}
                      />
                    }
                  />
                ) : null}
                <AvalonSettingsRow
                  title={m(AVALON_SETTINGS_PAGE_TITLES.team)}
                  onOpen={() => props.onOpenSettings("team")}
                />
              </AvalonSettingsSection>
            ) : canPause ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor={pauseId}>
                    {AVALON_AGENT_PAGE.pause} {lead.name}
                  </Label>
                  <Switch
                    id={pauseId}
                    checked={lead.paused !== undefined}
                    disabled={busy}
                    onCheckedChange={(checked) => void setPaused(checked)}
                  />
                </div>
                {problem === null ? null : (
                  <p role="alert" className="text-xs text-destructive-foreground">
                    {problem}
                  </p>
                )}
              </div>
            ) : null}
            {caps.rows.map((row) => (
              <AvalonAgentSection key={row.chatId} title={row.title}>
                {row.detail === null ? null : <p className="text-sm">{row.detail}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={caps.busy}
                    onClick={() => void row.act()}
                  >
                    {row.label}
                  </Button>
                  {row.confirming ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={caps.busy}
                      onClick={caps.cancel}
                    >{gt`Cancel`}</Button>
                  ) : null}
                </div>
              </AvalonAgentSection>
            ))}
            {caps.failed ? <p role="alert">{AVALON_AGENT_PAGE.changeFailed}</p> : null}
            <AgentCharacter {...props} retired={retired} onRewrite={openChatWith} />
            {canShare ? (
              <AvalonAgentReach
                lead={lead}
                environmentId={environmentId}
                section={AvalonAgentSection}
              />
            ) : null}
            {page.changed === undefined ? null : (
              <AgentChanged
                environmentId={environmentId}
                orgId={orgId}
                agentId={lead.agentId}
                changed={page.changed}
                onClose={props.onClose}
                onChanged={props.onChanged}
              />
            )}
            {inSettings ? null : (
              <div className="flex flex-wrap gap-1">
                <Button size="xs" variant="ghost" onClick={() => props.onOpenSettings("team")}>
                  Team
                </Button>
              </div>
            )}
            {page.teamAgent ? (
              <p className="text-xs text-muted-foreground">{AVALON_AGENT_PAGE.teamAgentDetail}</p>
            ) : null}
            {props.advanced}
            {canRetire && !retired ? (
              <AvalonAgentSection title="Retire">
                <AvalonRetireAgent agent={target} activeAgents={props.activeAgents} />
              </AvalonAgentSection>
            ) : null}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}

function AgentModels(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly page: AvalonAgentPage;
  readonly retired: boolean;
  readonly onSignIn: () => void;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, page } = props;
  const { providers } = useAvalonAgentModels(environmentId);
  const limit = avalonProviderLimitLine(
    providers.find((provider) => provider.instanceId === page.runsOn.instanceId)?.driver,
  );
  const update = useAtomCommand(avalonClient.leadUpdate, { reportFailure: false });
  const canEdit =
    useAtomValue(avalonClient.leadUpdate.permissionAtom(environmentId)) && !props.retired;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const choose = async (selection: ModelSelection) => {
    setBusy(true);
    const outcome = await update({
      environmentId,
      input: {
        orgId,
        agentId: page.profile.agentId,
        model: selection,
      },
    });
    setBusy(false);
    setProblem(
      AsyncResult.isFailure(outcome)
        ? avalonFailureText(
            squashAtomCommandFailure(outcome),
            AVALON_AGENT_PAGE.modelFailed,
            undefined,
            m,
          )
        : null,
    );
    props.onChanged();
  };
  return (
    <AvalonAgentSection title={AVALON_AGENT_PAGE.model}>
      {canEdit ? (
        <AvalonAgentModelPicker
          environmentId={environmentId}
          label={AVALON_AGENT_PAGE.model}
          selection={page.model}
          disabled={busy}
          onChange={(selection) => void choose(selection)}
          onSignIn={props.onSignIn}
        />
      ) : (
        <span className="text-sm text-muted-foreground">
          {avalonAgentModelLine(avalonLeadModelName(page.model.model, providers), page.model)}
        </span>
      )}
      {page.modelNote === null ? null : (
        <Alert variant="warning">
          <AlertDescription>
            {page.modelNote} Now: {avalonLeadModelName(page.runsOn.model, providers)}.
          </AlertDescription>
        </Alert>
      )}
      <p className="text-xs text-muted-foreground">{AVALON_AGENT_PAGE.modelDetail}</p>
      {limit === null ? null : <p className="text-xs text-muted-foreground">{limit}</p>}
      <p className="text-xs text-muted-foreground">{avalonAgentUsageLine(page.usedThisMonth)}</p>
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
    </AvalonAgentSection>
  );
}

function AgentCharacter(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly page: AvalonAgentPage;
  readonly retired: boolean;
  readonly onClose: (then?: () => void) => void;
  readonly onChanged: () => void;
  readonly onRewrite: (line: string) => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, page } = props;
  const { character } = page;
  // Avalon's part and the owner's, from a host that sends them; else the one text, as before.
  const parts =
    page.avalonCharacter === undefined || page.avalonCharacter === null
      ? null
      : { avalon: page.avalonCharacter, own: page.ownCharacter ?? "" };
  const save = useAtomCommand(avalonClient.characterSet, { reportFailure: false });
  const canSave = useAtomValue(avalonClient.characterSet.permissionAtom(environmentId));
  const navigate = useNavigate();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const from = parts === null ? (character?.body ?? "") : parts.own;
  const discard = useAvalonFormDiscard(
    draft !== null && draft.trim() !== from.trim(),
    () => {
      setDraft(null);
      setProblem(null);
    },
    { saving: busy },
  );

  const submit = async () => {
    if (draft === null || (parts === null && draft.trim() === "")) return;
    setBusy(true);
    const outcome = await save({
      environmentId,
      input: { orgId, agentId: page.profile.agentId, body: draft },
    });
    setBusy(false);
    if (AsyncResult.isFailure(outcome)) {
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_AGENT_PAGE.characterFailed,
          undefined,
          m,
        ),
      );
      return;
    }
    setProblem(null);
    setDraft(null);
    props.onChanged();
  };

  const editor =
    draft === null ? null : (
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Textarea
          aria-label={
            parts === null
              ? `${page.profile.name}'s character`
              : `${AVALON_AGENT_PAGE.ownPart} of ${page.profile.name}'s character`
          }
          rows={14}
          value={draft}
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="flex gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={busy || (parts === null && draft.trim() === "")}
          >
            Save character
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={discard.close}>
            Cancel
          </Button>
        </div>
        {discard.ask}
      </form>
    );
  const shown = (text: string) => (
    <AvalonAgentText scroll>
      <AvalonMarkdown
        text={avalonDocMarkdown(text)}
        cwd={undefined}
        environmentId={environmentId}
      />
    </AvalonAgentText>
  );

  return (
    <AvalonAgentSection
      title={AVALON_AGENT_PAGE.character}
      action={
        character !== null && draft === null ? (
          <div className="flex gap-1">
            {canSave && !props.retired ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setDraft(parts === null ? character.body : parts.own)}
              >
                {AVALON_AGENT_PAGE.editCharacter}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              onClick={() =>
                props.onClose(
                  () =>
                    void navigate({
                      to: AVALON_FILES_PATH,
                      params: { environmentId, orgId },
                      search: { doc: character.key, history: true },
                    }),
                )
              }
            >
              {AVALON_AGENT_PAGE.characterHistory}
            </Button>
          </div>
        ) : null
      }
    >
      {character === null ? (
        <p className="text-sm text-muted-foreground">{AVALON_AGENT_PAGE.characterEmpty}</p>
      ) : parts === null ? (
        (editor ?? shown(character.body))
      ) : (
        <>
          <AvalonAgentText>
            <details>
              <summary className="cursor-pointer select-none rounded-sm outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset">
                <span className="font-medium">{AVALON_AGENT_PAGE.avalonPart}</span>
                <span className="block text-xs text-muted-foreground">
                  {AVALON_AGENT_PAGE.avalonPartDetail}
                </span>
              </summary>
              <div className="mt-2 max-h-96 overflow-y-auto">
                <AvalonMarkdown
                  text={avalonDocMarkdown(parts.avalon)}
                  cwd={undefined}
                  environmentId={environmentId}
                />
              </div>
            </details>
          </AvalonAgentText>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">{AVALON_AGENT_PAGE.ownPart}</p>
            {editor === null ? null : (
              <p className="text-xs text-muted-foreground">{AVALON_AGENT_PAGE.ownPartHint}</p>
            )}
            {editor ??
              (parts.own.trim() === "" ? (
                <p className="text-sm text-muted-foreground">{AVALON_AGENT_PAGE.ownPartEmpty}</p>
              ) : (
                shown(parts.own)
              ))}
          </div>
        </>
      )}
      {editor === null ? null : (
        <p className="text-xs text-muted-foreground">{AVALON_AGENT_PAGE.characterRule}</p>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
      {props.retired ? null : (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => props.onRewrite(avalonAgentRewriteStarter(page.profile.name))}
        >
          {AVALON_AGENT_PAGE.rewrite}
        </Button>
      )}
    </AvalonAgentSection>
  );
}

function AgentCheckIns(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly page: AvalonAgentPage;
}) {
  const { environmentId, orgId, page } = props;
  const result = useAtomValue(avalonClient.checkIns({ environmentId, input: { orgId } }));
  const checkIns = (Option.getOrNull(AsyncResult.value(result))?.checkIns ?? []).filter(
    (checkIn) => checkIn.agentId === page.profile.agentId,
  );
  return (
    <AvalonAgentSection
      title={AVALON_AGENT_PAGE.checkIns}
      action={
        <Button
          size="xs"
          variant="ghost"
          render={
            <Link to="/avalon/$environmentId/$orgId/scheduled" params={{ environmentId, orgId }} />
          }
        >
          Change
        </Button>
      }
    >
      {checkIns.length === 0 ? (
        <p className="text-sm text-muted-foreground">{AVALON_AGENT_PAGE.checkInsNone}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {checkIns.map((checkIn) => (
            <li key={checkIn.scheduleId} className="flex flex-col">
              <span className="text-sm text-foreground">
                {avalonCheckInName(checkIn)}
                {checkIn.on ? "" : " (off)"}
              </span>
              <span className="text-xs text-muted-foreground">
                {avalonCheckInLine(checkIn).replace(` · ${checkIn.agentName}`, "")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </AvalonAgentSection>
  );
}

function AgentInHand(props: {
  readonly lead: AvalonLeadProfile;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onClose: (then?: () => void) => void;
}) {
  const { lead, environmentId, orgId } = props;
  const retired = lead.retired !== undefined;
  const names = useAvalonWorkDirectory({ environmentId, orgId }, true).names;
  const inHand = avalonAgentInHand(lead.tracking);
  // Shown only while it holds something, so the page stays short.
  if (inHand.length === 0) return null;
  return (
    <AvalonAgentSection title={retired ? "On hold" : AVALON_AGENT_PAGE.activity}>
      <ul className="flex flex-col gap-2">
        {inHand.map((item, index) => {
          const detail = avalonLeadTrackingDetail(item, undefined, undefined, names);
          return (
            // Titles can repeat and items carry no id; the host's order is stable.
            // oxlint-disable-next-line react/no-array-index-key
            <li key={index} className="flex flex-col gap-0.5">
              {detail === null ? null : (
                <span className="text-xs text-muted-foreground">{detail}</span>
              )}
              {item.record === undefined ? (
                <span className="text-sm text-foreground">{item.title}</span>
              ) : (
                <Link
                  to="/avalon/$environmentId/$orgId/engine/$space"
                  params={{ environmentId, orgId, space: item.record.space }}
                  search={{ record: item.record.id }}
                  onClick={() => props.onClose()}
                  className="text-sm text-foreground underline-offset-4 hover:underline"
                >
                  {item.title}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </AvalonAgentSection>
  );
}

const changePlace = (change: AvalonAgentChange) =>
  avalonChatRecordPlace({ key: change.key, kind: change.registerId === "docs" ? "doc" : "entry" });

/** The agent's last changes to records, read from `avalon_record_changes`, each with its way back. */
function AgentChanged(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly changed: ReadonlyArray<AvalonAgentChange>;
  readonly onClose: (then?: () => void) => void;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const undo = useAtomCommand(avalonClient.agentUndoChange, { reportFailure: false });
  const canUndo = useAtomValue(avalonClient.agentUndoChange.permissionAtom(environmentId));
  const directory = useAvalonWorkDirectory({ environmentId, orgId }, true).names;
  const names = new Map([...directory.people, ...directory.agents]);
  const [busy, setBusy] = useState<number | null>(null);
  const [said, setSaid] = useState<{
    readonly seq: number;
    readonly text: string;
    readonly ok: boolean;
  } | null>(null);
  const run = async (seq: number, done: string) => {
    setBusy(seq);
    const outcome = await undo({ environmentId, input: { orgId, agentId: props.agentId, seq } });
    setBusy(null);
    const ok = !AsyncResult.isFailure(outcome);
    setSaid({
      seq,
      ok,
      text: ok
        ? done
        : avalonFailureText(
            squashAtomCommandFailure(outcome),
            AVALON_AGENT_CHANGES.failed,
            undefined,
            m,
          ),
    });
    props.onChanged();
  };
  const showsUndo = canUndo && props.changed.some((change) => change.undo);
  return (
    <AvalonAgentSection title={AVALON_AGENT_CHANGES.title}>
      {showsUndo ? (
        <p className="text-xs text-muted-foreground">{AVALON_AGENT_CHANGES.detail}</p>
      ) : null}
      {props.changed.length === 0 ? (
        <p className="text-sm text-muted-foreground">{AVALON_AGENT_CHANGES.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {props.changed.map((change) => {
            const offer = avalonAgentChangeOffer(change, said?.seq === change.seq && said.ok);
            const place = changePlace(change);
            return (
              <li key={change.seq} className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  {formatAvalonWhen(new Date(change.at), "dateTime")}
                </span>
                <Link
                  to={place.to}
                  params={{ environmentId, orgId, ...place.params }}
                  search={place.search}
                  onClick={() => props.onClose()}
                  className="text-sm break-words text-foreground underline-offset-4 hover:underline"
                >
                  {avalonAgentChangeLine(change, names, undefined, directory.zone)}
                </Link>
                <div className="flex flex-wrap items-center gap-2">
                  {offer.kind === "undo" && canUndo ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy !== null}
                      aria-busy={busy === change.seq}
                      onClick={() => void run(change.seq, offer.done)}
                    >
                      {busy === change.seq
                        ? AVALON_AGENT_CHANGES.undoing
                        : AVALON_AGENT_CHANGES.undo}
                    </Button>
                  ) : offer.kind !== "undo" && offer.kind !== "none" ? (
                    <span className="text-xs text-muted-foreground">{offer.text}</span>
                  ) : null}
                  {said?.seq === change.seq && offer.kind !== "undone" ? (
                    <span role="status" className="text-xs text-muted-foreground">
                      {said.text}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </AvalonAgentSection>
  );
}
