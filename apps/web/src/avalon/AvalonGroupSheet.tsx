import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CLEAR_CHAT_ACTION,
  AVALON_CLEAR_CHAT_TITLE,
  avalonClearChatBody,
} from "@t3tools/client-runtime/avalon/avalonClearChat";
import {
  AVALON_GROUP_NAME_MAX,
  avalonGroupClears,
  avalonGroupCountLabel,
  avalonGroupDeletes,
  avalonGroupManaged,
  avalonGroupMemberViews,
  avalonGroupNameCheck,
  avalonGroupProblem,
  type AvalonGroupMemberView,
  AVALON_GROUP_FORM,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { avalonChatPinned } from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  AVALON_COMPANY_CHAT_TEAM_ID,
  type AvalonChatMembersResult,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";
import { AVALON_TASK_DISCUSS_COPY } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import { useId, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Radio, RadioGroup } from "../components/ui/radio-group";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Switch } from "../components/ui/switch";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonClient } from "./avalonClient";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { AvalonPinSwitch } from "./AvalonPinSwitch";
import { AvalonTaskChatFace } from "./AvalonWorkStateIcon";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { announceAvalonClearKept, useAvalonClearPreview } from "./useAvalonClearPreview";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";

function Section(props: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{props.title}</h3>
      {props.children}
    </section>
  );
}

const noPeople = Atom.make(AsyncResult.initial<never, never>());
const ONLY_WHEN_NAMED = "only-when-named";

type Confirm = { readonly kind: "clear" } | { readonly kind: "delete" };

/** A group beside its chat: who is in it and which lead answers. The owner level changes both. */
export function AvalonGroupSheet(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly group: AvalonChatMembersResult;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: string | null;
  readonly muted: boolean;
  readonly hasPins?: boolean;
  /** Agents the host marks retired: still listed here, and never the one that answers. */
  readonly retiredAgents: ReadonlySet<string>;
}) {
  const { group, environmentId, orgId, personId } = props;
  const { chatId } = group.chat;
  // A task's chat is named by its task and lives and ends with it: no rename, no delete.
  const taskChat = group.chat.task !== undefined;
  const navigate = useNavigate();
  const resolve = useMessages();
  const people = useAtomValue(
    props.open ? avalonClient.people({ environmentId, input: { orgId } }) : noPeople,
  );
  const members = avalonGroupMemberViews(
    group,
    personId,
    props.retiredAgents,
    resolve,
    AsyncResult.isSuccess(people) ? people.value.people : [],
  );
  const leads = members.filter((member) => member.kind === "lead");
  // Only an agent still at work can be chosen to answer.
  const answerers = leads.filter((lead) => !lead.retired);
  const silent = leads.find((lead) => lead.answers && lead.retired) ?? null;
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const manages = avalonGroupManaged(group, { personId, ownerLevel });
  const clears = avalonGroupClears(group, { personId, ownerLevel });
  const deletes = avalonGroupDeletes(group, { personId, ownerLevel });
  // The host decides again on every call; this only hides what it would refuse.
  const canChange = useAtomValue(avalonClient.groupRename.permissionAtom(environmentId)) && manages;
  // Any agent at work, or none: a message that names no one goes to the one chosen.
  const choosesAnswerer = canChange && answerers.length > 0;
  const onlyWhenNamed = group.chat.defaultAnswerer === false;
  const answering = onlyWhenNamed ? null : (answerers.find((lead) => lead.answers) ?? null);
  const gt = useGT();
  const canMute = useAtomValue(avalonClient.mute.permissionAtom(environmentId));
  const mute = useAtomCommand(avalonClient.mute, { reportFailure: false });
  const rename = useAtomCommand(avalonClient.groupRename, { reportFailure: false });
  const setLead = useAtomCommand(avalonClient.groupSetLead, { reportFailure: false });
  const removeMember = useAtomCommand(avalonClient.groupRemoveMember, { reportFailure: false });
  const deleteGroup = useAtomCommand(avalonClient.groupDelete, { reportFailure: false });
  const canClear = useAtomValue(avalonClient.clear.permissionAtom(environmentId)) && clears;
  const clear = useAtomCommand(avalonClient.clear, { reportFailure: false });
  const clearPreview = useAvalonClearPreview(environmentId, chatId);
  const title = group.chat.title ?? "Group";
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A refusal shows by what was changed: who answers under its choice, anything else on top.
  const [problem, setProblem] = useState<string | null>(null);
  const [problemAt, setProblemAt] = useState<"top" | "answers">("top");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [savingName, setSavingName] = useState(false);
  const discard = useAvalonFormDiscard(
    props.open && name !== null && name.trim() !== title.trim(),
    () => setName(null),
    { saving: savingName },
  );
  const muteId = useId();
  const nameId = useId();

  /** Runs one change, then reads the group again; a refusal shows in the sheet. */
  const change = async <A, E>(
    doing: string,
    run: () => Promise<AsyncResult.AsyncResult<A, E>>,
    at: "top" | "answers" = "top",
  ) => {
    if (busy) return false;
    setBusy(true);
    setProblem(null);
    setProblemAt(at);
    const result = await run();
    setBusy(false);
    if (AsyncResult.isSuccess(result)) {
      appAtomRegistry.refresh(avalonClient.chatMembers({ environmentId, input: { chatId } }));
      return true;
    }
    setProblem(
      avalonGroupProblem(
        AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
        doing,
      ),
    );
    return false;
  };

  const saveName = async () => {
    const checked = avalonGroupNameCheck(name ?? title);
    setProblemAt("top");
    if (!checked.ok) return setProblem(checked.problem);
    if (checked.title === title) return setName(null);
    setSavingName(true);
    const done = await change("rename this group", () =>
      rename({ environmentId, input: { chatId, title: checked.title } }),
    );
    setSavingName(false);
    if (done) setName(null);
  };

  const removeNow = (member: AvalonGroupMemberView) =>
    void change(`remove ${member.name}`, () =>
      removeMember({ environmentId, input: { chatId, memberId: member.memberId } }),
    );

  const confirmed = async () => {
    const pending = confirm;
    setConfirm(null);
    if (pending === null) return;
    if (pending.kind === "clear") {
      let kept: number | undefined;
      const done = await change("clear this chat", () =>
        clear({ environmentId, input: { chatId } }).then((result) => {
          if (AsyncResult.isSuccess(result)) kept = result.value.keptFiles;
          return result;
        }),
      );
      // The chat behind the sheet is empty; only files a doc kept need saying.
      if (!done) return;
      announceAvalonClearKept(kept);
      props.onOpenChange(false);
      return;
    }
    const done = await change("delete this group", () =>
      deleteGroup({ environmentId, input: { chatId } }),
    );
    if (!done) return;
    props.onOpenChange(false);
    void navigate({ to: "/avalon" });
  };

  return (
    <Sheet
      open={props.open}
      onOpenChange={(open) =>
        open ? props.onOpenChange(true) : discard.askThen(() => props.onOpenChange(false))
      }
    >
      <SheetPopup side="right">
        <SheetHeader>
          <div className="flex items-center gap-3 pe-8">
            {group.chat.task === undefined ? (
              <AvalonAvatar avatar={{ kind: "group", seed: `chat:${chatId}` }} />
            ) : (
              <AvalonTaskChatFace state={group.chat.task.state} />
            )}
            <div className="flex min-w-0 flex-col">
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription>{avalonGroupCountLabel(members.length)}</SheetDescription>
            </div>
          </div>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5">
          {problem === null || problemAt !== "top" ? null : (
            <Alert variant="error">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          )}
          {canMute ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor={muteId}>Mute notifications</Label>
                <Switch
                  id={muteId}
                  checked={props.muted}
                  disabled={busy}
                  onCheckedChange={(muted) =>
                    void change("change notifications", () =>
                      mute({ environmentId, input: { chatId, muted } }),
                    )
                  }
                />
              </div>
              {
                // The company chat is always on top, so it offers no pin.
                group.chat.teamId === AVALON_COMPANY_CHAT_TEAM_ID || personId === null ? null : (
                  <AvalonPinSwitch
                    environmentId={environmentId}
                    chatId={chatId}
                    pinned={avalonChatPinned(group, new Set([personId]))}
                  />
                )
              }
            </div>
          ) : null}
          <Section title={resolve(AVALON_GROUP_FORM.readers)}>
            <ul className="flex flex-col gap-1">
              {members.map((member) => (
                <li key={member.memberId} className="flex min-h-9 items-center gap-3">
                  <AvalonAvatar avatar={member.avatar} size="sm" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm wrap-anywhere text-foreground">{member.name}</span>
                    {(choosesAnswerer && member.answers) || member.detail === null ? null : (
                      <span className="text-xs wrap-anywhere text-muted-foreground">
                        {member.detail}
                      </span>
                    )}
                    {canChange && member.holdsTask && member.kind !== "owner" && !member.you ? (
                      <span className="text-xs text-muted-foreground">
                        {resolve(AVALON_TASK_DISCUSS_COPY.holderStays)}
                      </span>
                    ) : null}
                  </div>
                  {canChange &&
                  member.kind !== "owner" &&
                  !member.you &&
                  !member.holdsTask &&
                  !member.keptIn ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      aria-label={`Remove ${member.name}`}
                      onClick={() => removeNow(member)}
                    >
                      Remove
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            {leads.length === 0 ? (
              <p className="text-xs text-muted-foreground">{AVALON_GROUP_FORM.noAgent}</p>
            ) : onlyWhenNamed && !choosesAnswerer && answerers.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                {gt`Agents here answer only when a message names them with @.`}
              </p>
            ) : null}
            {canChange ? (
              <Button
                size="sm"
                variant="outline"
                className="self-start"
                disabled={busy}
                onClick={() => {
                  props.onOpenChange(false);
                  appAtomRegistry.set(avalonPeoplePickAtom, null);
                  appAtomRegistry.set(avalonLeadFormAtom, null);
                  appAtomRegistry.set(avalonGroupFormAtom, { environmentId, orgId, chatId });
                }}
              >
                {group.invoiceReaders === undefined
                  ? AVALON_GROUP_FORM.addMembers
                  : resolve(AVALON_GROUP_FORM.inviteReaders)}
              </Button>
            ) : null}
          </Section>
          {choosesAnswerer ? (
            <Section title={resolve(AVALON_GROUP_FORM.answers)}>
              {silent === null ? null : (
                <p className="text-xs text-muted-foreground">
                  {silent.name} is retired, so nobody answers until you choose another agent.
                </p>
              )}
              <RadioGroup
                value={onlyWhenNamed ? ONLY_WHEN_NAMED : (answering?.memberId ?? "")}
                disabled={busy}
                onValueChange={(value) => {
                  if (value === ONLY_WHEN_NAMED) {
                    void change(
                      "change who answers",
                      () => setLead({ environmentId, input: { chatId, agentId: null } }),
                      "answers",
                    );
                    return;
                  }
                  const lead = leads.find((held) => held.memberId === value);
                  if (lead === undefined || lead.principal._tag !== "agent") return;
                  const { agentId } = lead.principal;
                  void change(
                    "change who answers",
                    () => setLead({ environmentId, input: { chatId, agentId } }),
                    "answers",
                  );
                }}
              >
                {answerers.map((lead) => (
                  <label key={lead.memberId} className="flex cursor-pointer items-center gap-3">
                    <Radio value={lead.memberId} />
                    <AvalonAvatar avatar={lead.avatar} size="sm" />
                    <span className="truncate text-sm text-foreground">{lead.name}</span>
                  </label>
                ))}
                <label className="flex cursor-pointer items-center gap-3">
                  <Radio value={ONLY_WHEN_NAMED} />
                  {/* Where the agents show their face, so the names line up. */}
                  <span aria-hidden className="size-6 shrink-0" />
                  <span className="truncate text-sm text-foreground">
                    {resolve(AVALON_GROUP_FORM.onlyWhenNamed)}
                  </span>
                </label>
              </RadioGroup>
              <p className="text-xs text-muted-foreground">
                {answering === null
                  ? resolve(AVALON_GROUP_FORM.onlyWhenNamedHint)
                  : gt`${{ name: answering.name }} answers a message that names no agent. Name another with @ to ask it instead.`}
              </p>
              {problem === null || problemAt !== "answers" ? null : (
                <Alert variant="error">
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              )}
            </Section>
          ) : null}
          {canChange && (!taskChat || canClear) ? (
            <Section title="Group">
              {name === null ? (
                <div className="flex flex-wrap gap-2">
                  {taskChat ? null : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setName(title)}
                    >
                      Rename group
                    </Button>
                  )}
                  {canClear ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        clearPreview.ask();
                        setConfirm({ kind: "clear" });
                      }}
                    >
                      {AVALON_CLEAR_CHAT_ACTION}
                    </Button>
                  ) : null}
                  {taskChat || !deletes ? null : (
                    <Button
                      size="sm"
                      variant="destructive-outline"
                      disabled={busy}
                      onClick={() => setConfirm({ kind: "delete" })}
                    >
                      Delete group
                    </Button>
                  )}
                </div>
              ) : (
                <form
                  className="flex flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveName();
                  }}
                >
                  <Label htmlFor={nameId}>Name</Label>
                  <Input
                    id={nameId}
                    value={name}
                    maxLength={AVALON_GROUP_NAME_MAX}
                    autoFocus
                    onChange={(event) => setName(event.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={busy}>
                      Save name
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={discard.close}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </Section>
          ) : null}
        </div>
        {discard.ask}
      </SheetPopup>
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "clear" ? AVALON_CLEAR_CHAT_TITLE : `Delete ${title}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "clear"
                ? avalonClearChatBody("group", clearPreview.kept, props.hasPins ? "some" : "none")
                : AVALON_GROUP_FORM.closeDetail}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button variant="destructive" onClick={() => void confirmed()}>
              {confirm?.kind === "clear" ? AVALON_CLEAR_CHAT_ACTION : "Delete group"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </Sheet>
  );
}
