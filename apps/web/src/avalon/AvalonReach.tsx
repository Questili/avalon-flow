import { useAvalonConnectionHelp } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_REACH_COPY,
  avalonAgentReach,
  avalonPersonReach,
  avalonReachRows,
  avalonReachShared,
} from "@t3tools/client-runtime/avalon/avalonReach";
import { AVALON_AGENTS_COPY } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import { useMessages } from "gt-react";
import { makeAvalonReachHooks } from "@t3tools/client-runtime/avalon/react/avalonReachHooks";
import type { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadProfile, AvalonReachParty } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonClient } from "./avalonClient";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { avalonHookApp } from "./avalonHookApp";
import { avalonProfileRequestAtom } from "./avalonTeamForm";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";

interface AvalonReachTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

/** A pair to restrict or lift, with both names as the screen shows them. */
interface AvalonReachChange {
  readonly a: AvalonReachParty;
  readonly b: AvalonReachParty;
  readonly names: readonly [string, string];
  /** `b` is an agent, so the confirm says whose chat stays to read. */
  readonly agent: boolean;
}

/** The page's own section look, so these sit like the sections around them. */
type AvalonReachSection = React.ComponentType<{
  readonly title: string;
  readonly children: React.ReactNode;
}>;

const { useMayRestrict, useAvalonReachData } = makeAvalonReachHooks(avalonHookApp);

function useAvalonReach(target: AvalonReachTarget) {
  const m = useMessages();
  const { change, input, failed, busy, note } = useAvalonReachData(target, m);
  const [asking, setAsking] = useState<AvalonReachChange | null>(null);
  return {
    input,
    failed,
    busy,
    note,
    asking,
    /** Restricting asks first; lifting needs no confirm. */
    restrict: setAsking,
    lift: (pair: AvalonReachChange) => void change(pair, false),
    confirm: () => {
      const pair = asking;
      setAsking(null);
      if (pair !== null) void change(pair, true);
    },
    cancel: () => setAsking(null),
  };
}

type AvalonReachState = ReturnType<typeof useAvalonReach>;

function ReachConfirm(props: { readonly state: AvalonReachState }) {
  const { asking } = props.state;
  const [a, b] = asking?.names ?? ["", ""];
  return (
    <AvalonConfirm
      ask={
        asking === null
          ? null
          : {
              title: AVALON_REACH_COPY.confirmTitle(a, b),
              detail: asking.agent
                ? AVALON_REACH_COPY.confirmAgent(a, b)
                : AVALON_REACH_COPY.confirmPeople(a, b),
              action: AVALON_REACH_COPY.restrict,
              destructive: true,
            }
      }
      onConfirm={props.state.confirm}
      onClose={props.state.cancel}
    />
  );
}

function ReachNote(props: { readonly state: AvalonReachState }) {
  const { note } = props.state;
  if (note === null) return null;
  return (
    <p
      role={note.failed ? "alert" : "status"}
      className={
        note.failed ? "text-xs text-destructive-foreground" : "text-xs text-muted-foreground"
      }
    >
      {note.text}
    </p>
  );
}

function ReachWaiting(props: { readonly state: AvalonReachState }) {
  const m = useMessages();
  const help = useAvalonConnectionHelp();
  return props.state.failed ? (
    <AvalonSettingsEmpty>{`${AVALON_REACH_COPY.loadFailed} ${m(help)}`}</AvalonSettingsEmpty>
  ) : (
    <AvalonSettingsLoading rows={2} />
  );
}

/** The agent page's own look while the lists come. */
function AgentReachWaiting(props: { readonly state: AvalonReachState }) {
  const m = useMessages();
  const help = useAvalonConnectionHelp();
  return (
    <p className="text-sm text-muted-foreground">
      {props.state.failed
        ? `${AVALON_REACH_COPY.loadFailed} ${m(help)}`
        : AVALON_SETTINGS_COPY.loading}
    </p>
  );
}

function PersonRow(props: {
  readonly personId: AvalonPersonId;
  readonly name: string;
  /** What a restricted pair's shared groups still carry, if any. */
  readonly detail?: string | null;
  readonly action?: React.ReactNode;
}) {
  return (
    <li className="flex min-h-9 items-center gap-3">
      <AvalonAvatar avatar={{ kind: "person", seed: `person:${props.personId}` }} size="sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm text-foreground">{props.name}</span>
        {props.detail == null ? null : (
          <span className="text-xs text-muted-foreground">{props.detail}</span>
        )}
      </span>
      {props.action}
    </li>
  );
}

function LiftButton(props: { readonly state: AvalonReachState; readonly pair: AvalonReachChange }) {
  const [a, b] = props.pair.names;
  return (
    <Button
      size="xs"
      variant="ghost"
      disabled={props.state.busy}
      aria-label={`${AVALON_REACH_COPY.lift} ${a} and ${b}`}
      onClick={() => props.state.lift(props.pair)}
    >
      {AVALON_REACH_COPY.lift}
    </Button>
  );
}

/** An agent page's "Who can message": who can, who is restricted, and the way to change it. */
export function AvalonAgentReach(props: {
  readonly lead: AvalonLeadProfile;
  readonly environmentId: EnvironmentId;
  readonly section: AvalonReachSection;
}) {
  if (!useMayRestrict(props.environmentId)) return null;
  return <AgentReachBody {...props} />;
}

function AgentReachBody(props: Parameters<typeof AvalonAgentReach>[0]) {
  const { lead } = props;
  const state = useAvalonReach({ environmentId: props.environmentId, orgId: lead.orgId });
  const view = state.input === null ? null : avalonAgentReach(state.input, lead.agentId);
  const agent: AvalonReachParty = { kind: "agent", agentId: lead.agentId };
  const pairOf = (one: { readonly name: string; readonly party: AvalonReachParty }) => ({
    a: one.party,
    b: agent,
    names: [one.name, lead.name] as const,
    agent: true,
  });
  const intro = (lead.intro ?? "").trim();
  const Section = props.section;
  return (
    <Section title={AVALON_REACH_COPY.title}>
      {view === null ? (
        <AgentReachWaiting state={state} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {AVALON_REACH_COPY.agentBody(lead.name, view.restricted.length > 0)}
          </p>
          {view.canMessage.length === 0 ? null : (
            <ul className="flex flex-col gap-1" aria-label={AVALON_REACH_COPY.canMessage}>
              {view.canMessage.map((one) => (
                <PersonRow key={one.personId} personId={one.personId} name={one.name} />
              ))}
            </ul>
          )}
          {view.restricted.length === 0 ? null : (
            <>
              <h4 className="text-xs font-medium text-muted-foreground">
                {AVALON_REACH_COPY.restricted}
              </h4>
              <ul className="flex flex-col gap-1" aria-label={AVALON_REACH_COPY.restricted}>
                {view.restricted.map((one) => (
                  <PersonRow
                    key={one.personId}
                    personId={one.personId}
                    name={one.name}
                    detail={state.input && avalonReachShared(state.input, one.party, agent)}
                    action={<LiftButton state={state} pair={pairOf(one)} />}
                  />
                ))}
              </ul>
            </>
          )}
          <p className="text-xs text-muted-foreground">
            {intro === "" ? AVALON_AGENTS_COPY.nameOnly : AVALON_AGENTS_COPY.seesIntro(intro)}
          </p>
          <ReachNote state={state} />
          {view.canMessage.length === 0 ? null : (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="sm"
                    variant="outline"
                    className="self-start"
                    disabled={state.busy}
                  />
                }
              >
                {AVALON_REACH_COPY.restrictSomeone}
              </MenuTrigger>
              <MenuPopup align="start">
                {view.canMessage.map((one) => (
                  <MenuItem key={one.personId} onClick={() => state.restrict(pairOf(one))}>
                    {one.name}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          )}
          <ReachConfirm state={state} />
        </>
      )}
    </Section>
  );
}

/**
 * A person's page: each agent they can or can't message, and the people they can't. Shown to
 * the owner and co-owners only; an owner-level person can't be restricted, and their page says so.
 */
export function AvalonPersonReach(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly name: string;
  readonly ownerLevel: boolean;
}) {
  if (!useMayRestrict(props.environmentId)) return null;
  if (props.ownerLevel)
    return (
      <AvalonSettingsSection title={AVALON_REACH_COPY.peopleTitle}>
        <AvalonSettingsEmpty>{AVALON_REACH_COPY.ownerLevel(props.name)}</AvalonSettingsEmpty>
      </AvalonSettingsSection>
    );
  return <PersonReachBody {...props} />;
}

function PersonReachBody(props: Parameters<typeof AvalonPersonReach>[0]) {
  const state = useAvalonReach(props);
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const view = state.input === null ? null : avalonPersonReach(state.input, props.personId);
  // Someone no longer here has nothing to restrict.
  if (state.input !== null && view === null) return null;
  const self: AvalonReachParty = { kind: "person", personId: props.personId };
  const pairWith = (one: { readonly name: string; readonly party: AvalonReachParty }) => ({
    a: self,
    b: one.party,
    names: [props.name, one.name] as const,
    agent: one.party.kind === "agent",
  });
  const problem = state.note?.failed === true ? state.note.text : null;
  const quietButton = (label: string, pair: AvalonReachChange, onClick: () => void) => (
    <Button
      size="xs"
      variant="ghost"
      disabled={state.busy}
      aria-label={`${label} ${pair.names[0]} and ${pair.names[1]}`}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  return (
    <>
      {/* A teammate handed People gets no company agents from `avalon.leads.list`; "none" would be untrue. */}
      {!ownerLevel && view !== null && view.agents.length === 0 ? null : (
        <AvalonSettingsSection title={AVALON_REACH_COPY.agentsTitle} problem={problem}>
          {view === null ? (
            <ReachWaiting state={state} />
          ) : view.agents.length === 0 ? (
            <AvalonSettingsEmpty>{AVALON_AGENTS_COPY.none}</AvalonSettingsEmpty>
          ) : (
            view.agents.map((agent) => {
              const pair = pairWith(agent);
              return (
                <AgentRow
                  key={agent.agentId}
                  environmentId={props.environmentId}
                  orgId={props.orgId}
                  agentId={agent.agentId}
                  name={agent.name}
                  detail={
                    agent.restricted && state.input !== null
                      ? avalonReachShared(state.input, self, agent.party)
                      : null
                  }
                  restricted={agent.restricted}
                  control={
                    agent.restricted
                      ? quietButton(AVALON_REACH_COPY.lift, pair, () => state.lift(pair))
                      : quietButton(AVALON_REACH_COPY.restrict, pair, () => state.restrict(pair))
                  }
                />
              );
            })
          )}
        </AvalonSettingsSection>
      )}
      {view === null ? null : (
        <AvalonSettingsSection
          title={AVALON_REACH_COPY.peopleTitle}
          action={
            view.offered.length === 0 ? undefined : (
              <Menu>
                <MenuTrigger render={<Button size="xs" variant="outline" disabled={state.busy} />}>
                  {AVALON_REACH_COPY.restrictWith}
                </MenuTrigger>
                <MenuPopup align="end">
                  {view.offered.map((one) => (
                    <MenuItem key={one.personId} onClick={() => state.restrict(pairWith(one))}>
                      {one.name}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            )
          }
        >
          {view.cantMessage.length === 0 ? (
            <AvalonSettingsEmpty>{AVALON_REACH_COPY.everyone(props.name)}</AvalonSettingsEmpty>
          ) : (
            view.cantMessage.map((one) => {
              const pair = pairWith(one);
              return (
                <AvalonSettingsRow
                  key={one.personId}
                  leading={
                    <AvalonAvatar
                      avatar={{ kind: "person", seed: `person:${one.personId}` }}
                      size="sm"
                    />
                  }
                  title={one.name}
                  wrap
                  detail={
                    (state.input && avalonReachShared(state.input, self, one.party)) ??
                    AVALON_REACH_COPY.cantMessage
                  }
                  control={quietButton(AVALON_REACH_COPY.lift, pair, () => state.lift(pair))}
                />
              );
            })
          )}
        </AvalonSettingsSection>
      )}
      <ReachConfirm state={state} />
    </>
  );
}

/** An agent's row on a person's page: opens the agent's page over its chat with the owner. */
function AgentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly name: string;
  /** What a restricted pair's shared groups still carry, if any. */
  readonly detail: string | null;
  readonly restricted: boolean;
  readonly control: React.ReactNode;
}) {
  const navigate = useNavigate();
  const leads = useAtomValue(
    avalonClient.leads({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const lead = Option.getOrNull(AsyncResult.value(leads))?.leads.find(
    (one) => one.agentId === props.agentId,
  );
  return (
    <AvalonSettingsRow
      leading={<AvalonAvatar avatar={avalonAgentAvatar(props.agentId)} size="sm" />}
      title={props.name}
      wrap
      detail={props.detail}
      status={
        props.restricted ? (
          <AvalonSettingsStatus tone="quiet">{AVALON_REACH_COPY.restricted}</AvalonSettingsStatus>
        ) : null
      }
      control={props.control}
      {...(lead === undefined
        ? {}
        : {
            openLabel: AVALON_REACH_COPY.openAgent(props.name),
            onOpen: () => {
              appAtomRegistry.set(avalonProfileRequestAtom, lead.ownerChatId);
              void navigate({
                to: "/avalon/$environmentId/$orgId/$chatId",
                params: {
                  environmentId: props.environmentId,
                  orgId: props.orgId,
                  chatId: lead.ownerChatId,
                },
              });
            },
          })}
    />
  );
}

/** Settings, Team: every live restriction in the company, with who set it and when, to lift. */
export function AvalonReachList(props: AvalonReachTarget) {
  if (!useMayRestrict(props.environmentId)) return null;
  return <ReachListBody {...props} />;
}

function ReachListBody(props: AvalonReachTarget) {
  const state = useAvalonReach(props);
  const rows = state.input === null ? null : avalonReachRows(state.input);
  return (
    <AvalonSettingsSection
      title={AVALON_REACH_COPY.title}
      description={rows === null || rows.length === 0 ? undefined : AVALON_REACH_COPY.allBody}
      // The settings search lands here by this id.
      searchId="avalon-who-can-message"
      problem={state.note?.failed === true ? state.note.text : null}
    >
      {rows === null ? (
        <ReachWaiting state={state} />
      ) : rows.length === 0 ? (
        <AvalonSettingsEmpty>{AVALON_REACH_COPY.allNone}</AvalonSettingsEmpty>
      ) : (
        rows.map((row) => (
          <AvalonSettingsRow
            key={row.key}
            title={`${row.names[0]} and ${row.names[1]}`}
            wrap
            detail={row.detail}
            control={
              <LiftButton
                state={state}
                pair={{ a: row.a, b: row.b, names: row.names, agent: row.b.kind === "agent" }}
              />
            }
          />
        ))
      )}
    </AvalonSettingsSection>
  );
}
