import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_TASK_LINK,
  KIN_TASK_RECORD,
  KIN_TASK_WITH,
  type KinActivityIcon,
  type KinNextStepView,
  type KinRecordChipTone,
  type kinTaskWith,
  kinProjectNoteLine,
  kinTaskActivity,
  kinTaskActivityFold,
  kinTaskEarlier,
  type KinTaskEarlier,
  kinTaskLinkProblem,
  kinActivityTail,
} from "@t3tools/client-runtime/kin/kinTaskRecord";
import { KIN_FILES } from "@t3tools/client-runtime/kin/kinFiles";
import { useKinPendingGuard } from "@t3tools/client-runtime/kin/react/kinPendingGuard";
import type { KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinRecordDetail, KinRecordKey } from "@t3tools/contracts";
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
import { Menu, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { KinConfirm } from "./KinConfirm";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { useKinHostAt } from "./useKinHost";
import type { KinWorkTarget } from "./useKinWork";

type TaskTarget = KinWorkTarget & { readonly itemKey: KinRecordKey };

const WAITING = { send: KIN_TASK_RECORD.waitingSend, question: KIN_TASK_RECORD.waitingQuestion };

const itemAtomOf = (target: TaskTarget) =>
  kinClient.workItem({
    environmentId: target.environmentId,
    input: { orgId: target.orgId, key: target.itemKey },
  });

const CHIP: Record<
  KinRecordChipTone,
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
export function KinRecordChip(props: { readonly tone: KinRecordChipTone; readonly label: string }) {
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
export function KinNextStepCard(props: {
  readonly step: KinNextStepView;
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
      {props.head ?? <KinNextStepWho step={step} />}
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
export function KinNextStepWho(props: { readonly step: KinNextStepView }) {
  const { step } = props;
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
      {step.who === null ? null : <KinAvatar avatar={step.who.avatar} size="xs" />}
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

const ACTIVITY_ICON: Record<KinActivityIcon, typeof ClockIcon> = {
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
 * conversation is in its chat (`KinTaskDiscussCard`).
 */
export function KinTaskActivity(
  props: TaskTarget & {
    readonly item: Pick<KinRecordDetail, "changes" | "olderChanges" | "projectNote">;
    readonly names: KinWorkNames;
    readonly now: Date;
    readonly note: string | null;
    /** Why its holder has it, quoted under the hand-over (`kinTaskActivity`). */
    readonly reason?: string | null;
    readonly onOpenProject: (key: KinRecordKey) => void;
  },
) {
  const m = useMessages();
  const { environmentId, orgId, itemKey, names } = props;
  const gt = useGT();
  const olderFailed = gt`Earlier changes didn't load.`;
  const [earlier, setEarlier] = useState<KinTaskEarlier | null>(null);
  const [open, setOpen] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const readOlder = useAtomCommand(kinClient.workGet, { reportFailure: false });
  const host = useKinHostAt(environmentId);
  const connected = host._tag === "host" && host.connected;
  const pages = kinTaskEarlier(props.item, earlier);
  const lines = kinTaskActivity({ changes: pages.changes }, names, props.now, props.reason ?? null);
  const fold = kinTaskActivityFold(lines, { open, older: pages.older });

  const loadOlder = async () => {
    setLoadingOlder(true);
    setProblem(null);
    const req = pages.read([]);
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
        kinFailureText(squashAtomCommandFailure(outcome), olderFailed, undefined, m),
      );
    setEarlier(
      pages.next([], {
        comments: [],
        older: false,
        olderCount: 0,
        changes: outcome.value.changes,
        ...(outcome.value.olderChanges === undefined
          ? {}
          : { olderChanges: outcome.value.olderChanges }),
      }),
    );
  };
  const showEarlier = () => {
    if (fold.earlier?.loads === true) void loadOlder();
    setOpen(true);
  };

  return (
    <section aria-label={KIN_TASK_RECORD.activity} className="flex flex-col gap-3">
      <h3 className="text-xs font-medium text-muted-foreground">{KIN_TASK_RECORD.activity}</h3>
      {props.note === null ? null : <p className="text-xs text-muted-foreground">{props.note}</p>}
      {props.item.projectNote === undefined ? null : (
        <KinProjectNoteRow
          line={kinProjectNoteLine(props.item.projectNote, names, props.now)}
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
        <p className="text-sm text-muted-foreground">{KIN_TASK_RECORD.noActivity}</p>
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
                    {kinActivityTail(line)}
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
function KinProjectNoteRow(props: {
  readonly line: ReturnType<typeof kinProjectNoteLine>;
  readonly onOpenProject: (key: KinRecordKey) => void;
}) {
  const m = useMessages();
  const { line } = props;
  return (
    <div aria-label={KIN_TASK_RECORD.fromProject} className="flex gap-2.5 text-sm">
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <FolderIcon aria-hidden className="size-3.5 text-muted-foreground" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-muted-foreground">
          <span className="font-medium text-foreground">{KIN_TASK_RECORD.fromProject}</span>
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
            {m(KIN_FILES.savedAfterReading(line.afterReading))}
          </p>
        )}
      </div>
    </div>
  );
}

/** "Add a link" under a task's Linked: a web address and an optional name, by whoever may edit it. */
export function KinTaskLinkAdd(props: TaskTarget) {
  const m = useMessages();
  const add = useAtomCommand(kinClient.workLinkAdd, { reportFailure: false });
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const urlId = useId();
  const nameId = useId();
  const problem = kinTaskLinkProblem(url) ?? failed;
  const close = () => {
    setOpen(false);
    setUrl("");
    setName("");
    setFailed(null);
  };
  const save = async () => {
    if (url.trim() === "" || kinTaskLinkProblem(url) !== null) return;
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
        kinFailureText(squashAtomCommandFailure(outcome), KIN_TASK_LINK.notAdded, undefined, m),
      );
    close();
    appAtomRegistry.refresh(itemAtomOf(props));
  };
  if (!open)
    return (
      <div>
        <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
          <PlusIcon />
          {KIN_TASK_LINK.add}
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
        {KIN_TASK_LINK.url}
      </label>
      <Input
        id={urlId}
        type="url"
        size="sm"
        autoFocus
        value={url}
        placeholder={KIN_TASK_LINK.urlPlaceholder}
        aria-invalid={problem !== null}
        onChange={(event) => setUrl(event.target.value)}
      />
      <label htmlFor={nameId} className="text-xs text-muted-foreground">
        {KIN_TASK_LINK.name}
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
          disabled={busy || url.trim() === "" || kinTaskLinkProblem(url) !== null}
          aria-busy={busy}
        >
          {KIN_TASK_LINK.save}
        </Button>
        <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={close}>
          {KIN_TASK_LINK.cancel}
        </Button>
      </div>
    </form>
  );
}

/** Takes a web link off a task, by whoever may edit it. */
export function KinTaskLinkRemove(
  props: TaskTarget & { readonly url: string; readonly label: string },
) {
  const m = useMessages();
  const remove = useAtomCommand(kinClient.workLinkRemove, { reportFailure: false });
  const pending = useKinPendingGuard();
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
          kinFailureText(squashAtomCommandFailure(outcome), KIN_TASK_LINK.notRemoved, undefined, m),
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
        aria-label={failed ?? KIN_TASK_LINK.remove(props.label)}
        onClick={() => setConfirming(true)}
      >
        <XIcon />
      </Button>
      {failed === null ? null : (
        <span role="alert" className="shrink-0 text-xs text-destructive-foreground">
          {failed}
        </span>
      )}
      <KinConfirm
        ask={
          confirming
            ? {
                title: KIN_TASK_LINK.removeTitle,
                detail: props.label,
                action: KIN_TASK_LINK.removeConfirm,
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
export function KinTaskWithLine(props: {
  readonly with: ReturnType<typeof kinTaskWith>;
  readonly saving: boolean;
  /** The menu's items: whoever can still be put on it. */
  readonly picker: React.ReactNode;
  readonly onRemove: (key: string) => void;
  readonly onLeave: () => void;
}) {
  const { people, add, full } = props.with;
  return (
    <>
      <dt className="text-muted-foreground">{KIN_TASK_WITH.label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        {people.map((who) => (
          <span key={who.key} className="flex min-w-0 items-center gap-1.5">
            <KinAvatar avatar={who.avatar} size="xs" />
            <span className="truncate text-foreground">{who.name}</span>
            {who.status === null ? null : (
              <span className="shrink-0 text-xs text-muted-foreground">{who.status}</span>
            )}
            {who.act === "remove" ? (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={props.saving}
                aria-label={KIN_TASK_WITH.remove(who.name)}
                onClick={() => props.onRemove(who.key)}
              >
                <XIcon />
              </Button>
            ) : who.act === "leave" ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={props.saving}
                aria-label={KIN_TASK_WITH.leaveLabel}
                onClick={props.onLeave}
              >
                {KIN_TASK_WITH.leave}
              </Button>
            ) : null}
          </span>
        ))}
        {!add ? null : (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={props.saving}
                  aria-label={KIN_TASK_WITH.add}
                />
              }
            >
              <PlusIcon />
            </MenuTrigger>
            <MenuPopup align="start">{props.picker}</MenuPopup>
          </Menu>
        )}
      </dd>
      {full === null ? null : (
        <dd className="col-start-2 -mt-1 text-xs text-muted-foreground">{full}</dd>
      )}
    </>
  );
}
