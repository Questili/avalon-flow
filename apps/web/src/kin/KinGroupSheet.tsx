import { useAtomValue } from "@effect/atom-react";
import {
  KIN_CLEAR_CHAT_ACTION,
  KIN_CLEAR_CHAT_TITLE,
  kinClearChatBody,
} from "@t3tools/client-runtime/kin/kinClearChat";
import {
  KIN_GROUP_NAME_MAX,
  kinGroupClears,
  kinGroupCountLabel,
  kinGroupDeletes,
  kinGroupManaged,
  kinGroupMemberViews,
  kinGroupNameCheck,
  kinGroupProblem,
  type KinGroupMemberView,
  KIN_GROUP_FORM,
} from "@t3tools/client-runtime/kin/kinGroups";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { kinChatPinned } from "@t3tools/client-runtime/kin/kinScreenState";
import {
  KIN_COMPANY_CHAT_TEAM_ID,
  type EnvironmentId,
  type KinChatMembersResult,
  type KinOrgId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { KIN_TASK_DISCUSS_COPY } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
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
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { KinPinSwitch } from "./KinPinSwitch";
import { KinTaskChatFace } from "./KinWorkStateIcon";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { announceKinClearKept, useKinClearPreview } from "./useKinClearPreview";
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom } from "./kinLeadForm";
import { kinPeoplePickAtom } from "./kinPeoplePickerState";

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
export function KinGroupSheet(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly group: KinChatMembersResult;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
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
    props.open ? kinClient.people({ environmentId, input: { orgId } }) : noPeople,
  );
  const members = kinGroupMemberViews(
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
  const ownerLevel = useKinOwnerLevel(environmentId);
  const manages = kinGroupManaged(group, { personId, ownerLevel });
  const clears = kinGroupClears(group, { personId, ownerLevel });
  const deletes = kinGroupDeletes(group, { personId, ownerLevel });
  // The host decides again on every call; this only hides what it would refuse.
  const canChange = useAtomValue(kinClient.groupRename.permissionAtom(environmentId)) && manages;
  // Any agent at work, or none: a message that names no one goes to the one chosen.
  const choosesAnswerer = canChange && answerers.length > 0;
  const onlyWhenNamed = group.chat.defaultAnswerer === false;
  const answering = onlyWhenNamed ? null : (answerers.find((lead) => lead.answers) ?? null);
  const gt = useGT();
  const canMute = useAtomValue(kinClient.mute.permissionAtom(environmentId));
  const mute = useAtomCommand(kinClient.mute, { reportFailure: false });
  const rename = useAtomCommand(kinClient.groupRename, { reportFailure: false });
  const setLead = useAtomCommand(kinClient.groupSetLead, { reportFailure: false });
  const removeMember = useAtomCommand(kinClient.groupRemoveMember, { reportFailure: false });
  const deleteGroup = useAtomCommand(kinClient.groupDelete, { reportFailure: false });
  const canClear = useAtomValue(kinClient.clear.permissionAtom(environmentId)) && clears;
  const clear = useAtomCommand(kinClient.clear, { reportFailure: false });
  const clearPreview = useKinClearPreview(environmentId, chatId);
  const title = group.chat.title ?? "Group";
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A refusal shows by what was changed: who answers under its choice, anything else on top.
  const [problem, setProblem] = useState<string | null>(null);
  const [problemAt, setProblemAt] = useState<"top" | "answers">("top");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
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
      appAtomRegistry.refresh(kinClient.chatMembers({ environmentId, input: { chatId } }));
      return true;
    }
    setProblem(
      kinGroupProblem(
        AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
        doing,
      ),
    );
    return false;
  };

  const saveName = async () => {
    const checked = kinGroupNameCheck(name ?? title);
    setProblemAt("top");
    if (!checked.ok) return setProblem(checked.problem);
    if (checked.title === title) return setName(null);
    const done = await change("rename this group", () =>
      rename({ environmentId, input: { chatId, title: checked.title } }),
    );
    if (done) setName(null);
  };

  const removeNow = (member: KinGroupMemberView) =>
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
      announceKinClearKept(kept);
      props.onOpenChange(false);
      return;
    }
    const done = await change("delete this group", () =>
      deleteGroup({ environmentId, input: { chatId } }),
    );
    if (!done) return;
    props.onOpenChange(false);
    void navigate({ to: "/kin" });
  };

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetPopup side="right">
        <SheetHeader>
          <div className="flex items-center gap-3 pe-8">
            {group.chat.task === undefined ? (
              <KinAvatar avatar={{ kind: "group", seed: `chat:${chatId}` }} />
            ) : (
              <KinTaskChatFace state={group.chat.task.state} />
            )}
            <div className="flex min-w-0 flex-col">
              <SheetTitle>{title}</SheetTitle>
              <SheetDescription>{kinGroupCountLabel(members.length)}</SheetDescription>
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
                group.chat.teamId === KIN_COMPANY_CHAT_TEAM_ID || personId === null ? null : (
                  <KinPinSwitch
                    environmentId={environmentId}
                    chatId={chatId}
                    pinned={kinChatPinned(group, new Set([personId]))}
                  />
                )
              }
            </div>
          ) : null}
          <Section title={resolve(KIN_GROUP_FORM.readers)}>
            <ul className="flex flex-col gap-1">
              {members.map((member) => (
                <li key={member.memberId} className="flex min-h-9 items-center gap-3">
                  <KinAvatar avatar={member.avatar} size="sm" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm wrap-anywhere text-foreground">{member.name}</span>
                    {(choosesAnswerer && member.answers) || member.detail === null ? null : (
                      <span className="text-xs wrap-anywhere text-muted-foreground">
                        {member.detail}
                      </span>
                    )}
                    {canChange && member.holdsTask && member.kind !== "owner" && !member.you ? (
                      <span className="text-xs text-muted-foreground">
                        {resolve(KIN_TASK_DISCUSS_COPY.holderStays)}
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
              <p className="text-xs text-muted-foreground">{KIN_GROUP_FORM.noAgent}</p>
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
                  appAtomRegistry.set(kinPeoplePickAtom, null);
                  appAtomRegistry.set(kinLeadFormAtom, null);
                  appAtomRegistry.set(kinGroupFormAtom, { environmentId, orgId, chatId });
                }}
              >
                {group.invoiceReaders === undefined
                  ? KIN_GROUP_FORM.addMembers
                  : resolve(KIN_GROUP_FORM.inviteReaders)}
              </Button>
            ) : null}
          </Section>
          {choosesAnswerer ? (
            <Section title={resolve(KIN_GROUP_FORM.answers)}>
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
                    <KinAvatar avatar={lead.avatar} size="sm" />
                    <span className="truncate text-sm text-foreground">{lead.name}</span>
                  </label>
                ))}
                <label className="flex cursor-pointer items-center gap-3">
                  <Radio value={ONLY_WHEN_NAMED} />
                  {/* Where the agents show their face, so the names line up. */}
                  <span aria-hidden className="size-6 shrink-0" />
                  <span className="truncate text-sm text-foreground">
                    {resolve(KIN_GROUP_FORM.onlyWhenNamed)}
                  </span>
                </label>
              </RadioGroup>
              <p className="text-xs text-muted-foreground">
                {answering === null
                  ? resolve(KIN_GROUP_FORM.onlyWhenNamedHint)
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
                      {KIN_CLEAR_CHAT_ACTION}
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
                    maxLength={KIN_GROUP_NAME_MAX}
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
                      onClick={() => setName(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </Section>
          ) : null}
        </div>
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
              {confirm?.kind === "clear" ? KIN_CLEAR_CHAT_TITLE : `Delete ${title}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "clear"
                ? kinClearChatBody("group", clearPreview.kept, props.hasPins ? "some" : "none")
                : KIN_GROUP_FORM.closeDetail}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button variant="destructive" onClick={() => void confirmed()}>
              {confirm?.kind === "clear" ? KIN_CLEAR_CHAT_ACTION : "Delete group"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </Sheet>
  );
}
