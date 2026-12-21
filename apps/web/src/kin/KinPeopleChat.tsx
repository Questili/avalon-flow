import { useAtomValue } from "@effect/atom-react";
import {
  KIN_PEOPLE_CHAT,
  KIN_PEOPLE_PICKER_PAGE_SIZE,
  kinDefaultPeoplePickerTab,
  kinFilterAgents,
  kinFilterPeople,
  kinNewChatList,
  type KinNewChatAgent,
  type KinPeoplePickerTab,
} from "@t3tools/client-runtime/kin/kinPeopleChat";
import { kinPersonSeed } from "@t3tools/client-runtime/kin/kinProfiles";
import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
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
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { useKinProfiles } from "./kinPictures";
import { useKinMe } from "./useKinMe";
import { useKinOpenAgentChat } from "./useKinOpenChat";
import { useOpenKinPeopleChat } from "./useOpenKinPeopleChat";
import {
  kinPeoplePickAtom,
  openKinPeoplePicker,
  type KinPeopleChatTarget,
} from "./kinPeoplePickerState";

export { openKinPeoplePicker };

export function KinPeoplePickerHost() {
  const target = useAtomValue(kinPeoplePickAtom);
  if (target === null) return null;
  return <KinPeoplePicker key={`${target.environmentId}:${target.orgId}`} target={target} />;
}

/** New → Message someone: segmented People / Agents tabs with search and paged rendering. */
function KinPeoplePicker(props: { readonly target: KinPeopleChatTarget }) {
  const { environmentId, orgId } = props.target;
  const m = useMessages();
  const me = useKinMe(environmentId, orgId);
  const result = useKinProfiles(environmentId, orgId);
  const profiles =
    result === null ? null : (Option.getOrNull(AsyncResult.value(result))?.profiles ?? null);
  const leadsResult = useAtomValue(kinClient.leads({ environmentId, input: { orgId } }));
  // Without the agent list the people still show; a failed read lists no agents.
  const leads = AsyncResult.isFailure(leadsResult)
    ? { leads: [] }
    : Option.getOrNull(AsyncResult.value(leadsResult));
  const list = profiles === null || leads === null ? null : kinNewChatList(profiles, me, leads);
  const openPerson = useOpenKinPeopleChat();
  const openAgent = useKinOpenAgentChat();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosenTab, setChosenTab] = useState<KinPeoplePickerTab | null>(null);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(KIN_PEOPLE_PICKER_PAGE_SIZE);
  const activeTab =
    chosenTab ??
    (list === null ? "people" : kinDefaultPeoplePickerTab(list.people.length, list.agents.length));
  const selectTab = (next: KinPeoplePickerTab) => {
    setChosenTab(next);
    setQuery("");
    setVisibleCount(KIN_PEOPLE_PICKER_PAGE_SIZE);
  };
  const close = () => appAtomRegistry.set(kinPeoplePickAtom, null);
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
        aria-label={`${KIN_PEOPLE_CHAT.message} ${label}`}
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
  const agentRow = (agent: KinNewChatAgent) =>
    row(
      `agent:${agent.agentId}`,
      agent.name,
      <KinAvatar avatar={kinAgentAvatar(agent.agentId)} size="sm" />,
      agent.name,
      agent.intro,
      () => openAgent(environmentId, orgId, agent.agentId),
    );

  const filteredPeople = list === null ? [] : kinFilterPeople(list.people, query);
  const filteredAgents = list === null ? [] : kinFilterAgents(list.agents, query);
  const shownPeople = filteredPeople.slice(0, visibleCount);
  const shownAgents = filteredAgents.slice(0, visibleCount);
  const searchPlaceholder =
    activeTab === "people" ? m(KIN_PEOPLE_CHAT.searchPeople) : m(KIN_PEOPLE_CHAT.searchAgents);
  const description =
    activeTab === "people" ? KIN_PEOPLE_CHAT.pickDetail : (list?.agentsNote ?? null);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{KIN_PEOPLE_CHAT.pickTitle}</DialogTitle>
          {description === null ? null : <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <DialogPanel>
          {list === null ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading…
            </p>
          ) : list.people.length === 0 && list.agents.length === 0 ? (
            <p className="text-sm text-muted-foreground">{KIN_PEOPLE_CHAT.noOne}</p>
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
                <Toggle value="people">{KIN_PEOPLE_CHAT.people}</Toggle>
                <Toggle value="agents">{KIN_PEOPLE_CHAT.agents}</Toggle>
              </ToggleGroup>
              <Input
                type="search"
                autoComplete="off"
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                  setVisibleCount(KIN_PEOPLE_PICKER_PAGE_SIZE);
                }}
              />
              {activeTab === "people" ? (
                list.people.length === 0 ? (
                  <p className="py-2 text-sm text-muted-foreground">{KIN_PEOPLE_CHAT.noOne}</p>
                ) : shownPeople.length === 0 ? (
                  <p className="py-2 text-sm text-muted-foreground">{m(KIN_PEOPLE_CHAT.noMatch)}</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    <ul className="-mx-2 flex flex-col">
                      {shownPeople.map((person) =>
                        row(
                          `person:${person.personId}`,
                          person.displayName,
                          <KinAvatar
                            avatar={{ kind: "person", seed: kinPersonSeed(person.personId) }}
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
                            setVisibleCount((held) => held + KIN_PEOPLE_PICKER_PAGE_SIZE)
                          }
                        >
                          {m(KIN_PEOPLE_CHAT.showMore(filteredPeople.length - shownPeople.length))}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                )
              ) : list.agents.length === 0 ? (
                <p className="py-2 text-sm text-muted-foreground">{m(KIN_PEOPLE_CHAT.noAgents)}</p>
              ) : shownAgents.length === 0 ? (
                <p className="py-2 text-sm text-muted-foreground">{m(KIN_PEOPLE_CHAT.noMatch)}</p>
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
                          setVisibleCount((held) => held + KIN_PEOPLE_PICKER_PAGE_SIZE)
                        }
                      >
                        {m(KIN_PEOPLE_CHAT.showMore(filteredAgents.length - shownAgents.length))}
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
