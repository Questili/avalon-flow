import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_GROUP_NAME_MAX,
  AVALON_GROUP_PEOPLE_NOTE,
  AVALON_GROUP_PICKER_PAGE_SIZE,
  avalonGroupAgentChoices,
  avalonGroupFilterItems,
  avalonGroupNameCheck,
  avalonGroupProblem,
  avalonGroupPromoteCoordinator,
  AVALON_GROUP_FORM,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { avalonDomainLabel } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import {
  avalonAgentAvatar,
  type AvalonAvatarView,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  avalonNamesakeHandle,
  avalonPickLine,
  avalonPickablePeople,
} from "@t3tools/client-runtime/avalon/avalonTeam";
import { AVALON_WORK_ASSIGN } from "@t3tools/client-runtime/avalon/avalonWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonAgentId,
  AvalonChatMembersResult,
  AvalonPersonId,
  AvalonPrincipal,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { avalonTaskChatAddsText } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import { AsyncResult, Atom } from "effect/reactivity";
import { type ReactNode, useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonClient } from "./avalonClient";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { avalonGroupFormAtom, type AvalonGroupFormTarget } from "./avalonGroupForm";
import { useAvalonHostAt } from "./useAvalonHost";
import { useAvalonReinvited } from "./useAvalonWork";

const closeGroupForm = () => appAtomRegistry.set(avalonGroupFormAtom, null);

type MembersResult = AsyncResult.AsyncResult<AvalonChatMembersResult, unknown> | null;
const noMembersAtom: Atom.Atom<MembersResult> = Atom.make<MembersResult>(null);

type GroupStep = 0 | 1 | 2;

/** The new-group and add-to-group form, wherever it was opened from. Mounted once, on Avalon's page. */
export function AvalonGroupDialogHost() {
  const target = useAtomValue(avalonGroupFormAtom);
  if (target === null) return null;
  return <AvalonGroupDialog key={target.chatId ?? "new"} target={target} />;
}

function PickRow(props: {
  readonly name: string;
  readonly detail: string | null;
  readonly avatar: AvalonAvatarView;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly trailing?: ReactNode;
  readonly onChange: () => void;
}) {
  const id = useId();
  return (
    <li className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-accent">
      <Checkbox
        id={id}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={props.onChange}
      />
      <AvalonAvatar avatar={props.avatar} size="sm" />
      <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer flex-col">
        <span className="truncate text-sm text-foreground">{props.name}</span>
        {props.detail === null ? null : (
          <span className="truncate text-xs font-normal text-muted-foreground">{props.detail}</span>
        )}
      </label>
      {props.trailing}
    </li>
  );
}

function AvalonGroupDialog(props: { readonly target: AvalonGroupFormTarget }) {
  const { environmentId, orgId, chatId } = props.target;
  const creating = chatId === null;
  const navigate = useNavigate();
  const host = useAvalonHostAt(environmentId);
  const me = new Set(
    host._tag === "host" && host.probe._tag === "ready"
      ? host.probe.orgs.me.map((entry) => entry.personId as string)
      : [],
  );
  const leadsResult = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const peopleResult = useAtomValue(avalonClient.people({ environmentId, input: { orgId } }));
  const invited = useAvalonReinvited({ environmentId, orgId });
  // A new group has no members to leave out of the lists.
  const membersAtom =
    chatId === null ? null : avalonClient.chatMembers({ environmentId, input: { chatId } });
  const membersResult = useAtomValue(membersAtom ?? noMembersAtom);
  const resolve = useMessages();
  // The host puts whoever joins a task's chat on the task too; say so before they are picked.
  const task =
    membersResult !== null && AsyncResult.isSuccess(membersResult)
      ? membersResult.value.chat.task
      : undefined;
  const create = useAtomCommand(avalonClient.groupCreate, { reportFailure: false });
  const add = useAtomCommand(avalonClient.groupAddMember, { reportFailure: false });
  const [step, setStep] = useState<GroupStep>(0);
  const [name, setName] = useState("");
  // In the order picked: index 0 coordinates general questions.
  const [agentIds, setAgentIds] = useState<ReadonlyArray<AvalonAgentId>>([]);
  const [personIds, setPersonIds] = useState<ReadonlyArray<AvalonPersonId>>([]);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [agentsQuery, setAgentsQuery] = useState("");
  const [peopleLimit, setPeopleLimit] = useState(AVALON_GROUP_PICKER_PAGE_SIZE);
  const [agentsLimit, setAgentsLimit] = useState(AVALON_GROUP_PICKER_PAGE_SIZE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();

  const inGroup = new Set(
    membersResult !== null && AsyncResult.isSuccess(membersResult)
      ? membersResult.value.members.flatMap((member) =>
          member.leftAt !== null
            ? []
            : [
                member.principal._tag === "agent"
                  ? member.principal.agentId
                  : member.principal.personId,
              ],
        )
      : [],
  );
  const invoiceReaders =
    membersResult !== null && AsyncResult.isSuccess(membersResult)
      ? membersResult.value.invoiceReaders
      : undefined;
  const leads =
    invoiceReaders === undefined && AsyncResult.isSuccess(leadsResult)
      ? avalonGroupAgentChoices(leadsResult.value).filter((lead) => !inGroup.has(lead.agentId))
      : [];
  const people = AsyncResult.isSuccess(peopleResult)
    ? avalonPickablePeople(
        peopleResult.value.people.filter(
          (person) =>
            !me.has(person.personId) &&
            !inGroup.has(person.personId) &&
            (invoiceReaders === undefined || invoiceReaders.includes(person.personId)),
        ),
        peopleResult.value.joined,
        invited,
        peopleResult.value.apart,
      )
    : [];
  const loading =
    AsyncResult.isInitial(leadsResult) ||
    AsyncResult.isInitial(peopleResult) ||
    (membersResult !== null && AsyncResult.isInitial(membersResult));
  const picked = agentIds.length + personIds.length;
  const checked = avalonGroupNameCheck(name);
  const canSave = !busy && (creating ? checked.ok : picked > 0);
  const discard = useAvalonFormDiscard(
    (creating && name.trim() !== "") || picked > 0,
    closeGroupForm,
  );
  const toggle = <A,>(list: ReadonlyArray<A>, id: A) =>
    list.includes(id) ? list.filter((held) => held !== id) : [...list, id];

  const filteredPeople = avalonGroupFilterItems(people, peopleQuery, ({ person }) => [
    person.displayName,
    person.handle,
  ]);
  const filteredLeads = avalonGroupFilterItems(leads, agentsQuery, (lead) => [
    lead.name,
    lead.domain === null ? null : avalonDomainLabel(lead.domain),
  ]);
  const shownPeople = filteredPeople.slice(0, peopleLimit);
  const shownLeads = filteredLeads.slice(0, agentsLimit);

  const advanceStep = () => {
    setError(null);
    if (step === 0) {
      if (!checked.ok) {
        setError(checked.problem);
        return;
      }
      setStep(1);
      return;
    }
    if (step === 1) {
      setStep(2);
    }
  };

  const save = async () => {
    if (!canSave) return;
    if (chatId === null && !checked.ok) return;
    setBusy(true);
    setError(null);
    if (chatId === null) {
      if (!checked.ok) return;
      const result = await create({
        environmentId,
        input: { orgId, title: checked.title, agentIds, personIds },
      });
      setBusy(false);
      if (result._tag !== "Success") {
        setError(avalonGroupProblem(squashAtomCommandFailure(result), "make this group"));
        return;
      }
      closeGroupForm();
      void navigate({
        to: "/avalon/$environmentId/$orgId/$chatId",
        params: { environmentId, orgId, chatId: result.value.chatId },
      });
      return;
    }
    const principals: ReadonlyArray<AvalonPrincipal> = [
      ...agentIds.map((agentId) => ({ _tag: "agent" as const, agentId })),
      ...personIds.map((personId) => ({ _tag: "person" as const, personId })),
    ];
    for (const principal of principals) {
      const result = await add({ environmentId, input: { chatId, principal } });
      if (result._tag === "Success") continue;
      setBusy(false);
      // Those already added stay added; the lists drop them so a second try adds only the rest.
      if (membersAtom !== null) appAtomRegistry.refresh(membersAtom);
      setError(avalonGroupProblem(squashAtomCommandFailure(result), "add to this group"));
      return;
    }
    setBusy(false);
    if (membersAtom !== null) appAtomRegistry.refresh(membersAtom);
    closeGroupForm();
  };

  const renderPeopleSection = (showLegend: boolean) => (
    <fieldset className="flex flex-col gap-2">
      {showLegend ? (
        <legend className="text-xs font-medium text-muted-foreground">People</legend>
      ) : null}
      {people.length > 0 ? (
        <Input
          type="search"
          autoComplete="off"
          aria-label={resolve(AVALON_GROUP_FORM.searchPeople)}
          placeholder={resolve(AVALON_GROUP_FORM.searchPeople)}
          value={peopleQuery}
          onChange={(event) => {
            setPeopleQuery(event.currentTarget.value);
            setPeopleLimit(AVALON_GROUP_PICKER_PAGE_SIZE);
          }}
        />
      ) : null}
      {personIds.length > 0 && creating ? (
        <p className="text-xs font-medium text-muted-foreground">
          {resolve(AVALON_GROUP_FORM.selectedCount(personIds.length))}
        </p>
      ) : null}
      {shownPeople.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          {peopleQuery.trim() !== ""
            ? resolve(AVALON_GROUP_FORM.noMatchingPeople)
            : creating
              ? "No teammates to add yet. You can create the group and add them later."
              : invoiceReaders === undefined
                ? AVALON_GROUP_FORM.allAdded
                : resolve(AVALON_GROUP_FORM.invoiceFull)}
        </p>
      ) : (
        <ul className="flex flex-col">
          {shownPeople.map(({ person, invited: waiting }) => (
            <PickRow
              key={person.personId}
              name={person.displayName}
              detail={avalonPickLine(
                avalonNamesakeHandle(
                  people.map((entry) => entry.person),
                  person,
                ),
                waiting ? AVALON_WORK_ASSIGN.invited : null,
              )}
              avatar={{ kind: "person", seed: `person:${person.personId}` }}
              checked={personIds.includes(person.personId)}
              disabled={busy || waiting}
              onChange={() => setPersonIds((held) => toggle(held, person.personId))}
            />
          ))}
        </ul>
      )}
      {filteredPeople.length > shownPeople.length ? (
        <div className="pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setPeopleLimit((held) => held + AVALON_GROUP_PICKER_PAGE_SIZE)}
          >
            {resolve(AVALON_GROUP_FORM.showMore(filteredPeople.length - shownPeople.length))}
          </Button>
        </div>
      ) : null}
      {people.length > 0 ? (
        <p className="text-xs text-muted-foreground">{AVALON_GROUP_PEOPLE_NOTE}</p>
      ) : null}
      {task === undefined ? null : (
        <p className="text-xs text-muted-foreground">
          {avalonTaskChatAddsText(task.title, resolve)}
        </p>
      )}
    </fieldset>
  );

  const renderAgentsSection = (showLegend: boolean) => (
    <fieldset className="flex flex-col gap-2">
      {showLegend ? (
        <legend className="text-xs font-medium text-muted-foreground">Agents</legend>
      ) : null}
      {leads.length > 0 ? (
        <Input
          type="search"
          autoComplete="off"
          aria-label={resolve(AVALON_GROUP_FORM.searchAgents)}
          placeholder={resolve(AVALON_GROUP_FORM.searchAgents)}
          value={agentsQuery}
          onChange={(event) => {
            setAgentsQuery(event.currentTarget.value);
            setAgentsLimit(AVALON_GROUP_PICKER_PAGE_SIZE);
          }}
        />
      ) : null}
      {agentIds.length > 0 && creating ? (
        <p className="text-xs font-medium text-muted-foreground">
          {resolve(AVALON_GROUP_FORM.selectedCount(agentIds.length))}
        </p>
      ) : null}
      {shownLeads.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          {agentsQuery.trim() !== ""
            ? resolve(AVALON_GROUP_FORM.noMatchingAgents)
            : "No agents to add yet. You can create the group and add them later."}
        </p>
      ) : (
        <ul className="flex flex-col">
          {shownLeads.map((lead) => {
            const selected = agentIds.includes(lead.agentId);
            const isCoordinator = creating && agentIds.length > 1 && agentIds[0] === lead.agentId;
            const canPromote = creating && agentIds.length > 1 && selected && !isCoordinator;
            return (
              <PickRow
                key={lead.agentId}
                name={lead.name}
                detail={
                  lead.domain === null ||
                  // "Finance" under Finance says nothing twice.
                  avalonDomainLabel(lead.domain).toLowerCase() === lead.name.toLowerCase()
                    ? null
                    : avalonDomainLabel(lead.domain)
                }
                avatar={avalonAgentAvatar(lead.agentId)}
                checked={selected}
                disabled={busy}
                trailing={
                  isCoordinator ? (
                    <Badge size="sm">{resolve(AVALON_GROUP_FORM.coordinator)}</Badge>
                  ) : canPromote ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={busy}
                      onClick={() =>
                        setAgentIds((held) => avalonGroupPromoteCoordinator(held, lead.agentId))
                      }
                    >
                      {resolve(AVALON_GROUP_FORM.makeCoordinator)}
                    </Button>
                  ) : undefined
                }
                onChange={() => setAgentIds((held) => toggle(held, lead.agentId))}
              />
            );
          })}
        </ul>
      )}
      {filteredLeads.length > shownLeads.length ? (
        <div className="pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAgentsLimit((held) => held + AVALON_GROUP_PICKER_PAGE_SIZE)}
          >
            {resolve(AVALON_GROUP_FORM.showMore(filteredLeads.length - shownLeads.length))}
          </Button>
        </div>
      ) : null}
    </fieldset>
  );

  const stepTitle =
    step === 0
      ? AVALON_GROUP_FORM.newGroup
      : step === 1
        ? resolve(AVALON_GROUP_FORM.stepPeopleTitle)
        : resolve(AVALON_GROUP_FORM.stepAgentsTitle);
  const stepDescription =
    step === 0
      ? resolve(AVALON_GROUP_FORM.stepNameHint)
      : step === 1
        ? resolve(AVALON_GROUP_FORM.stepPeopleHint)
        : resolve(AVALON_GROUP_FORM.stepAgentsHint);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) discard.close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (creating && step < 2) advanceStep();
            else void save();
          }}
        >
          <DialogHeader>
            <div className="flex items-center justify-between gap-2">
              <DialogTitle>
                {creating
                  ? stepTitle
                  : invoiceReaders === undefined
                    ? AVALON_GROUP_FORM.addTo
                    : resolve(AVALON_GROUP_FORM.inviteReaders)}
              </DialogTitle>
              {creating ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {resolve(AVALON_GROUP_FORM.stepOf(step + 1, 3))}
                </span>
              ) : null}
            </div>
            <DialogDescription>
              {creating
                ? stepDescription
                : invoiceReaders === undefined
                  ? "They see only what is said after they join, not earlier messages."
                  : resolve(AVALON_GROUP_FORM.invoiceInvite)}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {creating ? (
                step === 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={nameId}>Name</Label>
                    <Input
                      id={nameId}
                      value={name}
                      maxLength={AVALON_GROUP_NAME_MAX}
                      autoFocus
                      onChange={(event) => {
                        setName(event.target.value);
                        setError(null);
                      }}
                    />
                  </div>
                ) : loading ? (
                  <p className="text-sm text-muted-foreground">{AVALON_GROUP_FORM.loading}</p>
                ) : step === 1 ? (
                  renderPeopleSection(false)
                ) : (
                  renderAgentsSection(false)
                )
              ) : loading ? (
                <p className="text-sm text-muted-foreground">{AVALON_GROUP_FORM.loading}</p>
              ) : leads.length === 0 && people.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {invoiceReaders === undefined
                    ? AVALON_GROUP_FORM.allAdded
                    : resolve(AVALON_GROUP_FORM.invoiceFull)}
                </p>
              ) : (
                <>
                  {people.length === 0 ? null : renderPeopleSection(true)}
                  {leads.length === 0 ? null : renderAgentsSection(true)}
                </>
              )}
              {error === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            {creating && step > 0 ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setStep((step - 1) as GroupStep)}
              >
                {resolve(AVALON_GROUP_FORM.back)}
              </Button>
            ) : (
              <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>
                Cancel
              </Button>
            )}
            {creating && step < 2 ? (
              <Button type="submit" disabled={busy || (step === 0 && !checked.ok)}>
                {resolve(AVALON_GROUP_FORM.next)}
              </Button>
            ) : (
              <Button type="submit" disabled={!canSave} aria-busy={busy}>
                {creating
                  ? resolve(AVALON_GROUP_FORM.createGroup)
                  : picked > 1
                    ? `Add ${picked}`
                    : "Add"}
              </Button>
            )}
          </DialogFooter>
        </form>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
