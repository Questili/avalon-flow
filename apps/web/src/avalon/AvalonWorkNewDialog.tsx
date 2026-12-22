import { TALK, makeAvalonTaskTalk } from "@t3tools/client-runtime/avalon/react/avalonTaskTalk";
import { avalonHookApp } from "./avalonHookApp";
import { useAvalonOpenChat } from "./useAvalonOpenChat";
import { useGT, useMessages } from "gt-react";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_WORK_NEW_COPY,
  AVALON_WORK_NOTES_MAX,
  createAvalonWorkActions,
  AVALON_WORK_REPEAT,
  avalonRepeatText,
  avalonSameRepeat,
  avalonWorkAssignees,
  avalonWorkDayOf,
  avalonWorkDueLabel,
  avalonWorkDraftCheck,
  avalonWorkDraftHint,
  avalonWorkDraftHolder,
  avalonWorkDraftWords,
  avalonWorkTitleCount,
  avalonWorkTitleTooLong,
  type AvalonWorkDraft,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { useAtomValue } from "@effect/atom-react";
import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  AVALON_SHORT_FORMS,
  avalonNewTaskChoices,
  avalonShortFormFold,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AVALON_PEOPLE_PICKER } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  AVALON_TASK_WITH,
  avalonTaskWith,
  avalonTaskWithChoices,
} from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import {
  avalonWorkDraftAssigned,
  avalonWorkDraftDropHolder,
  avalonWorkToggleAssignee,
} from "@t3tools/client-runtime/avalon/avalonWorkDraft";
import type { AvalonRecordKey } from "@t3tools/contracts";
import { CalendarIcon, ChevronsUpDownIcon, PlusIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { weekStartsOn } from "../timestampFormat";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Menu, MenuPopup, MenuTrigger } from "../components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Calendar } from "../components/ui/calendar";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { Textarea } from "../components/ui/textarea";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { randomUUID } from "../lib/utils";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonClient } from "./avalonClient";
import { useAvalonRoutedFormDiscard } from "./AvalonFormDiscard";
import { AvalonPeoplePickerButton } from "./AvalonPeoplePicker";
import { AvalonPlaceCombobox } from "./AvalonPlaceCombobox";
import { AvalonWorkSection } from "./AvalonWorkParts";
import {
  type AvalonWorkChoices,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";

const NONE = "none";

/** A short form: what, who and when. Anything longer is better said to a lead in chat. */
export function AvalonWorkNewDialog(
  props: AvalonWorkTarget & {
    readonly directory: AvalonWorkDirectory;
    /** The clients and projects it can go under; null on a host without them. */
    readonly choices: AvalonWorkChoices | null;
    /** Where the form starts: blank, or already about a client or a project. */
    readonly start: AvalonWorkDraft;
    readonly onAdded: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId } = props;
  const { orgs, people, joined, invited, names } = props.directory;
  const create = useAtomCommand(avalonClient.workCreate, { reportFailure: false });
  const assign = useAtomCommand(avalonClient.workAssign, { reportFailure: false });
  const [actions] = useState(() =>
    createAvalonWorkActions({
      orgId,
      create: (input) => create({ environmentId, input }),
      assign: (input) => assign({ environmentId, input }),
      reread: () => undefined,
    }),
  );
  // One id for the form's life: trying again after a dropped answer never adds a second task.
  const [requestId] = useState(randomUUID);
  const [today] = useState(() => avalonWorkDayOf(avalonNow()));
  const [dueOpen, setDueOpen] = useState(false);
  const [start] = useState<AvalonWorkDraft>(props.start);
  const [draft, setDraft] = useState<AvalonWorkDraft>(props.start);
  const [talking, setTalking] = useState(false);
  const gt = useGT();
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const discard = useAvalonRoutedFormDiscard(avalonFormTyped(start, draft), props.onClose);
  const titleId = useId();
  const titleCountId = useId();
  const dueId = useId();
  const notesId = useId();
  const fromId = useId();
  const assignees = avalonWorkAssignees({
    orgs,
    orgId,
    people,
    joined,
    invited,
    names,
    current: null,
  });
  const everyone = [...assignees.people, ...assignees.leads];
  const mine = assignees.people[0]?.key ?? null;
  const { ownerKey, alsoOn, full: withFull } = avalonWorkDraftAssigned(draft, mine);
  const holder = everyone.find((row) => row.key === ownerKey);
  const shownWith = avalonTaskWith({ item: { alsoOn }, names, edit: true, change: true });
  const withChoices = avalonTaskWithChoices(assignees, {
    owner: holder?.principal ?? draft.owner,
    alsoOn,
  });
  const hasMorePeople = withChoices.people.length > 0 || withChoices.leads.length > 0;
  const removePrimary = () => setDraft(avalonWorkDraftDropHolder(draft, mine));
  const checked = avalonWorkDraftCheck(draft);
  const hint = avalonWorkDraftHint(draft, names);
  const words = avalonWorkDraftWords(draft);
  const titleCount = avalonWorkTitleCount(draft.title);
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  const choices = props.choices === null ? null : avalonNewTaskChoices(props.choices, me);
  // Repeats, client, project and notes wait under More; it opens on what the form started with.
  const fold = avalonShortFormFold("task", {
    absent: [
      "with",
      ...(choices === null || (choices.clients.length === 0 && draft.party === null)
        ? (["client"] as const)
        : []),
      ...(choices === null || (choices.projects.length === 0 && draft.project === null)
        ? (["project"] as const)
        : []),
    ],
  });
  const [moreOpen, setMoreOpen] = useState(
    props.start.party !== null || props.start.project !== null,
  );

  const save = async () => {
    if (busy) return;
    if (!checked.ok) return setProblem(checked.problem);
    setBusy(true);
    setProblem(null);
    const outcome = await actions.add(checked.input, requestId);
    setBusy(false);
    if (outcome.ok) {
      discard.release();
      props.onAdded(outcome.item.key);
    } else setProblem(outcome.problem);
  };

  const primaryPicker = (
    <AvalonPeoplePickerButton
      choices={assignees}
      me={names.me}
      agentLine={AVALON_PEOPLE_PICKER.agentStarts}
      onPick={(picked) =>
        setDraft(
          avalonWorkDraftHolder(draft, picked.key === mine ? null : picked.principal, names.me),
        )
      }
      trigger={
        <Button
          type="button"
          size={alsoOn.length === 0 ? "default" : "sm"}
          variant={alsoOn.length === 0 ? "outline" : "ghost"}
          aria-label={`${AVALON_WORK_NEW_COPY.ownerLabel}: ${holder?.name ?? "You"}`}
        >
          {holder === undefined ? null : <AvalonAvatar avatar={holder.avatar} size="xs" />}
          <span className="max-w-44 truncate text-start">{holder?.name ?? "You"}</span>
          <ChevronsUpDownIcon />
        </Button>
      }
    />
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (talking) setTalking(false);
          else discard.close();
        }
      }}
    >
      <DialogPopup className="max-w-lg">
        {talking ? (
          <TaskConversation
            target={props}
            draft={draft}
            change={setDraft}
            back={() => setTalking(false)}
          />
        ) : (
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <DialogHeader>
              <DialogTitle>{words.title}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={titleId}>{words.titleLabel}</Label>
                  <Input
                    id={titleId}
                    value={draft.title}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
                    }}
                    autoComplete="off"
                    autoFocus
                    aria-describedby={titleCount === null ? undefined : titleCountId}
                    aria-invalid={avalonWorkTitleTooLong(draft.title) || undefined}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  />
                  {titleCount === null ? null : (
                    <p
                      id={titleCountId}
                      className={
                        avalonWorkTitleTooLong(draft.title)
                          ? "text-xs text-destructive-foreground tabular-nums"
                          : "text-xs text-muted-foreground tabular-nums"
                      }
                    >
                      {titleCount}
                    </p>
                  )}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>{AVALON_WORK_NEW_COPY.ownerLabel}</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    {alsoOn.length === 0 ? (
                      primaryPicker
                    ) : (
                      <span className="inline-flex min-w-0 items-center rounded-md border border-border bg-muted/40 pe-0.5">
                        {primaryPicker}
                        {holder === undefined ? null : (
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={AVALON_TASK_WITH.remove(holder.name)}
                            onClick={removePrimary}
                          >
                            <XIcon />
                          </Button>
                        )}
                      </span>
                    )}
                    {shownWith.people.map((who) => (
                      <span
                        key={who.key}
                        className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-muted/40 py-1 ps-2.5 pe-1 text-sm"
                      >
                        <AvalonAvatar avatar={who.avatar} size="xs" />
                        <span className="max-w-40 truncate text-foreground">{who.name}</span>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={AVALON_TASK_WITH.remove(who.name)}
                          onClick={() => setDraft(avalonWorkToggleAssignee(draft, who, mine))}
                        >
                          <XIcon />
                        </Button>
                      </span>
                    ))}
                    {withFull ? (
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={gt`Add person`}
                            />
                          }
                        >
                          <PlusIcon />
                          {gt`Add`}
                        </MenuTrigger>
                        <MenuPopup align="start">
                          <p className="max-w-64 px-2 py-1.5 text-xs text-muted-foreground">
                            {AVALON_TASK_WITH.full}
                          </p>
                        </MenuPopup>
                      </Menu>
                    ) : hasMorePeople ? (
                      <AvalonPeoplePickerButton
                        choices={withChoices}
                        me={names.me}
                        agentLine={null}
                        onPick={(picked) => setDraft(avalonWorkToggleAssignee(draft, picked, mine))}
                        trigger={
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={gt`Add person`}
                          >
                            <PlusIcon />
                            {gt`Add`}
                          </Button>
                        }
                      />
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-col gap-1.5 sm:max-w-[calc(50%-0.5rem)]">
                  <Label id={dueId}>{AVALON_WORK_NEW_COPY.dueLabel}</Label>
                  <Popover open={dueOpen} onOpenChange={setDueOpen}>
                    <PopoverTrigger
                      render={<Button type="button" variant="outline" aria-labelledby={dueId} />}
                    >
                      <CalendarIcon aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-start">
                        {draft.due === null
                          ? AVALON_WORK_COPY.pickDate
                          : avalonWorkDueLabel(draft.due, avalonNow())}
                      </span>
                    </PopoverTrigger>
                    <PopoverPopup align="start" touchBackdrop>
                      <Calendar
                        mode="single"
                        {...(weekStartsOn === undefined ? {} : { weekStartsOn })}
                        selected={
                          draft.due === null ? undefined : new Date(`${draft.due}T00:00:00`)
                        }
                        defaultMonth={
                          draft.due === null
                            ? new Date(`${today}T00:00:00`)
                            : new Date(`${draft.due}T00:00:00`)
                        }
                        disabled={{ before: new Date(`${today}T00:00:00`) }}
                        onSelect={(date) => {
                          setDueOpen(false);
                          setDraft({
                            ...draft,
                            due: date === undefined ? null : avalonWorkDayOf(date),
                          });
                        }}
                      />
                      {draft.due === null ? null : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDueOpen(false);
                            setDraft({ ...draft, due: null });
                          }}
                        >
                          {AVALON_WORK_COPY.noDate}
                        </Button>
                      )}
                    </PopoverPopup>
                  </Popover>
                </div>
                {hint === null ? null : <p className="text-xs text-muted-foreground">{hint}</p>}
                <AvalonWorkSection
                  title={AVALON_SHORT_FORMS.more}
                  fold={{ summary: fold.moreLine, open: moreOpen, onOpenChange: setMoreOpen }}
                >
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                      <Label>{AVALON_WORK_REPEAT.label}</Label>
                      <Select
                        value={
                          AVALON_WORK_REPEAT.choices.find((choice) =>
                            avalonSameRepeat(choice.rule, draft.repeat),
                          )?.label ?? NONE
                        }
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            repeat:
                              AVALON_WORK_REPEAT.choices.find((choice) => choice.label === value)
                                ?.rule ?? null,
                          })
                        }
                      >
                        <SelectTrigger
                          className="w-full min-w-0"
                          aria-label={AVALON_WORK_REPEAT.label}
                        >
                          <SelectValue>
                            {draft.repeat === null
                              ? AVALON_WORK_REPEAT.never
                              : avalonRepeatText(draft.repeat)}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup alignItemWithTrigger={false}>
                          <SelectItem value={NONE}>{AVALON_WORK_REPEAT.never}</SelectItem>
                          {AVALON_WORK_REPEAT.choices.map((choice) => (
                            <SelectItem key={choice.label} value={choice.label}>
                              {choice.label}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                    {draft.repeat === null || problem !== null ? null : (
                      <p className="text-xs text-muted-foreground">
                        {draft.due === null ? AVALON_WORK_REPEAT.needsDue : AVALON_WORK_REPEAT.note}
                      </p>
                    )}
                    {choices === null ? null : (
                      <div className="grid gap-4 sm:grid-cols-2">
                        {choices.clients.length === 0 && draft.party === null ? null : (
                          <AvalonPlaceCombobox
                            target={{ environmentId, orgId }}
                            noun="client"
                            label={AVALON_WORK_NEW_COPY.clientLabel}
                            value={draft.party}
                            choices={choices.clients}
                            // A deal belongs to its client: another client leaves it.
                            onChange={(party) => setDraft({ ...draft, party, deal: null })}
                          />
                        )}
                        {choices.projects.length === 0 && draft.project === null ? null : (
                          <AvalonPlaceCombobox
                            target={{ environmentId, orgId }}
                            noun="project"
                            forTask
                            label={AVALON_WORK_NEW_COPY.projectLabel}
                            value={draft.project}
                            choices={choices.projects}
                            onChange={(project) => setDraft({ ...draft, project })}
                          />
                        )}
                      </div>
                    )}
                    {choices === null || draft.party === null ? null : (
                      <div className="flex flex-col gap-1.5">
                        <Label>{AVALON_WORK_NEW_COPY.sideLabel}</Label>
                        <ToggleGroup
                          aria-label={AVALON_WORK_NEW_COPY.sideLabel}
                          value={draft.side === null ? [] : [draft.side]}
                          onValueChange={(value) => {
                            // Neither pressed is a plain task about the client, not an obligation.
                            const side = value[0];
                            setDraft({
                              ...draft,
                              side: side === "ours" || side === "theirs" ? side : null,
                            });
                          }}
                        >
                          <Toggle value="ours">{AVALON_WORK_NEW_COPY.sideOurs}</Toggle>
                          <Toggle value="theirs">{AVALON_WORK_NEW_COPY.sideTheirs}</Toggle>
                        </ToggleGroup>
                      </div>
                    )}
                    {draft.deal == null || draft.party === null ? null : (
                      <p className="text-sm text-muted-foreground">
                        {AVALON_WORK_NEW_COPY.dealLabel}: {draft.deal.title}
                      </p>
                    )}
                    {draft.party === null || draft.side === null ? null : (
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={fromId}>{AVALON_WORK_NEW_COPY.fromLabel}</Label>
                        <Input
                          id={fromId}
                          value={draft.from ?? ""}
                          placeholder={AVALON_WORK_NEW_COPY.fromPlaceholder}
                          onChange={(event) => setDraft({ ...draft, from: event.target.value })}
                        />
                      </div>
                    )}
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={notesId}>{AVALON_WORK_NEW_COPY.notesLabel}</Label>
                      <Textarea
                        id={notesId}
                        rows={3}
                        value={draft.notes}
                        maxLength={AVALON_WORK_NOTES_MAX}
                        placeholder={AVALON_WORK_NEW_COPY.notesPlaceholder}
                        onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
                      />
                    </div>
                  </div>
                </AvalonWorkSection>
                {problem === null ? null : (
                  <Alert variant="error">
                    <AlertDescription>{problem}</AlertDescription>
                  </Alert>
                )}
              </div>
            </DialogPanel>
            <DialogFooter>
              {draft.side === null && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setTalking(true)}
                >
                  {m(TALK.start)}
                </Button>
              )}
              <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>
                Cancel
              </Button>
              <Button type="submit" disabled={draft.title.trim() === "" || busy} aria-busy={busy}>
                {AVALON_WORK_NEW_COPY.submit}
              </Button>
            </DialogFooter>
          </form>
        )}
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}

const useTaskTalk = makeAvalonTaskTalk(avalonHookApp);
function TaskConversation({
  target,
  draft,
  change,
  back,
}: {
  target: AvalonWorkTarget;
  draft: AvalonWorkDraft;
  change: (next: AvalonWorkDraft) => void;
  back: () => void;
}) {
  const m = useMessages();
  const talk = useTaskTalk(target, draft, m);
  const open = useAvalonOpenChat();
  const locked = talk.busy || talk.sent !== null;
  const show = () => {
    if (talk.sent) open(target.environmentId, target.orgId, talk.sent);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{m(TALK.start)}</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3">
          <p className="whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground">
            {talk.context}
          </p>
          <Textarea
            aria-label={m(TALK.message)}
            placeholder={m(TALK.message)}
            value={draft.title}
            disabled={locked}
            autoFocus
            onChange={(e) => change({ ...draft, title: e.target.value })}
          />
          {draft.notes && (
            <p className="whitespace-pre-wrap wrap-anywhere text-sm">{draft.notes}</p>
          )}
          <p className="text-sm">{talk.agents.length ? m(TALK.who) : talk.empty}</p>
          <div className="flex flex-wrap gap-2">
            {talk.agents.map((a) => (
              <Button
                key={a.agentId}
                type="button"
                variant={talk.selected === a ? "default" : "outline"}
                disabled={locked}
                aria-pressed={talk.selected === a}
                onClick={() => talk.pick(a.agentId)}
              >
                <span className="max-w-52 truncate">{a.name}</span>
              </Button>
            ))}
          </div>
          {talk.problem && (
            <Alert variant="error">
              <AlertDescription>{talk.problem}</AlertDescription>
            </Alert>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={talk.busy} onClick={back}>
          {m(TALK.back)}
        </Button>
        {talk.sent ? (
          <Button type="button" onClick={show}>
            {m(TALK.open)}
          </Button>
        ) : (
          <Button type="button" disabled={talk.disabled} onClick={() => void talk.send()}>
            {m(TALK.send)}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
