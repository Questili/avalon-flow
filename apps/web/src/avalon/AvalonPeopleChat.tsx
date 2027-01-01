import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_PEOPLE_CHAT,
  AVALON_PEOPLE_PICKER_PAGE_SIZE,
  avalonDefaultPeoplePickerTab,
  avalonFilterAgents,
  avalonFilterPeople,
  avalonNewChatList,
  type AvalonNewChatAgent,
  type AvalonPeoplePickerTab,
} from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { avalonPersonSeed } from "@t3tools/client-runtime/avalon/avalonProfiles";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AVALON_TEAM_ADD } from "@t3tools/client-runtime/avalon/avalonTeam";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonClient } from "./avalonClient";
import { AvalonNeedsAiRow } from "./AvalonNeedsAi";
import { useAvalonProfiles } from "./avalonPictures";
import { useAvalonAddTeammate } from "./useAvalonAddTeammate";
import { useAvalonMe } from "./useAvalonMe";
import { useAvalonOpenAgentChat } from "./useAvalonOpenChat";
import { useOpenAvalonPeopleChat } from "./useOpenAvalonPeopleChat";
import {
  avalonPeoplePickAtom,
  openAvalonPeoplePicker,
  type AvalonPeopleChatTarget,
} from "./avalonPeoplePickerState";

export { openAvalonPeoplePicker };

export function AvalonPeoplePickerHost() {
  const target = useAtomValue(avalonPeoplePickAtom);
  if (target === null) return null;
  return <AvalonPeoplePicker key={`${target.environmentId}:${target.orgId}`} target={target} />;
}

/** Nobody to message: adding someone is the way on, for whoever may. */
function NobodyYet(props: { readonly environmentId: EnvironmentId; readonly onAdd: () => void }) {
  const add = useAvalonAddTeammate(props.environmentId);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2">
      <p className="text-sm text-muted-foreground">
        {add === null
          ? `${AVALON_PEOPLE_CHAT.noOne} ${AVALON_PEOPLE_CHAT.noOneDetail}`
          : AVALON_PEOPLE_CHAT.noOne}
      </p>
      {add === null ? null : (
        <Button
          type="button"
          size="sm"
          onClick={() => {
            props.onAdd();
            add();
          }}
        >
          {AVALON_TEAM_ADD}
        </Button>
      )}
    </div>
  );
}

/** New → Message someone: segmented People / Agents tabs with search and paged rendering. */
function AvalonPeoplePicker(props: { readonly target: AvalonPeopleChatTarget }) {
  const { environmentId, orgId } = props.target;
  const m = useMessages();
  const me = useAvalonMe(environmentId, orgId);
  const result = useAvalonProfiles(environmentId, orgId);
  const profiles =
    result === null ? null : (Option.getOrNull(AsyncResult.value(result))?.profiles ?? null);
  const leadsResult = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  // Without the agent list the people still show; a failed read lists no agents.
  const leads = AsyncResult.isFailure(leadsResult)
    ? { leads: [] }
    : Option.getOrNull(AsyncResult.value(leadsResult));
  const list = profiles === null || leads === null ? null : avalonNewChatList(profiles, me, leads);
  const openPerson = useOpenAvalonPeopleChat();
  const openAgent = useAvalonOpenAgentChat();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosenTab, setChosenTab] = useState<AvalonPeoplePickerTab | null>(null);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(AVALON_PEOPLE_PICKER_PAGE_SIZE);
  const activeTab =
    chosenTab ??
    (list === null
      ? "people"
      : avalonDefaultPeoplePickerTab(list.people.length, list.agents.length));
  const selectTab = (next: AvalonPeoplePickerTab) => {
    setChosenTab(next);
    setQuery("");
    setVisibleCount(AVALON_PEOPLE_PICKER_PAGE_SIZE);
  };
  const close = () => appAtomRegistry.set(avalonPeoplePickAtom, null);
  const pick = async (key: string, open: () => Promise<string | null>) => {
    setBusy(key);
    setProblem(null);
    const failed = await open();
    setBusy(null);
    if (failed === null) close();
    else setProblem(failed);
  };
  const row = (
    key: string,
    label: string,
    avatar: ReactNode,
    name: string,
    detail: string | null,
    onPick: () => Promise<string | null>,
  ) => (
    <li key={key}>
      <button
        type="button"
        disabled={busy !== null}
        aria-label={`${AVALON_PEOPLE_CHAT.message} ${label}`}
        className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-60"
        onClick={() => void pick(key, onPick)}
      >
        {avatar}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{name}</span>
          {detail === null ? null : (
            <span className="truncate text-xs text-muted-foreground">{detail}</span>
          )}
        </span>
      </button>
    </li>
  );
  const agentRow = (agent: AvalonNewChatAgent) =>
    row(
      `agent:${agent.agentId}`,
      agent.name,
      <AvalonAvatar avatar={avalonAgentAvatar(agent.agentId)} size="sm" />,
      agent.name,
      agent.intro,
      () => openAgent(environmentId, orgId, agent.agentId),
    );

  const filteredPeople = list === null ? [] : avalonFilterPeople(list.people, query);
  const filteredAgents = list === null ? [] : avalonFilterAgents(list.agents, query);
  const shownPeople = filteredPeople.slice(0, visibleCount);
  const shownAgents = filteredAgents.slice(0, visibleCount);
  const searchPlaceholder =
    activeTab === "people"
      ? m(AVALON_PEOPLE_CHAT.searchPeople)
      : m(AVALON_PEOPLE_CHAT.searchAgents);
  const description =
    activeTab === "people"
      ? AVALON_PEOPLE_CHAT.pickDetail
      : list?.agentsNote == null
        ? null
        : m(list.agentsNote);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{AVALON_PEOPLE_CHAT.pickTitle}</DialogTitle>
          {description === null ? null : <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <DialogPanel>
          {list === null ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading…
            </p>
          ) : list.people.length === 0 && list.agents.length === 0 ? (
            <div className="flex flex-col gap-3">
              <NobodyYet environmentId={environmentId} onAdd={close} />
              <AvalonNeedsAiRow target={props.target} onLeave={close} />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <ToggleGroup
                variant="segmented"
                value={[activeTab]}
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "people" || next === "agents") selectTab(next);
                }}
              >
                <Toggle value="people">{AVALON_PEOPLE_CHAT.people}</Toggle>
                <Toggle value="agents">{AVALON_PEOPLE_CHAT.agents}</Toggle>
              </ToggleGroup>
              <Input
                type="search"
                autoComplete="off"
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setVisibleCount(AVALON_PEOPLE_PICKER_PAGE_SIZE);
                }}
              />
              {activeTab === "people" ? (
                list.people.length === 0 ? (
                  <NobodyYet environmentId={environmentId} onAdd={close} />
                ) : shownPeople.length === 0 ? (
                  <p className="py-2 text-sm text-muted-foreground">
                    {m(AVALON_PEOPLE_CHAT.noMatch)}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    <ul className="-mx-2 flex flex-col">
                      {shownPeople.map((person) =>
                        row(
                          `person:${person.personId}`,
                          person.displayName,
                          <AvalonAvatar
                            avatar={{ kind: "person", seed: avalonPersonSeed(person.personId) }}
                            size="sm"
                          />,
                          person.displayName,
                          null,
                          () => openPerson({ environmentId, orgId, personId: person.personId }),
                        ),
                      )}
                    </ul>
                    {filteredPeople.length > shownPeople.length ? (
                      <div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setVisibleCount((held) => held + AVALON_PEOPLE_PICKER_PAGE_SIZE)
                          }
                        >
                          {m(
                            AVALON_PEOPLE_CHAT.showMore(filteredPeople.length - shownPeople.length),
                          )}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                )
              ) : list.agents.length === 0 ? (
                <AvalonNeedsAiRow
                  target={props.target}
                  onLeave={close}
                  otherwise={
                    <p className="py-2 text-sm text-muted-foreground">
                      {m(AVALON_PEOPLE_CHAT.noAgents)}
                    </p>
                  }
                />
              ) : shownAgents.length === 0 ? (
                <p className="py-2 text-sm text-muted-foreground">
                  {m(AVALON_PEOPLE_CHAT.noMatch)}
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  <ul className="-mx-2 flex flex-col">{shownAgents.map(agentRow)}</ul>
                  {filteredAgents.length > shownAgents.length ? (
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setVisibleCount((held) => held + AVALON_PEOPLE_PICKER_PAGE_SIZE)
                        }
                      >
                        {m(AVALON_PEOPLE_CHAT.showMore(filteredAgents.length - shownAgents.length))}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          )}
          {problem === null ? null : (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {problem}
            </p>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
