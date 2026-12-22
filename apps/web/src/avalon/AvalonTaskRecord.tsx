import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_TASK_LINK,
  AVALON_TASK_RECORD,
  AVALON_TASK_WITH,
  type AvalonActivityIcon,
  type AvalonNextStepView,
  type AvalonRecordChipTone,
  type avalonTaskWith,
  avalonProjectNoteLine,
  avalonTaskActivity,
  avalonTaskActivityFold,
  avalonTaskEarlier,
  type AvalonTaskEarlier,
  avalonTaskLinkProblem,
  avalonActivityTail,
} from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { useAvalonPendingGuard } from "@t3tools/client-runtime/avalon/react/avalonPendingGuard";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonRecordDetail, AvalonRecordKey } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import {
  CalendarIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDotIcon,
  ClockIcon,
  FileTextIcon,
  FolderIcon,
  LinkIcon,
  PencilIcon,
  PlusIcon,
  UserIcon,
  XIcon,
} from "lucide-react";
import { useId, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { AvalonConfirm } from "./AvalonConfirm";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonPeoplePickerButton } from "./AvalonPeoplePicker";
import { avalonClient } from "./avalonClient";
import { useAvalonHostAt } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

type TaskTarget = AvalonWorkTarget & { readonly itemKey: AvalonRecordKey };

const WAITING = {
  send: AVALON_TASK_RECORD.waitingSend,
  question: AVALON_TASK_RECORD.waitingQuestion,
};

const itemAtomOf = (target: TaskTarget) =>
  avalonClient.workItem({
    environmentId: target.environmentId,
    input: { orgId: target.orgId, key: target.itemKey },
  });

const CHIP: Record<
  AvalonRecordChipTone,
  {
    readonly variant: "warning" | "info" | "error" | "success" | "secondary";
    readonly Icon: typeof ClockIcon;
  }
> = {
  wait: { variant: "warning", Icon: ClockIcon },
  doing: { variant: "info", Icon: CircleDotIcon },
  late: { variant: "error", Icon: CircleAlertIcon },
  done: { variant: "success", Icon: CircleCheckIcon },
  plain: { variant: "secondary", Icon: CircleDotIcon },
};

/** Where the task stands for this viewer, in a word or two, above its title. */
export function AvalonRecordChip(props: {
  readonly tone: AvalonRecordChipTone;
  readonly label: string;
}) {
  const { variant, Icon } = CHIP[props.tone];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden />
      {props.label}
    </Badge>
  );
}

/**
 * The one thing that moves the task for this viewer, under its title: who has the move, their
 * latest words, the draft or question waiting on it, and its actions (`children`).
 */
export function AvalonNextStepCard(props: {
  readonly step: AvalonNextStepView;
  readonly footnote: string | null;
  /** The card's first line in place of who and what: a task's holder and due buttons. */
  readonly head?: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  const { step } = props;
  return (
    <section
      aria-label="Next step"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      {props.head ?? <AvalonNextStepWho step={step} />}
      {step.words === null ? null : (
        <p className="whitespace-pre-wrap text-sm text-foreground">“{step.words}”</p>
      )}
      {step.waiting === null ? null : (
        <div className="flex flex-col gap-1 rounded-lg bg-muted/60 px-3 py-2.5 text-sm">
          <p className="text-xs text-muted-foreground">{WAITING[step.waiting.kind]}</p>
          <p className="line-clamp-3 text-foreground">{step.waiting.preview}</p>
          {step.waiting.files.map((file) => (
            <p
              key={file.name}
              className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
            >
              <FileTextIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{file.name}</span>
            </p>
          ))}
        </div>
      )}
      {props.children}
      {[step.note, props.footnote].map((line) =>
        line === null ? null : (
          <p key={line} className="text-xs text-muted-foreground">
            {line}
          </p>
        ),
      )}
    </section>
  );
}

/** Who has the move and what they did, as the card's first line says it. */
export function AvalonNextStepWho(props: { readonly step: AvalonNextStepView }) {
  const { step } = props;
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
      {step.who === null ? null : <AvalonAvatar avatar={step.who.avatar} size="xs" />}
      <span className="min-w-0 text-start">
        {step.who === null ? null : (
          <span className="font-medium text-foreground">{step.who.name} </span>
        )}
        {step.line}
        {step.when === null ? null : ` · ${step.when}`}
      </span>
    </span>
  );
}

const ACTIVITY_ICON: Record<AvalonActivityIcon, typeof ClockIcon> = {
  made: PlusIcon,
  gave: UserIcon,
  due: CalendarIcon,
  brief: PencilIcon,
  title: PencilIcon,
  state: CircleCheckIcon,
  link: LinkIcon,
  change: PencilIcon,
};

/**
 * A task's Activity: what changed on it, oldest first, with earlier changes read on asking. Its
 * conversation is in its chat (`AvalonTaskDiscussCard`).
 */
export function AvalonTaskActivity(
  props: TaskTarget & {
    readonly item: Pick<AvalonRecordDetail, "changes" | "olderChanges" | "projectNote">;
    readonly names: AvalonWorkNames;
    readonly now: Date;
    readonly note: string | null;
    /** Why its holder has it, quoted under the hand-over (`avalonTaskActivity`). */
    readonly reason?: string | null;
    readonly onOpenProject: (key: AvalonRecordKey) => void;
  },
) {
  const m = useMessages();
  const { environmentId, orgId, itemKey, names } = props;
  const gt = useGT();
  const olderFailed = gt`Earlier changes didn't load.`;
  const [earlier, setEarlier] = useState<AvalonTaskEarlier | null>(null);
  const [open, setOpen] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const readOlder = useAtomCommand(avalonClient.workGet, { reportFailure: false });
  const host = useAvalonHostAt(environmentId);
  const connected = host._tag === "host" && host.connected;
  const pages = avalonTaskEarlier(props.item, earlier);
  const lines = avalonTaskActivity(
    { changes: pages.changes },
    names,
    props.now,
    props.reason ?? null,
  );
  const fold = avalonTaskActivityFold(lines, { open, older: pages.older });

  const loadOlder = async () => {
    setLoadingOlder(true);
    setProblem(null);
    const req = pages.read();
    const outcome = await readOlder({
      environmentId,
      input: {
        orgId,
        key: itemKey,
        ...(req.changesBeforeSeq === undefined ? {} : { changesBeforeSeq: req.changesBeforeSeq }),
      },
    });
    setLoadingOlder(false);
    if (AsyncResult.isFailure(outcome))
      return setProblem(
        avalonFailureText(squashAtomCommandFailure(outcome), olderFailed, undefined, m),
      );
    setEarlier(pages.next(outcome.value));
  };
  const showEarlier = () => {
    if (fold.earlier?.loads === true) void loadOlder();
    setOpen(true);
  };

  return (
    <section aria-label={AVALON_TASK_RECORD.activity} className="flex flex-col gap-3">
      <h3 className="text-xs font-medium text-muted-foreground">{AVALON_TASK_RECORD.activity}</h3>
      {props.note === null ? null : <p className="text-xs text-muted-foreground">{props.note}</p>}
      {props.item.projectNote === undefined ? null : (
        <AvalonProjectNoteRow
          line={avalonProjectNoteLine(props.item.projectNote, names, props.now)}
          onOpenProject={props.onOpenProject}
        />
      )}
      {fold.earlier === null && fold.hide === null ? null : (
        <div className="flex flex-wrap items-center gap-1">
          {fold.hide === null ? null : (
            <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>
              <ChevronUpIcon />
              {fold.hide}
            </Button>
          )}
          {fold.earlier === null ? null : (
            <Button
              size="xs"
              variant="ghost"
              disabled={loadingOlder || (fold.earlier.loads && !connected)}
              aria-busy={loadingOlder}
              aria-expanded={open}
              onClick={showEarlier}
            >
              <ChevronDownIcon />
              {fold.earlier.label}
            </Button>
          )}
        </div>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
      {fold.lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{AVALON_TASK_RECORD.noActivity}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {fold.lines.map((line) => {
            const Icon = line.icon === "comment" ? null : ACTIVITY_ICON[line.icon];
            return (
              <li key={line.key} className="flex gap-2.5 text-sm">
                <span className="flex w-5 shrink-0 justify-center pt-0.5">
                  {Icon === null ? null : (
                    <Icon aria-hidden className="size-3.5 text-muted-foreground" />
                  )}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <p className="text-muted-foreground">
                    {line.who === null ? null : (
                      <span className="font-medium text-foreground">{line.who} </span>
                    )}
                    {avalonActivityTail(line)}
                  </p>
                  {line.quote === null ? null : (
                    <p className="wrap-break-word text-foreground/80">“{line.quote}”</p>
                  )}
                  {line.before === null && line.after === null ? null : (
                    <div className="flex flex-col gap-1 rounded-lg bg-muted/60 px-2.5 py-2 text-xs">
                      {line.before === null ? null : (
                        <p className="line-clamp-2 whitespace-pre-wrap text-muted-foreground line-through">
                          <span className="sr-only">Before: </span>
                          {line.before}
                        </p>
                      )}
                      {line.after === null ? null : (
                        <p className="line-clamp-2 whitespace-pre-wrap text-foreground">
                          <span className="sr-only">After: </span>
                          {line.after}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** "From the project" pinned first in a task's Activity: its project's note, read-only here. */
function AvalonProjectNoteRow(props: {
  readonly line: ReturnType<typeof avalonProjectNoteLine>;
  readonly onOpenProject: (key: AvalonRecordKey) => void;
}) {
  const m = useMessages();
  const { line } = props;
  return (
    <div aria-label={AVALON_TASK_RECORD.fromProject} className="flex gap-2.5 text-sm">
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <FolderIcon aria-hidden className="size-3.5 text-muted-foreground" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-muted-foreground">
          <span className="font-medium text-foreground">{AVALON_TASK_RECORD.fromProject}</span>
          <Button size="xs" variant="link" onClick={() => props.onOpenProject(line.project.key)}>
            {line.project.title}
          </Button>
          <span>
            · {line.who}, {line.when}
          </span>
        </p>
        <p className="whitespace-pre-wrap wrap-break-word text-foreground">{line.body}</p>
        {line.afterReading === null ? null : (
          <p className="text-xs text-muted-foreground">
            {m(AVALON_FILES.savedAfterReading(line.afterReading))}
          </p>
        )}
      </div>
    </div>
  );
}

/** "Add a link" under a task's Linked: a web address and an optional name, by whoever may edit it. */
export function AvalonTaskLinkAdd(props: TaskTarget) {
  const m = useMessages();
  const add = useAtomCommand(avalonClient.workLinkAdd, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const urlId = useId();
  const nameId = useId();
  const problem = avalonTaskLinkProblem(url) ?? failed;
  const close = () => {
    setOpen(false);
    setUrl("");
    setName("");
    setFailed(null);
  };
  const save = async () => {
    if (url.trim() === "" || avalonTaskLinkProblem(url) !== null) return;
    setBusy(true);
    setFailed(null);
    const outcome = await add({
      environmentId: props.environmentId,
      input: {
        orgId: props.orgId,
        key: props.itemKey,
        url: url.trim(),
        ...(name.trim() === "" ? {} : { name: name.trim() }),
      },
    });
    setBusy(false);
    if (AsyncResult.isFailure(outcome))
      return setFailed(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_TASK_LINK.notAdded,
          undefined,
          m,
        ),
      );
    close();
    appAtomRegistry.refresh(itemAtomOf(props));
  };
  if (!open)
    return (
      <div>
        <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
          <PlusIcon />
          {AVALON_TASK_LINK.add}
        </Button>
      </div>
    );
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor={urlId} className="text-xs text-muted-foreground">
        {AVALON_TASK_LINK.url}
      </label>
      <Input
        id={urlId}
        type="url"
        size="sm"
        autoFocus
        value={url}
        placeholder={AVALON_TASK_LINK.urlPlaceholder}
        aria-invalid={problem !== null}
        onChange={(event) => setUrl(event.target.value)}
      />
      <label htmlFor={nameId} className="text-xs text-muted-foreground">
        {AVALON_TASK_LINK.name}
      </label>
      <Input
        id={nameId}
        size="sm"
        value={name}
        maxLength={200}
        onChange={(event) => setName(event.target.value)}
      />
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="submit"
          size="xs"
          disabled={busy || url.trim() === "" || avalonTaskLinkProblem(url) !== null}
          aria-busy={busy}
        >
          {AVALON_TASK_LINK.save}
        </Button>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={close}>
          {AVALON_TASK_LINK.cancel}
        </Button>
      </div>
    </form>
  );
}

/** Takes a web link off a task, by whoever may edit it. */
export function AvalonTaskLinkRemove(
  props: TaskTarget & { readonly url: string; readonly label: string },
) {
  const m = useMessages();
  const remove = useAtomCommand(avalonClient.workLinkRemove, { reportFailure: false });
  const pending = useAvalonPendingGuard();
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const run = () =>
    pending.run(async () => {
      setFailed(null);
      const outcome = await remove({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, key: props.itemKey, url: props.url },
      });
      if (AsyncResult.isFailure(outcome))
        return setFailed(
          avalonFailureText(
            squashAtomCommandFailure(outcome),
            AVALON_TASK_LINK.notRemoved,
            undefined,
            m,
          ),
        );
      appAtomRegistry.refresh(itemAtomOf(props));
    });
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        disabled={pending.busy}
        aria-busy={pending.busy}
        aria-label={failed ?? AVALON_TASK_LINK.remove(props.label)}
        onClick={() => setConfirming(true)}
      >
        <XIcon />
      </Button>
      {failed === null ? null : (
        <span role="alert" className="shrink-0 text-xs text-destructive-foreground">
          {failed}
        </span>
      )}
      <AvalonConfirm
        ask={
          confirming
            ? {
                title: AVALON_TASK_LINK.removeTitle,
                detail: props.label,
                action: AVALON_TASK_LINK.removeConfirm,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void run()}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}

/**
 * Details' With line: each person's picture and first name, × for a reader who may
 * change the task and Leave on their own name, and + to put someone on it (`picker`, the holder's
 * people-and-agents list), absent once the task holds as many as it takes.
 */
export function AvalonTaskWithLine(props: {
  readonly with: ReturnType<typeof avalonTaskWith>;
  readonly saving: boolean;
  /** Whoever can still be put on it, opened from the + button it is given. */
  readonly picker: Omit<React.ComponentProps<typeof AvalonPeoplePickerButton>, "trigger" | "from">;
  readonly onRemove: (key: string) => void;
  readonly onLeave: () => void;
}) {
  const { people, add, full } = props.with;
  return (
    <>
      <dt className="text-muted-foreground">{AVALON_TASK_WITH.label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        {people.map((who) => (
          <span key={who.key} className="flex min-w-0 items-center gap-1.5">
            <AvalonAvatar avatar={who.avatar} size="xs" />
            <span className="truncate text-foreground">{who.name}</span>
            {who.status === null ? null : (
              <span className="shrink-0 text-xs text-muted-foreground">{who.status}</span>
            )}
            {who.act === "remove" ? (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={props.saving}
                aria-label={AVALON_TASK_WITH.remove(who.name)}
                onClick={() => props.onRemove(who.key)}
              >
                <XIcon />
              </Button>
            ) : who.act === "leave" ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={props.saving}
                aria-label={AVALON_TASK_WITH.leaveLabel}
                onClick={props.onLeave}
              >
                {AVALON_TASK_WITH.leave}
              </Button>
            ) : null}
          </span>
        ))}
        {!add ? null : (
          <AvalonPeoplePickerButton
            {...props.picker}
            trigger={
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={props.saving}
                aria-label={AVALON_TASK_WITH.add}
              >
                <PlusIcon />
              </Button>
            }
          />
        )}
      </dd>
      {full === null ? null : (
        <dd className="col-start-2 -mt-1 text-xs text-muted-foreground">{full}</dd>
      )}
    </>
  );
}
