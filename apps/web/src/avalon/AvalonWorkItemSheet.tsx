import { AVALON_CHAT_AGREEMENT } from "@t3tools/client-runtime/avalon/react/avalonAgreementHooks";
import { msg } from "gt-react";
import { avalonPromiseOf } from "@t3tools/client-runtime/avalon/avalonPromises";
import { AvalonPromiseFrom } from "./AvalonPromises";
import { useMessages } from "gt-react";
import { weekStartsOn } from "../timestampFormat";
import { openAvalonDoc, useAvalonOpenHere } from "./AvalonFilePreview";
import { useAvalonOpensClients, useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_DOCS } from "@t3tools/client-runtime/avalon/avalonDocs";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_WORK_ASSIGN,
  AVALON_WORK_HAND_BACK,
  AVALON_WORK_MILESTONE,
  AVALON_WORK_NEW_COPY,
  AVALON_WORK_NOTES_MAX,
  AVALON_WORK_REPEAT,
  AVALON_WORK_STEPS,
  AVALON_WORK_URGENT,
  avalonSameRepeat,
  avalonWorkEntryKind,
  avalonWorkBackTo,
  avalonWorkGone,
  avalonWorkItemFailed,
  avalonWorkStepProblem,
  avalonWorkAssignees,
  avalonWorkClientStays,
  avalonWorkDayOf,
  avalonWorkDueChoices,
  avalonWorkItemState,
  avalonWorkItemView,
  avalonWorkTitleCount,
  avalonWorkTitleTooLong,
  type AvalonWorkAssignee,
  type AvalonWorkItemView,
  type AvalonWorkLinkView,
  type AvalonWorkRef,
  type AvalonWorkStepsView,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_LINKED,
  avalonLinked,
  avalonLinkedRest,
  type AvalonLinkedGroupName,
} from "@t3tools/client-runtime/avalon/avalonLinked";
import type { AvalonNotificationDestination } from "@t3tools/client-runtime/avalon/avalonNotificationDestination";
import {
  AVALON_TASK_RECORD,
  AVALON_TASK_STEPS_SHOWN,
  avalonBriefBy,
  avalonNextStep,
  avalonRecordChip,
  avalonRecordHeld,
  avalonTaskDue,
  avalonTaskOrigin,
  avalonTaskBrief,
  avalonTaskControls,
  avalonTaskSetLine,
  avalonTaskStepsFold,
  avalonTaskWith,
  avalonTaskWithChoices,
  avalonTaskWithout,
  type AvalonNextStepAct,
} from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import { avalonNotesVersions } from "@t3tools/client-runtime/avalon/avalonTemplates";
import {
  AVALON_WORK_COPY,
  avalonWorkApplied,
  avalonWorkStatusOffer,
  avalonWorkEditMoved,
  avalonWorkTakeLabel,
  avalonWorkUndoInToast,
  type AvalonWorkAction,
  type AvalonWorkEdit,
  type AvalonWorkNotice,
} from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_RECORD_CHANGES_CAP,
  type AvalonRecordDetail,
  AvalonRecordKey,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { AVALON_PINS_COPY } from "@t3tools/client-runtime/avalon/avalonPins";
import { avalonTaskProjectMenu } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  AVALON_PEOPLE_PICKER,
  AVALON_PICKER_COPY,
  avalonHeldAnswer,
  avalonPickerSearchView,
  avalonProjectSuggest,
  type AvalonPeoplePickerRow,
} from "@t3tools/client-runtime/avalon/avalonWorkList";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleCheckIcon,
  ClockIcon,
  EllipsisIcon,
  Undo2Icon,
  ExternalLinkIcon,
  LinkIcon,
  ListChecksIcon,
  MessageSquareIcon,
  NotebookTextIcon,
  PencilIcon,
  PinIcon,
  PlayIcon,
  RepeatIcon,
  RotateCcwIcon,
  FlagIcon,
  XIcon,
} from "lucide-react";
import {
  avalonEntryLookedUpTo,
  avalonEntrySinceLooked,
  type AvalonSinceLookedView,
} from "@t3tools/client-runtime/avalon/avalonSinceLooked";
import { useId, useRef, useState, type ComponentProps } from "react";

import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Calendar } from "../components/ui/calendar";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSearchInput,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { Switch } from "../components/ui/switch";
import { cn } from "../lib/utils";
import { Textarea } from "../components/ui/textarea";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonNotesVersions } from "./AvalonConfirm";
import {
  AvalonNextStepCard,
  AvalonNextStepWho,
  AvalonRecordChip,
  AvalonTaskActivity,
  AvalonTaskLinkAdd,
  AvalonTaskLinkRemove,
  AvalonTaskWithLine,
} from "./AvalonTaskRecord";
import { AvalonTaskDiscussCard, useAvalonOpenTaskChat } from "./AvalonTaskDiscuss";
import { AvalonListEntry } from "./AvalonWorkEntry";
import { AvalonPeoplePickerButton } from "./AvalonPeoplePicker";
import { AvalonWorkAudienceRow } from "./AvalonWorkShareRow";
import { AvalonTasksUndoToast, AvalonWorkRow } from "./AvalonWorkTasks";
import { AvalonWorkSection as Section } from "./AvalonWorkParts";
import { AvalonWorkStateIcon } from "./AvalonWorkStateIcon";
import { AvalonAskRecordMenuItems, useAvalonAskRecord } from "./AvalonAskRecord";
import { AvalonPinToChatDialog } from "./AvalonPinToChatDialog";
import { avalonClient } from "./avalonClient";
import {
  AvalonTaskLoadingBars,
  AvalonTaskLoadingHeader,
  AvalonTaskOpeningTitle,
} from "./AvalonTaskOpening";
import { openDestination } from "./AvalonNotifications";
import { AvalonRecordFields } from "./space/RecordFields";
import {
  AvalonSinceLookedLine,
  scrollIntoViewRespectingMotion,
  useAvalonPageVisible,
} from "./AvalonSinceLookedLine";
import { useNowMinuteMs } from "./useAvalonClock";
import { avalonListsOf, useAvalonLists } from "./useAvalonMoney";
import { useAvalonPinActions } from "./useAvalonPins";
import { avalonKeepFocus } from "./avalonFocus";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";
import {
  useAvalonPickerSearch,
  useAvalonPinnedEntryLook,
  useAvalonRecordLooked,
  useAvalonMilestoneLinks,
  useAvalonWorkItemWatch,
  useAvalonWorkPlace,
  useAvalonWorkChoices,
  type AvalonWorkChangesHandle,
  type AvalonWorkChoices,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";
import { useAvalonSectionNamed, useAvalonShell } from "./useAvalonShell";
import {
  avalonPickerNamed,
  avalonPlaceFind,
  avalonSectionNamed,
  avalonSectionNamedWords,
  avalonSectionNoun,
  avalonListSectionOf,
  avalonSectionOf,
  avalonSectionOffLine,
} from "@t3tools/client-runtime/avalon/avalonShell";

const LINK_ICON: Record<AvalonWorkLinkView["kind"], typeof LinkIcon> = {
  pull_request: PullRequestGlyph.pullRequest,
  worker: PlayIcon,
  message: MessageSquareIcon,
  task: ListChecksIcon,
  note: NotebookTextIcon,
  link: LinkIcon,
};

const Frame = {
  Header: (props: ComponentProps<"div">) => (
    <div className="flex flex-col gap-2 p-6 max-sm:pb-4" {...props} />
  ),
  Title: (props: ComponentProps<"h2">) => (
    <h2 className="text-xl leading-snug font-semibold" {...props} />
  ),
  Description: (props: ComponentProps<"p">) => (
    <p className="text-sm text-muted-foreground" {...props} />
  ),
};
export type AvalonItemFrame = typeof Frame;

// Mark done and other buttons give way once they land; focus goes to the task's title.
const keepSheetFocus = avalonKeepFocus((sheet) =>
  sheet.querySelector<HTMLElement>("[data-avalon-title]"),
);
const focusOnMount = (node: HTMLElement | null) => {
  node?.focus({ preventScroll: true });
  return keepSheetFocus(node);
};

/**
 * One task: where it stands, its next step, who has it, and what happened to it. It opens in the
 * record pane beside the list or as the whole page, just like a list entry.
 */
export function AvalonWorkItemSheet(
  props: AvalonWorkTarget & {
    readonly itemKey: AvalonRecordKey;
    readonly frame: "pane" | "page";
    readonly directory: AvalonWorkDirectory;
    readonly changes: AvalonWorkChangesHandle;
    /** The clients and projects it can go under; null on a host without them. */
    readonly choices: AvalonWorkChoices | null;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    readonly onOpenClient: (key: AvalonRecordKey) => void;
    readonly onOpenProject: (key: AvalonRecordKey) => void;
    readonly onOpenDoc: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const { environmentId, orgId, itemKey } = props;
  const { state: changed, changes } = props.changes;
  const { names } = props.directory;
  const itemAtom = avalonClient.workItem({ environmentId, input: { orgId, key: itemKey } });
  const result = useAtomValue(itemAtom);
  const canChange = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const canGive = useAtomValue(avalonClient.workAssign.permissionAtom(environmentId));
  const canConfirm = useAtomValue(avalonClient.workConfirm.permissionAtom(environmentId));
  const place = useAvalonWorkPlace(environmentId);
  const shell = useAvalonShell(environmentId);
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const now = new Date(useNowMinuteMs());
  const state = avalonWorkItemState(result, changed.answers[itemKey] ?? null);
  const pageVisible = useAvalonPageVisible();
  const readyItem = state._tag === "ready" ? state.item : null;
  const pinnedLookedAt = useAvalonPinnedEntryLook(readyItem);
  const lookedUpTo = readyItem === null ? null : avalonEntryLookedUpTo(readyItem);
  useAvalonRecordLooked(
    props,
    readyItem === null || lookedUpTo === null
      ? null
      : { recordId: readyItem.recordId, upTo: lookedUpTo },
    pageVisible,
  );
  const sinceLooked =
    readyItem === null ? null : avalonEntrySinceLooked(readyItem, pinnedLookedAt, names, now);
  useAvalonWorkItemWatch(
    props,
    itemKey,
    state._tag === "ready" ? state.item.seq : null,
    state._tag === "ready"
      ? [
          ...(state.item.tasks ?? []).map((task) => task.key),
          ...(state.item.milestoneChoices ?? []).map((choice) => choice.key),
          ...(state.item.milestone === undefined ? [] : [state.item.milestone.key]),
        ]
      : undefined,
  );
  const saving = changed.pending[itemKey] !== undefined;
  const close = () => {
    if (!saving) props.onClose();
  };
  const entryKind = avalonWorkEntryKind(itemKey);
  const entryNoun = avalonSectionNamed(shell, entryKind.noun);
  const goneCopy = avalonSectionNamedWords(shell, avalonWorkGone(itemKey));
  const failedCopy = avalonSectionNamedWords(shell, avalonWorkItemFailed(itemKey));
  const entry = state._tag === "ready" && state.item.list !== undefined;
  // An entry of a section that is off, opened by its link, says so, as its page on the phone does.
  // The entry it shows reads the same lists (`AvalonListEntry`).
  const lists = useAvalonLists(props, { enabled: entry, archived: true });
  const section =
    state._tag === "ready" && state.item.list !== undefined
      ? avalonListSectionOf(state.item.list, avalonListsOf(lists))
      : avalonSectionOf({ key: itemKey });
  const offLine = section === null ? null : avalonSectionOffLine(shell, section, ownerLevel);

  const entryView =
    state._tag === "ready" && state.item.list !== undefined
      ? avalonWorkItemView(state.item, names, now, AVALON_RECORD_CHANGES_CAP, place)
      : null;
  const content =
    state._tag === "ready" && state.item.list !== undefined && entryView !== null ? (
      <AvalonListEntry
        {...props}
        frame={Frame}
        item={state.item}
        view={entryView}
        now={now}
        give={
          !avalonRecordHeld({ item: state.item, view: entryView, names, give: canGive })
            .opens ? null : (
            <AvalonPeoplePickerButton
              choices={avalonWorkAssignees({
                ...props.directory,
                orgId,
                current: entryView.owner.principal,
              })}
              me={names.me}
              agentLine={AVALON_PEOPLE_PICKER.agentStarts}
              onPick={(to) =>
                void changes.run(state.item, { type: "give", to: to.principal }, names)
              }
              trigger={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  aria-label={entryView.assignLabel ?? undefined}
                >
                  {entryView.assignLabel}
                  <ChevronDownIcon />
                </Button>
              }
            />
          )
        }
        links={
          <AvalonWorkLinks
            {...props}
            item={state.item}
            links={
              avalonWorkItemView(state.item, names, now, AVALON_RECORD_CHANGES_CAP, place).links
            }
          />
        }
        offLine={offLine}
        sinceLooked={sinceLooked}
      />
    ) : state._tag === "ready" ? (
      <AvalonWorkItem
        {...props}
        item={state.item}
        shown={avalonWorkApplied(state.item, changed)}
        sinceLooked={sinceLooked}
        view={avalonWorkItemView(
          avalonWorkApplied(state.item, changed),
          names,
          now,
          AVALON_RECORD_CHANGES_CAP,
          place,
          m,
        )}
        now={now}
        saving={saving}
        notice={changed.notice?.key === itemKey ? changed.notice : null}
        edit={changed.edit?.key === itemKey ? changed.edit : null}
        canChange={canChange}
        canGive={canGive}
        canConfirm={canConfirm}
        onAct={(action) => void changes.run(state.item, action, names)}
        onLeave={(action) =>
          void changes.run(state.item, action, names).then((left) => {
            // They may no longer see it: the list says so, with its Undo.
            if (left) props.onClose();
          })
        }
        onUndo={() => void changes.undo(names, state.item)}
        onDismiss={changes.dismiss}
        onStartEdit={(part) => changes.startEdit(state.item, part)}
        onEdit={changes.setEdit}
        onCancelEdit={changes.cancelEdit}
        onSaveEdit={() => void changes.saveEdit(state.item, names)}
      />
    ) : (
      <>
        <Frame.Header>
          {state._tag === "loading" ? (
            <AvalonTaskLoadingHeader
              title={
                <Frame.Title>
                  <AvalonTaskOpeningTitle itemKey={itemKey} />
                </Frame.Title>
              }
            />
          ) : (
            <>
              <Frame.Title>{state._tag === "gone" ? goneCopy.title : failedCopy.title}</Frame.Title>
              <Frame.Description>
                {state._tag === "gone" ? goneCopy.detail : failedCopy.detail}
              </Frame.Description>
            </>
          )}
        </Frame.Header>
        {state._tag === "loading" ? (
          <AvalonTaskLoadingBars noun={entryNoun} />
        ) : (
          <div className="flex flex-col items-start gap-3 px-5 pb-5">
            {state._tag === "failed" ? (
              <Button size="sm" variant="outline" onClick={() => appAtomRegistry.refresh(itemAtom)}>
                {m(AVALON_RETRY)}
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={close}>
                {avalonWorkBackTo(avalonSectionNamed(shell, entryKind.place))}
              </Button>
            )}
          </div>
        )}
      </>
    );

  return (
    <div
      ref={focusOnMount}
      tabIndex={-1}
      aria-label={itemKey}
      role="region"
      className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col outline-none"
      onKeyDown={(event) => {
        // Escape inside a menu or dialog it opened is theirs: those render outside this element.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        close();
      }}
    >
      {!entry && offLine !== null ? (
        <p role="note" className="px-4 pt-3 text-pretty text-sm text-muted-foreground">
          {offLine}
        </p>
      ) : null}
      {content}
      {props.frame === "page" ? null : (
        <div className="absolute end-2 top-2">
          <Button size="icon" variant="ghost" aria-label={`Close ${entryNoun}`} onClick={close}>
            <XIcon />
          </Button>
        </div>
      )}
    </div>
  );
}
/** The holder gives the task back to whoever gave it, saying why if they like. */
function AvalonWorkHandBack(
  props: AvalonWorkTarget & {
    readonly itemKey: AvalonRecordKey;
    readonly to: string;
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly onDone: () => void;
  },
) {
  const { environmentId, orgId, itemKey } = props;
  const handBack = useAtomCommand(avalonClient.workHandBack, { reportFailure: false });
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const noteId = useId();
  return (
    <AlertDialog
      open={props.open}
      onOpenChange={(next) => {
        if (!pending) props.onOpenChange(next);
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{AVALON_WORK_HAND_BACK.title}</AlertDialogTitle>
          <AlertDialogDescription>{AVALON_WORK_HAND_BACK.detail(props.to)}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-1.5 px-6">
          <Label htmlFor={noteId}>{AVALON_WORK_HAND_BACK.reasonLabel}</Label>
          <Textarea
            id={noteId}
            value={note}
            maxLength={280}
            onChange={(event) => setNote(event.target.value)}
          />
          {failed ? (
            <p role="alert" className="text-xs text-destructive-foreground">
              {AVALON_WORK_HAND_BACK.failed}
            </p>
          ) : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={pending} />}>
            {AVALON_WORK_COPY.cancel}
          </AlertDialogClose>
          <Button
            disabled={pending}
            onClick={() => {
              setPending(true);
              setFailed(false);
              const trimmed = note.trim();
              void handBack({
                environmentId,
                input: { orgId, key: itemKey, ...(trimmed === "" ? {} : { note: trimmed }) },
              }).then((outcome) => {
                setPending(false);
                if (AsyncResult.isFailure(outcome)) {
                  setFailed(true);
                  return;
                }
                props.onOpenChange(false);
                appAtomRegistry.refresh(
                  avalonClient.workItem({ environmentId, input: { orgId, key: itemKey } }),
                );
                props.onDone();
              });
            }}
          >
            {AVALON_WORK_HAND_BACK.confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** What just happened to the task: said quietly when it worked, plainly when it didn't. */
function AvalonWorkNoticeLine(props: {
  readonly notice: AvalonWorkNotice;
  readonly saving: boolean;
  readonly onUndo: () => void;
  readonly onDismiss: () => void;
}) {
  const { notice } = props;
  // A change with a way back, such as Mark done or a new due date, offers it in the toast.
  if (avalonWorkUndoInToast(notice))
    return (
      <AvalonTasksUndoToast text={notice.text} onUndo={props.onUndo} onDismiss={props.onDismiss} />
    );
  if (notice.kind !== "saved") {
    return (
      <Alert variant={notice.kind === "failed" ? "error" : "warning"}>
        <AlertDescription>{notice.text}</AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="success">
      <AlertDescription>{notice.text}</AlertDescription>
      {notice.undo === null ? null : (
        <AlertAction>
          <Button size="xs" variant="outline" disabled={props.saving} onClick={props.onUndo}>
            {AVALON_WORK_COPY.undo}
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}

/**
 * A task's checklist: a box ticks a step, the field under the open steps adds one (Enter), the
 * cross takes one off. A long one shows its open steps first and folds the done ones into one row
 * (`avalonTaskStepsFold`). Ticking every step leaves the task open: done is still the top card's.
 */
function AvalonTaskSteps(props: {
  readonly steps: AvalonWorkStepsView;
  readonly saving: boolean;
  readonly autoFocus?: boolean;
  readonly onAct: ((action: AvalonWorkAction) => void) | null;
}) {
  const { steps, onAct } = props;
  const m = useMessages();
  const [draft, setDraft] = useState("");
  const [allOpen, setAllOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const fieldId = useId();
  const held = steps.items.map((item) => ({ title: item.title, done: item.done }));
  const problem = draft.trim() === "" ? null : avalonWorkStepProblem(draft, held.length);
  const fold = avalonTaskStepsFold(steps.items, {
    cap: AVALON_TASK_STEPS_SHOWN.web,
    allOpen,
    doneOpen,
  });
  const add = () => {
    const title = draft.trim();
    if (onAct === null || props.saving || title === "" || problem !== null) return;
    onAct({ type: "steps", steps: [...held, { title, done: false }], said: "added" });
    setDraft("");
  };
  const rows = (items: AvalonWorkStepsView["items"]) => (
    <ul className="flex flex-col">
      {items.map((item) => (
        <li key={`${item.index}:${item.title}`} className="group flex min-h-8 items-center gap-2">
          <Checkbox
            checked={item.done}
            disabled={onAct === null || props.saving}
            aria-label={onAct === null ? item.title : item.label}
            onCheckedChange={(checked) =>
              onAct?.({ type: "tick", index: item.index, title: item.title, done: checked })
            }
          />
          <span
            className={cn(
              "min-w-0 flex-1 text-sm wrap-break-word",
              item.done ? "text-muted-foreground line-through" : "text-foreground",
            )}
          >
            {item.title}
          </span>
          {onAct === null ? null : (
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={props.saving}
              aria-label={`${AVALON_WORK_STEPS.remove}: ${item.title}`}
              title={AVALON_WORK_STEPS.remove}
              onClick={() =>
                onAct({
                  type: "steps",
                  steps: held.filter((_, index) => index !== item.index),
                  said: "removed",
                })
              }
            >
              <XIcon />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
  const body = (
    <>
      {rows(fold.open)}
      {fold.more === null ? null : (
        <div>
          <Button size="xs" variant="ghost" onClick={() => setAllOpen(!allOpen)}>
            {allOpen ? <ChevronUpIcon /> : <ChevronDownIcon />}
            {fold.more}
          </Button>
        </div>
      )}
      {onAct === null ? null : (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-32 flex-1">
              <Input
                id={fieldId}
                value={draft}
                autoFocus={props.autoFocus === true}
                disabled={props.saving}
                placeholder={AVALON_WORK_STEPS.placeholder}
                aria-label={AVALON_WORK_STEPS.add}
                aria-invalid={problem !== null}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    add();
                  }
                }}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={add}
              disabled={props.saving || draft.trim() === "" || problem !== null}
            >
              {m(msg("Add step"))}
            </Button>
          </div>
          {problem === null ? null : (
            <p role="alert" className="text-xs text-destructive-foreground">
              {problem}
            </p>
          )}
        </div>
      )}
      {fold.done === null ? null : (
        <div className="flex flex-col">
          <button
            type="button"
            aria-expanded={fold.done.open}
            onClick={() => setDoneOpen(!doneOpen)}
            className="flex min-h-8 items-center gap-2 rounded-md px-1 py-1.5 text-start text-sm text-muted-foreground outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
          >
            <CircleCheckIcon aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{fold.done.label}</span>
            {fold.done.open ? (
              <ChevronUpIcon aria-hidden className="size-4 shrink-0" />
            ) : (
              <ChevronDownIcon aria-hidden className="size-4 shrink-0" />
            )}
          </button>
          {fold.done.open ? rows(fold.done.items) : null}
        </div>
      )}
      {steps.allDone === null ? null : (
        <p className="text-xs text-muted-foreground">{steps.allDone}</p>
      )}
    </>
  );
  // No steps yet: "Add a step" is enough, without a heading over nothing.
  if (steps.count === null) return <div className="flex flex-col gap-2">{body}</div>;
  return <Section title={`${AVALON_WORK_STEPS.title} · ${steps.count}`}>{body}</Section>;
}

/**
 * A task as one page, in the order the phone draws it: where it stands and its title, the next
 * step with its one action, Discuss (its chat), steps, Details, the Brief, Activity, and what it
 * links to. The less-used moves sit in the More menu.
 */
function AvalonWorkItem(
  props: AvalonWorkTarget & {
    readonly item: AvalonRecordDetail;
    /** The task with this browser's unsaved changes applied, as `view` reads it. */
    readonly shown: AvalonRecordDetail;
    readonly sinceLooked: AvalonSinceLookedView | null;
    readonly view: AvalonWorkItemView;
    readonly directory: AvalonWorkDirectory;
    readonly now: Date;
    readonly saving: boolean;
    readonly notice: AvalonWorkNotice | null;
    readonly edit: AvalonWorkEdit | null;
    readonly canChange: boolean;
    readonly canGive: boolean;
    readonly canConfirm: boolean;
    readonly onAct: (action: AvalonWorkAction) => void;
    readonly onLeave: (action: AvalonWorkAction) => void;
    readonly onUndo: () => void;
    readonly onDismiss: () => void;
    /** Rename retypes the title at the top; the brief's Edit retypes it in its own section. */
    readonly onStartEdit: (part: NonNullable<AvalonWorkEdit["part"]>) => void;
    readonly onEdit: (patch: Partial<Pick<AvalonWorkEdit, "title" | "notes">>) => void;
    readonly onCancelEdit: () => void;
    readonly onSaveEdit: () => void;
    readonly choices: AvalonWorkChoices | null;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    readonly onOpenClient: (key: AvalonRecordKey) => void;
    readonly onOpenProject: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const taskChat = { environmentId: props.environmentId, onOpen: useAvalonOpenTaskChat(props) };
  const { view, environmentId, orgId, saving, edit, shown } = props;
  const canAddLink = useAtomValue(avalonClient.workLinkAdd.permissionAtom(environmentId));
  const { orgs, people, joined, invited, names } = props.directory;
  const opensClients = useAvalonOpensClients(environmentId);
  const [handingBack, setHandingBack] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [showMilestone, setShowMilestone] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const activityRef = useRef<HTMLDivElement>(null);
  const [pinning, setPinning] = useState(false);
  const pinActions = useAvalonPinActions({ environmentId, orgId });
  // Each control shows only where the host said it takes it (`view.can`).
  const change = props.canChange ? props.onAct : null;
  const give = props.canGive ? props.onAct : null;
  const offer = avalonWorkStatusOffer(view);
  const reword = change !== null && view.can.edit ? change : null;
  const assignees = avalonWorkAssignees({
    orgs,
    orgId,
    people,
    joined,
    invited,
    names,
    current: view.owner.principal,
  });
  const waitingOn = avalonWorkAssignees({
    orgs,
    orgId,
    people,
    joined,
    invited,
    names,
    current: view.waitingOn,
  });
  const withView = avalonTaskWith({
    item: shown,
    names,
    edit: view.can.edit,
    change: change !== null,
    joined,
    invited,
  });
  const withChoices = avalonTaskWithChoices(
    avalonWorkAssignees({ orgs, orgId, people, joined, invited, names, current: null }),
    shown,
  );
  const setWith = (said: "added" | "removed" | "left", who: AvalonWorkPrincipal) => {
    const action = {
      type: "alsoOn" as const,
      alsoOn: said === "added" ? [...(shown.alsoOn ?? []), who] : avalonTaskWithout(shown, who),
      who,
      said,
    };
    if (said === "left") props.onLeave(action);
    else change?.(action);
  };
  const moved = edit === null ? null : avalonWorkEditMoved(edit, props.item);
  const titleId = useId();
  const titleCountId = useId();
  const notesId = useId();
  // A task's pickers offer what it may move to: someone on a project with Clients off still gets it.
  const forTask = useAvalonWorkChoices(props, props.choices !== null, true);
  const choices = props.choices === null ? null : forTask;
  const titleCount = edit === null ? null : avalonWorkTitleCount(edit.title);
  // Rename retypes the title where it stands; the brief's Edit keeps the title and the page.
  const retitling = edit !== null && edit.part !== "brief";
  const briefField = (typing: AvalonWorkEdit) => (
    <div className="flex flex-col gap-1.5">
      {typing.part === "brief" ? null : <Label htmlFor={notesId}>{AVALON_TASK_RECORD.brief}</Label>}
      <Textarea
        id={notesId}
        rows={4}
        value={typing.notes}
        maxLength={AVALON_WORK_NOTES_MAX}
        autoFocus={typing.part === "brief"}
        aria-label={typing.part === "brief" ? AVALON_TASK_RECORD.brief : undefined}
        onChange={(event) => props.onEdit({ notes: event.target.value })}
      />
      {moved?.notes == null ? null : (
        <p className="whitespace-pre-wrap text-xs text-muted-foreground">
          {AVALON_TASK_RECORD.briefMoved} {moved.notes}
        </p>
      )}
    </div>
  );
  const editFoot = (
    <>
      {props.notice === null ? null : (
        <AvalonWorkNoticeLine
          notice={props.notice}
          saving={saving}
          onUndo={props.onUndo}
          onDismiss={props.onDismiss}
        />
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={props.onCancelEdit}
        >
          {AVALON_WORK_COPY.cancel}
        </Button>
        <Button type="submit" size="sm" disabled={saving} aria-busy={saving}>
          {AVALON_WORK_COPY.save}
        </Button>
      </div>
    </>
  );
  const clientStays =
    choices === null ? null : avalonWorkClientStays(shown, choices.projectClients);
  const step = avalonNextStep({
    item: shown,
    view,
    names,
    now: props.now,
    change: change !== null,
    give: give !== null,
  });
  const chip = avalonRecordChip(shown, view, names, props.now);
  const origin = avalonTaskOrigin(shown, names, props.now);
  const briefBy = avalonBriefBy(shown, names, props.now);
  const brief = avalonTaskBrief({
    view,
    step,
    edit: reword !== null,
    versions: avalonNotesVersions(props.item, names, props.now).length,
  });
  const canKeep = shown.can?.confirm === true && props.canConfirm;
  const baseStepActs = step.acts.filter(
    (act) => (act.id !== "keep" && act.id !== "decline") || props.canConfirm,
  );
  const stepActs =
    canKeep && !baseStepActs.some((act) => act.id === "keep")
      ? [{ id: "keep" as const, label: AVALON_WORK_COPY.keep }, ...baseStepActs]
      : baseStepActs;
  const stepAct = (id: AvalonNextStepAct) => {
    if (id === "keep") return canKeep ? props.onAct({ type: "confirm" }) : undefined;
    if (change === null) return;
    if (id === "decline") return props.canConfirm ? change({ type: "decline" }) : undefined;
    if (id === "done") return change({ type: "state", state: "done" });
    if (id === "reopen") return change({ type: "state", state: "open" });
  };
  const controls = avalonTaskControls({
    view,
    change: change !== null,
    give: give !== null,
    step: stepActs,
  });
  const status = change === null ? null : controls.page.status;
  const held = avalonRecordHeld({ item: shown, view, names, give: give !== null });
  // Who has it sits on the card as one tap wherever the card names its holder.
  const holderOnCard =
    step.kind === "yours" || step.kind === "held" || step.kind === "late" || step.kind === "agent";
  const ask = useAvalonAskRecord({
    environmentId,
    orgId,
    record: { key: view.key, title: view.title, task: true },
  });
  const giveMenu = controls.menu.give && !(holderOnCard && held.opens);
  const menu = { ...controls.menu, give: giveMenu };
  const hasSteps = view.steps !== null && view.steps.items.length > 0;
  const stepsVisible = view.steps !== null && (hasSteps || showSteps);
  const canAddStep = view.steps !== null && !stepsVisible && change !== null && view.steps.editable;
  const hasLinkedMilestone =
    props.item.milestone !== undefined || props.item.automaticMilestone === true;
  const hasMilestoneChoices = props.canChange && (props.item.milestoneChoices?.length ?? 0) > 0;
  const showMilestonePanel = hasLinkedMilestone || showMilestone;
  const canLinkMilestone = hasMilestoneChoices && !showMilestone;
  const hasTopMenu = ask.agents.length > 0 || pinActions.canPin;
  const rename = reword !== null;
  const hasOtherMenu = true;
  const more = hasTopMenu || hasOtherMenu;
  const due = avalonTaskDue({ view, edit: reword !== null });
  const setLine = avalonTaskSetLine({ view, with: withView.people });
  // The project's people, only from a project page this client already holds: no read here.
  const suggest = avalonProjectSuggest(
    shown.project == null
      ? null
      : (avalonHeldAnswer(
          appAtomRegistry,
          avalonClient.workProject({ environmentId, input: { orgId, key: shown.project.key } }),
        )?.project ?? null),
  );
  // Give to… in the ⋯ menu opens the picker under ⋯, once the menu has gone.
  const moreRef = useRef<HTMLButtonElement>(null);
  const [giveFromMore, setGiveFromMore] = useState(false);
  const givePicker =
    give === null
      ? null
      : {
          choices: assignees,
          me: names.me,
          suggest,
          agentLine: AVALON_PEOPLE_PICKER.agentStarts,
          onPick: (to: AvalonPeoplePickerRow) => give({ type: "give", to: to.principal }),
        };
  return (
    <>
      <Frame.Header>
        <div className="flex flex-col gap-2 pe-8 wrap-break-word">
          <div className="flex flex-wrap items-center gap-2">
            {status === null || change === null ? (
              <AvalonRecordChip tone={chip.tone} label={chip.label} />
            ) : (
              <Menu>
                <MenuTrigger
                  disabled={saving}
                  aria-label={`${AVALON_WORK_COPY.status}: ${view.status}. Change`}
                  render={
                    <button
                      type="button"
                      className="inline-flex items-center gap-0.5 rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    />
                  }
                >
                  <AvalonRecordChip tone={chip.tone} label={chip.label} />
                  <ChevronDownIcon aria-hidden className="size-3.5" />
                </MenuTrigger>
                <MenuPopup align="start">
                  {status.done ? (
                    <MenuItem onClick={() => change({ type: "state", state: "done" })}>
                      <CheckIcon />
                      {AVALON_WORK_COPY.done}
                    </MenuItem>
                  ) : null}
                  {status.reopen ? (
                    <MenuItem onClick={() => change({ type: "state", state: "open" })}>
                      <RotateCcwIcon />
                      {AVALON_WORK_COPY.reopen}
                    </MenuItem>
                  ) : null}
                  {status.states || status.waiting ? (
                    <StatusItems view={view} offer={offer} waitingOn={waitingOn} onAct={change} />
                  ) : null}
                </MenuPopup>
              </Menu>
            )}
            {view.urgent && !view.closed ? (
              <span className="flex items-center gap-1 text-xs font-medium text-warning-foreground">
                <FlagIcon aria-hidden className="size-3 fill-current" />
                {AVALON_WORK_URGENT.label}
              </span>
            ) : null}
            {view.heading === "Task" ? null : <Frame.Description>{view.heading}</Frame.Description>}
            {saving ? (
              <span role="status" className="text-xs text-muted-foreground">
                {AVALON_WORK_COPY.saving}
              </span>
            ) : null}
            <div className="ms-auto flex items-center gap-1">
              {!more ? null : (
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        ref={moreRef}
                        size="icon-sm"
                        variant="ghost"
                        disabled={saving}
                        aria-label={AVALON_TASK_RECORD.more}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <AvalonAskRecordMenuItems
                      agents={ask.agents}
                      onAsk={(agent) => void ask.ask(agent)}
                    />
                    {!pinActions.canPin ? null : (
                      <MenuItem onClick={() => setPinning(true)}>
                        <PinIcon />
                        {AVALON_PINS_COPY.pinToChat}
                      </MenuItem>
                    )}
                    {hasTopMenu && hasOtherMenu ? <MenuSeparator /> : null}
                    {!rename ? null : (
                      <>
                        <MenuItem
                          aria-label={AVALON_TASK_RECORD.renameTask}
                          onClick={() => props.onStartEdit("title")}
                        >
                          <PencilIcon />
                          {AVALON_TASK_RECORD.rename}
                        </MenuItem>
                        <MenuItem onClick={() => props.onStartEdit("brief")}>
                          <NotebookTextIcon />
                          {view.notes === null
                            ? AVALON_TASK_RECORD.addBrief
                            : AVALON_TASK_RECORD.editBrief}
                        </MenuItem>
                      </>
                    )}
                    {!canAddStep ? null : (
                      <MenuItem onClick={() => setShowSteps(true)}>
                        <ListChecksIcon />
                        {AVALON_WORK_STEPS.add}
                      </MenuItem>
                    )}
                    {!canLinkMilestone ? null : (
                      <MenuItem onClick={() => setShowMilestone(true)}>
                        <FlagIcon />
                        {props.item.tasks !== undefined
                          ? m(msg("Link task"))
                          : props.item.milestone !== undefined
                            ? m(msg("Change milestone"))
                            : m(AVALON_WORK_MILESTONE.label)}
                      </MenuItem>
                    )}
                    <MenuItem onClick={() => setShowMore((open) => !open)}>
                      {showMore ? AVALON_TASK_RECORD.hideDetails : AVALON_TASK_RECORD.moreDetails}
                    </MenuItem>
                    {!menu.give || givePicker === null || view.assignLabel === null ? null : (
                      <MenuItem onClick={() => setGiveFromMore(true)}>{view.assignLabel}</MenuItem>
                    )}
                    {!controls.menu.takeBack || give === null ? null : (
                      <MenuItem onClick={() => give({ type: "takeBack" })}>
                        {avalonWorkTakeLabel(props.item, names)}
                      </MenuItem>
                    )}
                    {!controls.menu.handBack ? null : (
                      <MenuItem onClick={() => setHandingBack(true)}>
                        <Undo2Icon />
                        {AVALON_WORK_HAND_BACK.button}
                      </MenuItem>
                    )}
                    {!controls.menu.drop || change === null ? null : (
                      <>
                        {menu.give || menu.takeBack || menu.handBack ? <MenuSeparator /> : null}
                        <MenuItem
                          variant="destructive"
                          onClick={() => change({ type: "state", state: "dropped" })}
                        >
                          <AvalonWorkStateIcon state="dropped" />
                          {AVALON_TASK_RECORD.drop}
                        </MenuItem>
                        {!shown.can?.undoPromise ? null : (
                          <MenuItem
                            onClick={() =>
                              change({ type: "state", state: "dropped", mistaken: true })
                            }
                          >
                            {m(AVALON_CHAT_AGREEMENT.mistake)}
                          </MenuItem>
                        )}
                      </>
                    )}
                  </MenuPopup>
                </Menu>
              )}
              {givePicker === null ? null : (
                <AvalonPeoplePickerButton
                  {...givePicker}
                  from={{ open: giveFromMore, onOpenChange: setGiveFromMore, anchor: moreRef }}
                />
              )}
            </div>
          </div>
          {retitling ? null : (
            <Frame.Title tabIndex={-1} data-avalon-title>
              {view.title}
            </Frame.Title>
          )}
          <AvalonPromiseFrom
            environmentId={environmentId}
            orgId={orgId}
            promise={avalonPromiseOf(shown)}
          />
          {view.milestoneSummary === null ? null : (
            <p className="text-sm whitespace-normal text-foreground">{view.milestoneSummary}</p>
          )}
          {retitling || setLine === null ? null : (
            <p className="text-sm text-muted-foreground">{setLine}</p>
          )}
          {view.remarks.map((remark) => (
            <p key={remark} className="text-xs text-muted-foreground">
              {remark}
            </p>
          ))}
          <div className="flex flex-wrap items-start gap-x-3 gap-y-1 text-xs text-muted-foreground empty:hidden">
            <AvalonSinceLookedLine
              view={props.sinceLooked}
              className="w-auto"
              onOpen={() => scrollIntoViewRespectingMotion(activityRef.current)}
            />
          </div>
        </div>
      </Frame.Header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5">
        {edit === null || !retitling ? null : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              props.onSaveEdit();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={titleId}>Title</Label>
              <Input
                id={titleId}
                value={edit.title}
                autoComplete="off"
                autoFocus
                aria-describedby={titleCount === null ? undefined : titleCountId}
                aria-invalid={avalonWorkTitleTooLong(edit.title) || undefined}
                onChange={(event) => props.onEdit({ title: event.target.value })}
              />
              {titleCount === null ? null : (
                <p
                  id={titleCountId}
                  className={
                    avalonWorkTitleTooLong(edit.title)
                      ? "text-xs text-destructive-foreground tabular-nums"
                      : "text-xs text-muted-foreground tabular-nums"
                  }
                >
                  {titleCount}
                </p>
              )}
              {moved?.title == null ? null : (
                <p className="text-xs text-muted-foreground">
                  {AVALON_WORK_COPY.nowSays(moved.title)}
                </p>
              )}
            </div>
            {edit.part === "title" ? null : briefField(edit)}
            {editFoot}
          </form>
        )}
        {view.tasks === null ? null : (
          <Section title={m(AVALON_WORK_MILESTONE.tasks)}>
            {view.tasks.length === 0 ? (
              <p className="text-sm text-muted-foreground">{m(AVALON_WORK_MILESTONE.noTasks)}</p>
            ) : (
              <ul className="-mx-1 flex flex-col">
                {view.tasks.map((row) => (
                  <li key={row.key}>
                    <AvalonWorkRow
                      chat={taskChat}
                      row={row}
                      saving={false}
                      onOpen={() => props.onOpenKey(row.key)}
                      onAct={null}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
        {showMilestonePanel && (props.item.milestone !== undefined || hasMilestoneChoices) ? (
          <MilestoneLinks
            key={props.item.key}
            target={props}
            item={props.item}
            editable={props.canChange}
            disabled={saving}
            expanded={showMilestone}
            onOpen={props.onOpenKey}
          />
        ) : null}
        <div className="flex flex-col gap-3">
          <AvalonNextStepCard
            step={step}
            head={
              <div className="-ms-2 flex flex-wrap items-center gap-1">
                {holderOnCard && held.opens && givePicker !== null ? (
                  <AvalonPeoplePickerButton
                    {...givePicker}
                    trigger={
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={saving}
                        aria-label={`${held.name}. ${view.assignLabel ?? AVALON_TASK_RECORD.heldBy}`}
                      >
                        <AvalonNextStepWho step={step} />
                        <ChevronDownIcon />
                      </Button>
                    }
                  />
                ) : (
                  <span className="px-2">
                    <AvalonNextStepWho step={step} />
                  </span>
                )}
                {due === null ? null : due.opens && reword !== null ? (
                  <DueMenu
                    view={view}
                    label={due.label}
                    late={due.late}
                    now={props.now}
                    zone={names.zone}
                    saving={saving}
                    onAct={reword}
                  />
                ) : (
                  <span
                    className={cn(
                      "flex items-center gap-1.5 px-2 text-sm",
                      due.late ? "text-destructive-foreground" : "text-muted-foreground",
                    )}
                  >
                    <ClockIcon aria-hidden className="size-4" />
                    {due.label}
                  </span>
                )}
                {view.owner.principal._tag === "agent" ? (
                  <AvalonWorkLeadChat
                    environmentId={environmentId}
                    orgId={orgId}
                    agentId={view.owner.principal.agentId}
                    name={view.owner.name}
                  />
                ) : null}
              </div>
            }
            footnote={
              stepActs.some((act) => act.id === "done" || act.id === "reopen")
                ? view.leadNote
                : null
            }
          >
            {stepActs.length === 0 ? null : (
              <div className="flex flex-wrap items-center gap-2">
                {stepActs.map((act, index) => {
                  const variant = index === 0 ? "default" : "outline";
                  if (act.id === "openWaiting")
                    return step.waiting === null ? null : (
                      <Button
                        key={act.id}
                        size="sm"
                        variant={variant}
                        render={
                          <Link
                            to="/avalon/$environmentId/$orgId/$chatId"
                            params={{ environmentId, orgId, chatId: step.waiting.chatId }}
                            search={{ message: step.waiting.messageId }}
                          />
                        }
                      >
                        <MessageSquareIcon />
                        {act.label}
                      </Button>
                    );
                  if (act.id === "give")
                    return givePicker === null ? null : (
                      <AvalonPeoplePickerButton
                        key={act.id}
                        {...givePicker}
                        trigger={
                          <Button
                            size="sm"
                            variant={variant}
                            disabled={saving}
                            aria-label={act.label}
                          >
                            {act.label}
                            <ChevronDownIcon />
                          </Button>
                        }
                      />
                    );
                  if (act.id === "handBack")
                    return (
                      <Button
                        key={act.id}
                        size="sm"
                        variant={variant}
                        disabled={saving}
                        onClick={() => setHandingBack(true)}
                      >
                        <Undo2Icon />
                        {act.label}
                      </Button>
                    );
                  return (
                    <Button
                      key={act.id}
                      size="sm"
                      variant={variant}
                      disabled={saving}
                      aria-busy={saving && index === 0}
                      // A double click's second click would land on Reopen once Mark done lands.
                      onClick={(event) =>
                        event.detail > 1 && (act.id === "done" || act.id === "reopen")
                          ? undefined
                          : stepAct(act.id)
                      }
                    >
                      {act.id === "keep" || act.id === "done" ? <CheckIcon /> : null}
                      {act.id === "reopen" ? <RotateCcwIcon /> : null}
                      {act.id === "keep" ? AVALON_WORK_COPY.keep : act.label}
                    </Button>
                  );
                })}
              </div>
            )}
          </AvalonNextStepCard>
          {props.notice === null || edit !== null ? null : (
            <AvalonWorkNoticeLine
              notice={props.notice}
              saving={saving}
              onUndo={props.onUndo}
              onDismiss={props.onDismiss}
            />
          )}
        </div>
        {edit !== null && edit.part === "brief" ? (
          <Section title={AVALON_TASK_RECORD.brief}>
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                props.onSaveEdit();
              }}
            >
              {briefField(edit)}
              {editFoot}
            </form>
          </Section>
        ) : edit !== null || brief === null ? null : (
          <Section
            title={AVALON_TASK_RECORD.brief}
            action={
              reword === null ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={saving}
                  aria-label={AVALON_TASK_RECORD.editBrief}
                  onClick={() => props.onStartEdit("brief")}
                >
                  <PencilIcon />
                  {AVALON_TASK_RECORD.edit}
                </Button>
              )
            }
          >
            {brief.words && view.notes !== null ? (
              <p className="whitespace-pre-wrap wrap-break-word text-sm text-foreground">
                {view.notes}
              </p>
            ) : null}
            {briefBy === null ? null : (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {briefBy.avatar === null ? null : (
                  <AvalonAvatar avatar={briefBy.avatar} size="xs" />
                )}
                {briefBy.name}, {briefBy.when}
              </p>
            )}
            <AvalonNotesVersions
              item={props.item}
              names={names}
              now={props.now}
              busy={saving}
              onRestore={change === null ? null : (notes) => change({ type: "edit", notes })}
            />
          </Section>
        )}
        <AvalonRecordFields target={props} record={view.key} list="work" />
        <AvalonTaskDiscussCard
          environmentId={environmentId}
          orgId={orgId}
          item={shown}
          names={names}
          now={props.now}
          teammates={withChoices}
        />
        {stepsVisible && view.steps !== null ? (
          <AvalonTaskSteps
            steps={view.steps}
            saving={saving}
            autoFocus={showSteps && view.steps.items.length === 0}
            onAct={change !== null && view.steps.editable ? change : null}
          />
        ) : null}
        {!showMore ? null : (
          <Section
            title={AVALON_TASK_RECORD.details}
            action={
              <Button size="xs" variant="ghost" onClick={() => setShowMore(false)}>
                {AVALON_TASK_RECORD.hideDetails}
              </Button>
            }
          >
            <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
              {withView.people.length === 0 && !withView.add ? null : (
                <AvalonTaskWithLine
                  with={withView}
                  saving={saving}
                  picker={{
                    choices: withChoices,
                    me: names.me,
                    suggest,
                    agentLine: null,
                    onPick: (to) => setWith("added", to.principal),
                  }}
                  onRemove={(key) => {
                    const who = withView.people.find((one) => one.key === key);
                    if (who !== undefined) setWith("removed", who.principal);
                  }}
                  onLeave={() => {
                    const me = withView.people.find((one) => one.act === "leave");
                    if (me !== undefined) setWith("left", me.principal);
                  }}
                />
              )}
              {choices === null || (!view.can.project && view.project === null) ? null : (
                <>
                  <dt className="text-muted-foreground">{AVALON_WORK_NEW_COPY.projectLabel}</dt>
                  <dd className="flex min-w-0 items-center gap-2 text-foreground">
                    <AvalonTaskPlaceMenu
                      target={{ environmentId, orgId }}
                      noun="project"
                      label={AVALON_WORK_NEW_COPY.projectLabel}
                      value={view.project}
                      choices={choices.projects}
                      done={choices.doneProjects}
                      saving={saving}
                      clearable={view.can.clearProject}
                      onPick={
                        change === null || !view.can.project
                          ? null
                          : (project) => change({ type: "place", project })
                      }
                      onOpen={() => {
                        if (view.project !== null) props.onOpenProject(view.project.key);
                      }}
                    />
                  </dd>
                </>
              )}
              {choices === null || (!view.can.party && view.party === null) ? null : (
                <>
                  <dt className="text-muted-foreground">{AVALON_WORK_NEW_COPY.clientLabel}</dt>
                  <dd className="flex min-w-0 flex-wrap items-center gap-2 text-foreground">
                    <AvalonTaskPlaceMenu
                      target={{ environmentId, orgId }}
                      noun="client"
                      label={AVALON_WORK_NEW_COPY.clientLabel}
                      value={view.party}
                      choices={choices.clients}
                      saving={saving}
                      onPick={
                        change === null || !view.can.party
                          ? null
                          : (party) => change({ type: "place", party })
                      }
                      onOpen={
                        opensClients
                          ? () => {
                              if (view.party !== null) props.onOpenClient(view.party.key);
                            }
                          : null
                      }
                      {...(reword === null || view.closed
                        ? {}
                        : {
                            side: {
                              value: view.side,
                              onPick: (side) => reword({ type: "place", side }),
                            },
                          })}
                    />
                    {view.party === null || view.side !== "theirs" ? null : (
                      <span className="text-xs text-muted-foreground">
                        {AVALON_WORK_NEW_COPY.sideTheirs}
                      </span>
                    )}
                  </dd>
                  {clientStays === null ? null : (
                    <dd className="col-start-2 -mt-1 text-xs text-muted-foreground">
                      {clientStays}
                    </dd>
                  )}
                </>
              )}
              {change === null || view.steps?.editable !== true || view.closed ? null : (
                <>
                  <dt className="text-muted-foreground">{AVALON_WORK_URGENT.label}</dt>
                  <dd className="flex min-w-0 items-center gap-2 text-foreground">
                    <Switch
                      checked={view.urgent}
                      disabled={saving}
                      onCheckedChange={(checked) => change({ type: "urgent", urgent: checked })}
                      aria-label={AVALON_WORK_URGENT.label}
                    />
                  </dd>
                </>
              )}
              {view.repeat === null && !(change !== null && view.can.repeat === true) ? null : (
                <>
                  <dt className="text-muted-foreground">{AVALON_WORK_REPEAT.label}</dt>
                  <dd className="flex min-w-0 items-center gap-2 text-foreground">
                    {change === null || view.can.repeat !== true || view.closed ? (
                      <span>{view.repeat?.text ?? AVALON_WORK_REPEAT.never}</span>
                    ) : (
                      <RepeatMenu view={view} saving={saving} onAct={change} />
                    )}
                  </dd>
                </>
              )}
            </dl>
            <AvalonWorkAudienceRow
              environmentId={environmentId}
              orgId={orgId}
              itemKey={props.item.key}
              view={view}
              names={names}
              disabled={saving}
              onMark={change === null ? null : (on) => change({ type: "private", private: on })}
            />
            {origin === null ? null : <p className="text-xs text-muted-foreground">{origin}</p>}
          </Section>
        )}
        <div ref={activityRef}>
          <AvalonTaskActivity
            environmentId={environmentId}
            orgId={orgId}
            itemKey={props.item.key}
            item={props.item}
            names={names}
            now={props.now}
            note={view.historyNote}
            reason={step.words === view.reason ? null : view.reason}
            onOpenProject={props.onOpenProject}
          />
        </div>
        <AvalonWorkLinks
          {...props}
          item={props.shown}
          title={AVALON_TASK_RECORD.linked}
          links={view.links}
          itemKey={view.key}
          addLink={canAddLink && view.can.links === true}
        />
      </div>
      {pinning ? (
        <AvalonPinToChatDialog
          open={pinning}
          onOpenChange={setPinning}
          environmentId={environmentId}
          orgId={orgId}
          recordKey={view.key}
          recordTitle={view.title}
        />
      ) : null}
      {view.handBackTo === null || change === null ? null : (
        <AvalonWorkHandBack
          environmentId={environmentId}
          orgId={orgId}
          itemKey={view.key}
          to={view.handBackTo}
          open={handingBack}
          onOpenChange={setHandingBack}
          onDone={props.onClose}
        />
      )}
    </>
  );
}

/** Everything linked to an entry, both ways, by kind; then its pull requests, workers and pages. */
export function AvalonWorkLinks(
  props: AvalonWorkTarget & {
    readonly item: Parameters<typeof avalonLinked>[0];
    readonly links: ReadonlyArray<AvalonWorkLinkView>;
    /** A task's reads "Linked", as the phone's does; a list entry's keeps "Links". */
    readonly title?: string;
    /** The entry the links are on, and whether this viewer may add a web link to it. */
    readonly itemKey?: AvalonRecordKey;
    readonly addLink?: boolean;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
  },
) {
  const navigate = useNavigate();
  const here = useAvalonOpenHere();
  const named = useAvalonSectionNamed(props.environmentId);
  const rest = avalonLinkedRest(props.links);
  return (
    <AvalonLinkedGroups
      item={props.item}
      title={props.title ?? "Links"}
      // Both panels show the entry's client, project and milestone in their rows already.
      parentsShown
      named={named}
      // A task or list entry opens on this panel; a doc, client or project has its own page.
      // A doc made into a file (an invoice's PDF) opens over the panel.
      onOpen={(to) =>
        to._tag === "record" && (to.kind === "task" || to.kind === "entry")
          ? props.onOpenKey(to.key)
          : to._tag === "record" && to.kind === "doc"
            ? void openAvalonDoc(
                props,
                to.key,
                here.doc === null
                  ? () => void openDestination(navigate, props, to)
                  : () => here.doc?.(AvalonRecordKey.make(to.key)),
                here.file,
              )
            : void openDestination(navigate, props, to)
      }
    >
      {rest.length === 0 && props.addLink !== true ? null : (
        <>
          {rest.length === 0 ? null : (
            <ul className="flex flex-col">
              {rest.map((link) => (
                <li key={link.key}>
                  <AvalonWorkLink
                    link={link}
                    environmentId={props.environmentId}
                    orgId={props.orgId}
                    {...(props.itemKey === undefined ? {} : { itemKey: props.itemKey })}
                    onOpenKey={props.onOpenKey}
                  />
                </li>
              ))}
            </ul>
          )}
          {props.addLink !== true || props.itemKey === undefined ? null : (
            <AvalonTaskLinkAdd
              environmentId={props.environmentId}
              orgId={props.orgId}
              itemKey={props.itemKey}
            />
          )}
        </>
      )}
    </AvalonLinkedGroups>
  );
}

/** What links to an entry or doc and what it links to, by kind; `children` follow the groups. */
export function AvalonLinkedGroups(props: {
  readonly item: Parameters<typeof avalonLinked>[0];
  readonly title: string;
  readonly parentsShown: boolean;
  /** Avalon's words about clients in the company's own name for them. */
  readonly named?: (text: string) => string;
  readonly onOpen: (to: AvalonNotificationDestination) => void;
  readonly children?: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<AvalonLinkedGroupName>>(new Set());
  const linked = avalonLinked(props.item, undefined, {
    expanded,
    parentsShown: props.parentsShown,
  });
  const children = props.children ?? null;
  if (linked.groups.length === 0 && children === null && linked.unlisted === 0) return null;
  return (
    <Section title={props.title}>
      {linked.groups.map((group) => (
        <div key={group.group} className="flex flex-col">
          <h4 className="px-1 text-xs text-muted-foreground">
            {(props.named ?? String)(AVALON_LINKED.group[group.group])}
          </h4>
          <ul className="flex flex-col">
            {group.items.map((item) => {
              const { open } = item;
              const content = (
                <>
                  {item.number === null ? null : (
                    <span className="shrink-0 text-xs text-muted-foreground">{item.number}</span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-foreground">
                    {item.title ?? AVALON_LINKED.message}
                  </span>
                  {item.deleted === true ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {AVALON_DOCS.archived}
                    </span>
                  ) : null}
                </>
              );
              return (
                <li key={item.key}>
                  {open === null ? (
                    <div className={LINK_ROW}>{content}</div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => props.onOpen(open)}
                      className={`${LINK_ROW} ${LINK_ROW_OPENS}`}
                    >
                      {content}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {group.more === 0 ? null : (
            <div>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setExpanded(new Set([...expanded, group.group]))}
              >
                {AVALON_LINKED.more(group.more)}
              </Button>
            </div>
          )}
        </div>
      ))}
      {children}
      {linked.unlisted === 0 ? null : (
        <p className="px-1 text-xs text-muted-foreground">
          {AVALON_LINKED.unlisted(linked.unlisted)}
        </p>
      )}
    </Section>
  );
}

const PLACE_ROW = "flex min-w-0 flex-1 truncate";

/**
 * The client or project a task is under: pick another, found by typing as the new-task form
 * does, take it off, or open the one it has.
 */
export function AvalonTaskPlaceMenu(given: {
  readonly target: AvalonWorkTarget;
  readonly noun: "client" | "project";
  readonly label: string;
  readonly value: AvalonWorkRef | null;
  readonly choices: ReadonlyArray<AvalonWorkRef>;
  /** Done projects, under their own heading after the open ones. */
  readonly done?: ReadonlyArray<AvalonWorkRef>;
  /** The only keys this viewer may pick; null or absent for any. */
  readonly only?: ReadonlySet<string> | null;
  readonly saving: boolean;
  /** Null where the task can't be changed, which leaves only opening it. */
  readonly onPick: ((value: AvalonWorkRef | null) => void) | null;
  /** Whether "None" is offered: the host may let a value change but not be cleared. */
  readonly clearable?: boolean;
  /** Null where the viewer can't open it: the name is plain text, never a link that refuses. */
  readonly onOpen: (() => void) | null;
  /** A client's: who owes the task, us or them. */
  readonly side?: {
    readonly value: "ours" | "theirs";
    readonly onPick: (side: "ours" | "theirs") => void;
  };
}) {
  // A client picker says the company's own word for Clients in its label and its own rows.
  const clientShell = useAvalonShell(given.target.environmentId);
  const props = avalonPickerNamed(clientShell, given);
  const { value, onPick, side } = props;
  const clientNoun = avalonSectionNoun(clientShell, "clients");
  const find = avalonPlaceFind(props.noun, clientShell);
  const search = useAvalonPickerSearch(
    props.target,
    props.noun === "client" ? "clients" : "projects",
    props.done !== undefined,
    true,
  );
  const query = search.state.text;
  const view = avalonPickerSearchView({
    noun: props.noun,
    search: search.state,
    loaded: { open: props.choices, done: props.done ?? [] },
    held: value,
    only: props.only ?? null,
    called: props.noun === "client" ? clientNoun : "project",
  });
  const groups = avalonTaskProjectMenu({ projects: view.open, doneProjects: view.done });
  const first = groups
    .flatMap((group) => group.choices)
    .find((choice) => choice.key !== value?.key);
  const [open, setOpen] = useState(false);
  if (onPick === null) {
    if (value === null) return null;
    const { onOpen } = props;
    return onOpen === null ? (
      <span className="max-w-60 truncate">{value.title}</span>
    ) : (
      <Button size="xs" variant="ghost" onClick={onOpen}>
        {value.title}
      </Button>
    );
  }
  return (
    <Menu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) search.type("");
      }}
    >
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            disabled={props.saving}
            aria-label={`${props.label}: ${value?.title ?? AVALON_WORK_NEW_COPY.none}. Change`}
          />
        }
      >
        <span className="max-w-40 truncate">{value?.title ?? AVALON_WORK_NEW_COPY.none}</span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start" className="max-w-80">
        <MenuSearchInput
          autoFocus
          busy={view.loading}
          value={query}
          onChange={(event) => search.type(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || query.trim() === "" || first === undefined) return;
            event.preventDefault();
            setOpen(false);
            search.type("");
            onPick(first);
          }}
          placeholder={find}
          aria-label={find}
        />
        {value === null || props.onOpen === null ? null : (
          <>
            <MenuItem onClick={props.onOpen}>
              <span className={PLACE_ROW}>Open {value.title}</span>
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        {groups.map((group, index) => (
          <MenuGroup key={group.label ?? ""}>
            {index === 0 ? null : <MenuSeparator />}
            {group.label === null ? null : <MenuGroupLabel>{group.label}</MenuGroupLabel>}
            {group.choices.map((choice) => (
              <MenuItem
                key={choice.key}
                disabled={choice.key === value?.key}
                title={choice.title}
                onClick={() => onPick(choice)}
              >
                <span className={PLACE_ROW}>{choice.title}</span>
              </MenuItem>
            ))}
          </MenuGroup>
        ))}
        {view.loading && groups.length === 0 ? (
          <MenuItem disabled>{AVALON_PICKER_COPY.searching}</MenuItem>
        ) : view.failure !== null ? (
          <MenuItem
            closeOnClick={false}
            disabled={!view.failure.retry}
            onClick={() => void search.retry()}
          >
            {view.failure.text}
          </MenuItem>
        ) : view.note !== null ? (
          <MenuItem disabled>{view.note}</MenuItem>
        ) : null}
        {value === null || props.clearable === false ? null : (
          <>
            {groups.length === 0 ? null : <MenuSeparator />}
            <MenuItem onClick={() => onPick(null)}>{AVALON_WORK_NEW_COPY.none}</MenuItem>
          </>
        )}
        {value === null || side === undefined ? null : (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => side.onPick(side.value === "theirs" ? "ours" : "theirs")}>
              {side.value === "theirs"
                ? AVALON_WORK_NEW_COPY.sideOurs
                : `${AVALON_WORK_NEW_COPY.sideTheirs}, not us`}
            </MenuItem>
          </>
        )}
        {value === null && props.choices.length === 0 && query.trim() === "" ? (
          <MenuItem disabled>Nothing to pick yet</MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/** Where the task stands, other than done: started, waiting on someone, or not worth doing. */
function StatusItems(props: {
  readonly view: AvalonWorkItemView;
  readonly offer: ReturnType<typeof avalonWorkStatusOffer>;
  readonly waitingOn: ReturnType<typeof avalonWorkAssignees>;
  readonly onAct: (action: AvalonWorkAction) => void;
}) {
  const { view, offer } = props;
  const people = [...props.waitingOn.people, ...props.waitingOn.leads];
  return (
    <>
      {offer.states.map((choice) => (
        <MenuItem
          key={choice.state}
          disabled={view.state === choice.state}
          onClick={() => props.onAct({ type: "state", state: choice.state })}
        >
          <AvalonWorkStateIcon state={choice.state} />
          {choice.label}
        </MenuItem>
      ))}
      {!offer.waiting ? null : (
        <MenuSub>
          <MenuSubTrigger>
            <AvalonWorkStateIcon state="waiting" />
            {AVALON_WORK_COPY.waitingOn}
          </MenuSubTrigger>
          <MenuSubPopup>
            {people.map((row) => (
              <MenuItem
                key={row.key}
                disabled={row.current || row.invited}
                onClick={() =>
                  props.onAct({ type: "state", state: "waiting", waitingOn: row.principal })
                }
              >
                <AvalonAvatar avatar={row.avatar} size="xs" />
                <span className="min-w-0 flex-1 truncate">{row.name}</span>
                {row.invited ? (
                  <span className="text-xs text-muted-foreground">Invited</span>
                ) : null}
              </MenuItem>
            ))}
            {people.length === 0 ? null : <MenuSeparator />}
            <MenuItem
              disabled={view.state === "waiting" && view.waitingOn === null}
              onClick={() => props.onAct({ type: "state", state: "waiting", waitingOn: null })}
            >
              {AVALON_WORK_COPY.waitingOnNobody}
            </MenuItem>
          </MenuSubPopup>
        </MenuSub>
      )}
    </>
  );
}

/** How the task comes back once closed: the usual rules, or off. It needs a due date to go from. */
function RepeatMenu(props: {
  readonly view: AvalonWorkItemView;
  readonly saving: boolean;
  readonly onAct: (action: AvalonWorkAction) => void;
}) {
  const { view } = props;
  const shown = view.repeat?.text ?? AVALON_WORK_REPEAT.never;
  const dated = view.due !== null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="outline"
            disabled={props.saving}
            aria-label={`${AVALON_WORK_REPEAT.label}: ${shown}. Change`}
          />
        }
      >
        {view.repeat === null ? null : <RepeatIcon aria-hidden />}
        {shown}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuGroup>
          <MenuGroupLabel>
            {dated ? AVALON_WORK_REPEAT.note : AVALON_WORK_REPEAT.needsDue}
          </MenuGroupLabel>
          {AVALON_WORK_REPEAT.choices.map((choice) => (
            <MenuItem
              key={choice.label}
              disabled={!dated || avalonSameRepeat(choice.rule, view.repeat?.rule ?? null)}
              onClick={() => props.onAct({ type: "repeat", rule: choice.rule })}
            >
              {choice.label}
            </MenuItem>
          ))}
        </MenuGroup>
        {view.repeat === null ? null : (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => props.onAct({ type: "repeat", rule: null })}>
              {AVALON_WORK_REPEAT.stop}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** The card's due button: the days people pick, any other day, or none. */
function DueMenu(props: {
  readonly view: AvalonWorkItemView;
  /** "Due today, 5:00 PM" (`avalonTaskDue`), red when late. */
  readonly label: string;
  readonly late: boolean;
  readonly now: Date;
  readonly zone: string | null;
  readonly saving: boolean;
  readonly onAct: (action: AvalonWorkAction) => void;
}) {
  const { view } = props;
  const picked = view.dueDay === null ? undefined : new Date(`${view.dueDay}T00:00:00`);
  // A day picked in the calendar submenu doesn't close the menu the way an item does.
  const [open, setOpen] = useState(false);
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        render={
          <Button
            size="sm"
            variant="ghost"
            disabled={props.saving}
            aria-label={`${props.label}. Change`}
          />
        }
      >
        <ClockIcon aria-hidden />
        <span className={props.late ? "text-destructive-foreground" : undefined}>
          {props.label}
        </span>
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start">
        {avalonWorkDueChoices(props.now, props.zone).map((choice) => (
          <MenuItem
            key={choice.day}
            disabled={choice.day === view.dueDay}
            onClick={() => props.onAct({ type: "due", day: choice.day })}
          >
            {choice.label}
          </MenuItem>
        ))}
        <MenuSub>
          <MenuSubTrigger>{AVALON_WORK_COPY.pickDate}</MenuSubTrigger>
          <MenuSubPopup>
            <Calendar
              mode="single"
              {...(weekStartsOn === undefined ? {} : { weekStartsOn })}
              selected={picked}
              defaultMonth={picked ?? props.now}
              onSelect={(date) => {
                if (date === undefined) return;
                setOpen(false);
                props.onAct({ type: "due", day: avalonWorkDayOf(date) });
              }}
            />
          </MenuSubPopup>
        </MenuSub>
        {view.due === null ? null : (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => props.onAct({ type: "due", day: null })}>
              {AVALON_WORK_COPY.noDate}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** Who the task can go to: agents first, then people; giving to an agent starts it at once. */
export function GiveItems(props: {
  readonly assignees: ReturnType<typeof avalonWorkAssignees>;
  readonly onGive: (to: AvalonWorkAssignee) => void;
  /** Under the agents; a task's says giving one starts it. */
  readonly leadsHint?: string | null;
}) {
  const { assignees } = props;
  const group = (title: string, rows: ReadonlyArray<AvalonWorkAssignee>) =>
    rows.length === 0 ? null : (
      <MenuGroup>
        <MenuGroupLabel>{title}</MenuGroupLabel>
        {rows.map((row) => (
          <MenuItem
            key={row.key}
            disabled={row.current || row.invited}
            onClick={() => props.onGive(row)}
          >
            <AvalonAvatar avatar={row.avatar} size="xs" />
            <span className="min-w-0 flex-1 truncate">{row.name}</span>
            {row.current || row.invited ? (
              <span className="text-xs text-muted-foreground">
                {row.current ? "Has it" : "Invited"}
              </span>
            ) : null}
          </MenuItem>
        ))}
      </MenuGroup>
    );
  return (
    <>
      {group(AVALON_WORK_ASSIGN.leads, assignees.leads)}
      {assignees.leads.length === 0 || props.leadsHint === null ? null : (
        <p className="max-w-64 px-2 pb-1.5 text-xs text-muted-foreground">
          {props.leadsHint ?? AVALON_WORK_ASSIGN.leadsHint}
        </p>
      )}
      {group(AVALON_WORK_ASSIGN.people, assignees.people)}
    </>
  );
}

/**
 * The owner's chat with the lead that has the task, which is where it reports back. This and the
 * other ways from a task to a chat push over the task without closing it: closing is a history
 * step back that can land after the push and leave the person in Tasks.
 */
function AvalonWorkLeadChat(
  props: AvalonWorkTarget & {
    readonly agentId: string;
    readonly name: string;
  },
) {
  const { environmentId, orgId } = props;
  // The owner's list keeps a retired agent, whose chat is where it is restored.
  const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(environmentId));
  const result = useAtomValue(
    canRestore
      ? avalonClient.agents({ environmentId, orgId })
      : avalonClient.leads({ environmentId, input: { orgId } }),
  );
  const lead = Option.getOrNull(AsyncResult.value(result))?.leads.find(
    (held) => held.agentId === props.agentId,
  );
  if (lead === undefined) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      render={
        <Link
          to="/avalon/$environmentId/$orgId/$chatId"
          params={{ environmentId, orgId, chatId: lead.ownerChatId }}
        />
      }
    >
      <MessageSquareIcon />
      Chat with {props.name}
    </Button>
  );
}

const LINK_ROW =
  "flex min-h-9 w-full items-center gap-3 rounded-md px-1 py-1.5 text-start text-sm outline-none ring-ring";
const LINK_ROW_OPENS = "hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

function AvalonWorkLink(
  props: AvalonWorkTarget & {
    readonly link: AvalonWorkLinkView;
    readonly itemKey?: AvalonRecordKey;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
  },
) {
  const { link } = props;
  const { open } = link;
  const Icon = LINK_ICON[link.kind];
  const content = (
    <>
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-foreground">{link.label}</span>
      {link.detail === null ? null : (
        <span className="shrink-0 text-xs text-muted-foreground">{link.detail}</span>
      )}
    </>
  );
  // A lead's work opens its thread the way its task card does, beside whatever the row opens;
  // the Avalon web app has no threads.
  const thread =
    link.thread === null || AVALON_WEB_ONLY ? null : (
      <Button
        size="xs"
        variant="ghost"
        render={<Link to="/$environmentId/$threadId" params={link.thread} />}
      >
        {AVALON_WORK_COPY.openThread}
      </Button>
    );
  const row =
    open === null ? (
      <div className={LINK_ROW}>{content}</div>
    ) : open.type === "chat" ? (
      <Link
        to="/avalon/$environmentId/$orgId/$chatId"
        params={{ environmentId: props.environmentId, orgId: props.orgId, chatId: open.chatId }}
        className={`${LINK_ROW} ${LINK_ROW_OPENS}`}
      >
        {content}
      </Link>
    ) : open.type === "task" ? (
      <button
        type="button"
        onClick={() => props.onOpenKey(open.key)}
        className={`${LINK_ROW} ${LINK_ROW_OPENS}`}
      >
        {content}
      </button>
    ) : (
      <a
        href={open.href}
        target="_blank"
        rel="noreferrer"
        className={`${LINK_ROW} ${LINK_ROW_OPENS}`}
      >
        {content}
        <ExternalLinkIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </a>
    );
  const remove =
    link.removeUrl === undefined || props.itemKey === undefined ? null : (
      <AvalonTaskLinkRemove
        environmentId={props.environmentId}
        orgId={props.orgId}
        itemKey={props.itemKey}
        url={link.removeUrl}
        label={link.label}
      />
    );
  return thread === null && remove === null ? (
    row
  ) : (
    <div className="flex items-center gap-1">
      <div className="min-w-0 flex-1">{row}</div>
      {thread}
      {remove}
    </div>
  );
}

function MilestoneLinks(props: {
  target: AvalonWorkTarget;
  item: AvalonRecordDetail;
  editable: boolean;
  disabled: boolean;
  expanded: boolean;
  onOpen: (key: string) => void;
}) {
  const m = useMessages();
  const links = useAvalonMilestoneLinks(props.target, props.item, m);
  const current = props.item.milestone;
  // Keep suggested/change pills tucked behind the overflow menu unless explicitly expanded;
  // only an automatic milestone keeps its one-click Undo visible beside the linked name.
  const shownActions = !props.editable
    ? []
    : props.expanded
      ? links.actions
      : props.item.automaticMilestone === true && current !== undefined
        ? links.actions.slice(0, 1)
        : [];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      {current === undefined ? null : (
        <>
          <span className="text-muted-foreground">{m(AVALON_WORK_MILESTONE.label)}</span>
          <Button variant="ghost" size="sm" onClick={() => props.onOpen(current.key)}>
            <span className="max-w-48 truncate">{current.title}</span>
          </Button>
        </>
      )}
      {props.expanded && links.note !== null ? (
        <span className="text-muted-foreground">{links.note}</span>
      ) : null}
      {shownActions.map((action) => (
        <Button
          key={action.key ?? action.label}
          size="sm"
          variant="outline"
          disabled={links.busy || props.disabled}
          onClick={action.run}
        >
          <span className="max-w-48 truncate">{action.label}</span>
        </Button>
      ))}
      {links.problem === null ? null : (
        <p role="alert" className="text-destructive-foreground">
          {links.problem}
        </p>
      )}
    </div>
  );
}
