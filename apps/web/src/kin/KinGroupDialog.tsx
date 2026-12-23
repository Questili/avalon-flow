import { useAtomValue } from "@effect/atom-react";
import {
  KIN_GROUP_FORM,
  KIN_GROUP_NAME_MAX,
  kinGroupAddWords,
  kinGroupAutoName,
  kinGroupChoices,
  kinGroupChoicesFound,
  kinGroupProblem,
  type KinGroupChoice,
} from "@t3tools/client-runtime/kin/kinGroups";
import { KIN_PEOPLE_CHAT } from "@t3tools/client-runtime/kin/kinPeopleChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinChatMembersResult } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { ScrollArea } from "../components/ui/scroll-area";
import { announce } from "../lib/announce";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { useKinFormDiscard } from "./KinFormDiscard";
import { kinGroupFormAtom, type KinGroupFormTarget } from "./kinGroupForm";
import { useKinHostAt } from "./useKinHost";
import { useKinReinvited } from "./useKinWork";
import { KinLoadFailed } from "./KinWorkParts";

const closeGroupForm = () => appAtomRegistry.set(kinGroupFormAtom, null);

type MembersResult = AsyncResult.AsyncResult<KinChatMembersResult, unknown> | null;
const noMembersAtom: Atom.Atom<MembersResult> = Atom.make<MembersResult>(null);

/** Seven rows and a line of picks: the list scrolls in it, so searching and picking move nothing. */
const ROWS_SHOWN = 7;

/** A new pick shows itself past two lines of them. */
const reveal = (pick: HTMLElement | null) => pick?.scrollIntoView({ block: "nearest" });

/** The new-group and add-to-group form, wherever it was opened from. Mounted once, on Kin's page. */
export function KinGroupDialogHost() {
  const target = useAtomValue(kinGroupFormAtom);
  if (target === null) return null;
  return <KinGroupDialog key={target.chatId ?? "new"} target={target} />;
}

function ChoiceRow(props: {
  readonly choice: KinGroupChoice;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: () => void;
}) {
  const { choice } = props;
  const id = useId();
  return (
    <li className="flex min-h-11 items-center gap-3 rounded-md px-2 hover:bg-accent">
      <Checkbox
        id={id}
        checked={props.checked}
        disabled={props.disabled || choice.waiting}
        onCheckedChange={props.onChange}
      />
      <label
        htmlFor={id}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 self-stretch"
      >
        <KinAvatar avatar={choice.avatar} size="sm" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm text-foreground">{choice.name}</span>
          {choice.line === null ? null : (
            <span className="truncate text-xs text-muted-foreground">{choice.line}</span>
          )}
        </span>
      </label>
    </li>
  );
}

function KinGroupDialog(props: { readonly target: KinGroupFormTarget }) {
  const { environmentId, orgId, chatId } = props.target;
  const creating = chatId === null;
  const navigate = useNavigate();
  const gt = useGT();
  const resolve = useMessages();
  const host = useKinHostAt(environmentId);
  const me = new Set<string>(
    host._tag === "host" && host.probe._tag === "ready"
      ? host.probe.orgs.me.map((entry) => entry.personId)
      : [],
  );
  const leadsAtom = kinClient.leads({ environmentId, input: { orgId } });
  const peopleAtom = kinClient.people({ environmentId, input: { orgId } });
  // A new group has no members to leave out of the list.
  const membersAtom =
    chatId === null ? null : kinClient.chatMembers({ environmentId, input: { chatId } });
  const leadsResult = useAtomValue(leadsAtom);
  const peopleResult = useAtomValue(peopleAtom);
  const membersResult = useAtomValue(membersAtom ?? noMembersAtom);
  const invited = useKinReinvited({ environmentId, orgId });
  const create = useAtomCommand(kinClient.groupCreate, { reportFailure: false });
  const add = useAtomCommand(kinClient.groupAddMember, { reportFailure: false });
  const [name, setName] = useState("");
  // In the order picked: the first agent answers messages that name none.
  const [pickedKeys, setPickedKeys] = useState<ReadonlyArray<string>>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();
  const searchRef = useRef<HTMLInputElement>(null);

  const group = membersResult === null ? null : Option.getOrNull(AsyncResult.value(membersResult));
  const people = Option.getOrNull(AsyncResult.value(peopleResult));
  const reads: ReadonlyArray<{
    readonly result: AsyncResult.AsyncResult<unknown, unknown>;
    readonly again: () => void;
  }> = [
    { result: peopleResult, again: () => appAtomRegistry.refresh(peopleAtom) },
    { result: leadsResult, again: () => appAtomRegistry.refresh(leadsAtom) },
    ...(membersAtom === null || membersResult === null
      ? []
      : [{ result: membersResult, again: () => appAtomRegistry.refresh(membersAtom) }]),
  ];
  const failed = reads.map(({ result }) => result).find(AsyncResult.isFailure);
  const loading = reads.some(({ result }) => AsyncResult.isInitial(result));
  // Without the group nobody can be offered: they may be in it already, or not allowed in.
  const choices =
    !creating && group === null
      ? []
      : kinGroupChoices(
          {
            leads: Option.getOrNull(AsyncResult.value(leadsResult)),
            people,
            invited,
            me,
            group,
          },
          resolve,
        );
  const picked = pickedKeys.flatMap((key) => choices.find((choice) => choice.key === key) ?? []);
  const found = kinGroupChoicesFound(choices, query);
  const maker = people?.people.find((person) => me.has(person.personId))?.displayName ?? null;
  const autoName = kinGroupAutoName(picked, maker);
  const words = creating ? null : kinGroupAddWords(group, resolve);
  const canSave = !busy && picked.length > 0;
  const discard = useKinFormDiscard(name.trim() !== "" || picked.length > 0, closeGroupForm);

  const toggle = (key: string) =>
    setPickedKeys((held) =>
      held.includes(key) ? held.filter((one) => one !== key) : [...held, key],
    );

  /** Return in the search picks its first match and clears it for the next name. */
  const pickFirst = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || query.trim() === "" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const first = found.find((choice) => !choice.waiting && !pickedKeys.includes(choice.key));
    if (first === undefined || busy) return;
    toggle(first.key);
    setQuery("");
    announce(gt`${{ name: first.name }} chosen`);
  };

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    const principals = picked.map((choice) => choice.principal);
    if (chatId === null) {
      const result = await create({
        environmentId,
        input: {
          orgId,
          title: name.trim() || autoName,
          agentIds: principals.flatMap((one) => (one._tag === "agent" ? [one.agentId] : [])),
          personIds: principals.flatMap((one) => (one._tag === "person" ? [one.personId] : [])),
        },
      });
      setBusy(false);
      if (result._tag !== "Success") {
        setError(kinGroupProblem(squashAtomCommandFailure(result), "make this group"));
        return;
      }
      closeGroupForm();
      void navigate({
        to: "/kin/$environmentId/$orgId/$chatId",
        params: { environmentId, orgId, chatId: result.value.chatId },
      });
      return;
    }
    for (const principal of principals) {
      const result = await add({ environmentId, input: { chatId, principal } });
      if (result._tag === "Success") continue;
      setBusy(false);
      // Those already added stay added; the list drops them so a second try adds only the rest.
      if (membersAtom !== null) appAtomRegistry.refresh(membersAtom);
      setError(kinGroupProblem(squashAtomCommandFailure(result), "add to this group"));
      return;
    }
    setBusy(false);
    if (membersAtom !== null) appAtomRegistry.refresh(membersAtom);
    closeGroupForm();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) discard.close();
      }}
    >
      <DialogPopup className="max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader className="-mb-3 max-sm:-mb-1">
            <DialogTitle>{words?.title ?? resolve(KIN_GROUP_FORM.newGroup)}</DialogTitle>
            {words === null || choices.length === 0 ? null : (
              <DialogDescription>{words.line}</DialogDescription>
            )}
          </DialogHeader>
          <div className="flex min-h-0 flex-col gap-3 px-6 pb-4">
            {failed === undefined ? null : (
              <KinLoadFailed
                what={resolve(KIN_GROUP_FORM.loadFailed)}
                cause={failed}
                onRetry={() => {
                  for (const { result, again } of reads) if (AsyncResult.isFailure(result)) again();
                }}
              />
            )}
            {choices.length === 0 && !loading ? (
              failed !== undefined ? null : (
                <p className="text-sm text-muted-foreground">
                  {words?.empty ?? `${KIN_PEOPLE_CHAT.noOne} ${KIN_PEOPLE_CHAT.noOneDetail}`}
                </p>
              )
            ) : (
              <>
                {creating ? (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={nameId}>{resolve(KIN_GROUP_FORM.name)}</Label>
                    <Input
                      id={nameId}
                      value={name}
                      placeholder={autoName || resolve(KIN_GROUP_FORM.nameOptional)}
                      maxLength={KIN_GROUP_NAME_MAX}
                      autoComplete="off"
                      disabled={busy}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </div>
                ) : null}
                <Input
                  ref={searchRef}
                  type="search"
                  autoFocus
                  autoComplete="off"
                  aria-label={resolve(KIN_GROUP_FORM.search)}
                  placeholder={resolve(KIN_GROUP_FORM.search)}
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={pickFirst}
                />
                <div
                  className="-mx-2 flex min-h-0 flex-col gap-2"
                  style={{
                    height: `${Math.min(choices.length || ROWS_SHOWN, ROWS_SHOWN) * 2.75 + 2.25}rem`,
                  }}
                >
                  <ScrollArea className="min-h-0 flex-1" scrollFade>
                    {found.length === 0 ? (
                      <p role="status" className="px-2 py-3 text-sm text-muted-foreground">
                        {resolve(loading ? KIN_GROUP_FORM.loading : KIN_PEOPLE_CHAT.noMatch)}
                      </p>
                    ) : (
                      <ul className="flex flex-col">
                        {found.map((choice) => (
                          <ChoiceRow
                            key={choice.key}
                            choice={choice}
                            checked={pickedKeys.includes(choice.key)}
                            disabled={busy}
                            onChange={() => toggle(choice.key)}
                          />
                        ))}
                      </ul>
                    )}
                  </ScrollArea>
                  {picked.length === 0 ? null : (
                    <ScrollArea className="h-auto max-h-17 shrink-0" scrollFade>
                      <ul
                        aria-label={resolve(KIN_GROUP_FORM.picked)}
                        className="flex flex-wrap gap-1.5 px-2"
                      >
                        {picked.map((choice) => (
                          <li key={choice.key} ref={reveal} className="flex max-w-full min-w-0">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              className="max-w-full"
                              disabled={busy}
                              aria-label={gt`Remove ${{ name: choice.name }}`}
                              onClick={(event) => {
                                toggle(choice.key);
                                // From the keyboard, the focused button is gone.
                                if (event.detail === 0) searchRef.current?.focus();
                              }}
                            >
                              <KinAvatar avatar={choice.avatar} size="xs" />
                              <span className="min-w-0 truncate">{choice.name}</span>
                              <XIcon />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </ScrollArea>
                  )}
                </div>
              </>
            )}
            {error === null ? null : (
              <Alert variant="error">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>
              {gt`Cancel`}
            </Button>
            <Button type="submit" disabled={!canSave} aria-busy={busy}>
              {resolve(creating ? KIN_GROUP_FORM.create : KIN_GROUP_FORM.add)}
            </Button>
          </DialogFooter>
        </form>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
