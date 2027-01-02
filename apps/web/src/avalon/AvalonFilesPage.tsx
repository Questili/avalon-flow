import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { AVALON_IMPORT_FILE } from "@t3tools/client-runtime/avalon/engine/importFile";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_FILES,
  AVALON_FILES_RECENT_LIMIT,
  avalonFileActionLabel,
  avalonFileActions,
  avalonFileMoreLabel,
  avalonFileClosed,
  avalonFileOwnersOnlySwitch,
  avalonFileRow,
  avalonFileTilePath,
  avalonFilesBrowse,
  avalonFilesCrumbs,
  avalonFilesEmptyTrashAsk,
  avalonFilesNameTaken,
  avalonFilesNotUploaded,
  avalonFilesPickerProblem,
  avalonFilesSorted,
  avalonFilesStemEnd,
  avalonFilesUploadRefused,
  avalonFilesProgress,
  avalonFilesWhere,
  avalonFilesAgainTitle,
  type AvalonFileAction,
  type AvalonFilesOutcome,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  AVALON_WHAT_WE_SELL,
  avalonWhatWeSellWays,
  type AvalonWhatWeSellWay,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_FILE_SEND,
  avalonFileSendable,
} from "@t3tools/client-runtime/avalon/avalonFileSend";
import type { AvalonFileId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonFileItem,
  AvalonFilePlanId,
  AvalonFileStep,
  AvalonFilesWhenWider,
} from "@t3tools/contracts/avalonFiles";
import type { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronLeftIcon,
  MessageSquareIcon,
  FileIcon,
  FileTextIcon,
  FilePlusIcon,
  FolderIcon,
  FolderPlusIcon,
  LockIcon,
  MoreHorizontalIcon,
  SearchIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../components/ui/empty";
import { Input } from "../components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../components/WorkspaceBreadcrumb";
import { releaseAttachmentUpload, useAttachmentUploadStore } from "../lib/attachmentUploadQueue";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { ACTION_ICONS } from "./avalonActionIcons";
import { cn } from "../lib/utils";
import { AvalonFilesDisplayControls } from "./AvalonFilesDisplayControls";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonWiderDialog } from "./AvalonWiderDialog";
import { avalonClient } from "./avalonClient";
import { avalonKeepFocus, avalonTakeLostFocus } from "./avalonFocus";
import { avalonImportFromFiles } from "./engine/importFile";
import { AvalonFileMark } from "./AvalonFileMark";
import { AvalonFileSendDialog } from "./AvalonFileSendDialog";
import { AvalonLoadFailed, AvalonWorkNotice, AvalonWorkRowSkeletons } from "./AvalonWorkParts";
import { AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { useNowMinuteMs } from "./useAvalonClock";
import {
  avalonFiles,
  uploadAvalonFile,
  useAvalonFilesChanges,
  useAvalonFilesDisplay,
  useAvalonFilesSearch,
  useAvalonRecentFiles,
} from "./useAvalonFiles";
import { useAvalonWhatWeSellStart } from "./useAvalonDocs";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./useAvalonWork";
import { appAtomRegistry } from "../rpc/atomRegistry";

/** Where each folder was scrolled to, so coming back from a file lands where it was left. */
const scrolled = new Map<string, number>();

type NotUploaded = { readonly files: ReadonlyArray<File>; readonly reason: string | null };
/**
 * Files an upload didn't keep, by connection, company and folder: the notice outlives a reconnect
 * that remounts the page (an upload still running lands it on the new mount), until the person
 * retries or dismisses it.
 */
const notUploadedAtom = Atom.family((_key: string) =>
  Atom.make<NotUploaded | null>(null).pipe(Atom.keepAlive),
);

/** What was opened from a list or its path goes with it: the keyboard then starts at the new list. */
const keepFilesFocus = avalonKeepFocus((page) => page.querySelector("[data-avalon-files]"));

const ROW =
  "flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

type Wider = {
  readonly text: string;
  readonly gains: ReadonlyArray<{ readonly name: string }>;
  readonly planId: AvalonFilePlanId;
} & (
  | {
      readonly kind: "move" | "copy";
      readonly canKeepNarrow: boolean;
      readonly ids: ReadonlyArray<AvalonFileId>;
      readonly to: AvalonFileStep;
    }
  // Undo puts back what was: it widens or it doesn't happen, nothing to keep narrow.
  // Its Undo toast's text, so Cancel puts the toast back.
  | { readonly kind: "undo"; readonly batchId: string; readonly title: string }
  // Lifting an item's own "owners only": it widens or it doesn't happen.
  | { readonly kind: "ownersOnly"; readonly item: AvalonFileItem }
);

const question = ({
  text,
  gains,
  planId,
}: Extract<AvalonFilesOutcome, { readonly _tag: "wider" }>) => ({ text, gains, planId });

/** Files of theirs an upload found there under the same names, until they say what to do. */
type Again = {
  readonly names: ReadonlyArray<string>;
  readonly answer: (same: "version" | "beside" | null) => void;
};

type Picking = { readonly kind: "move" | "copy"; readonly items: ReadonlyArray<AvalonFileItem> };

/**
 * Files on the web: the company's folders in list or grid view, with a path back up, the
 * everyday changes on each item, Trash, and Undo for the last change. A doc or a file opens in
 * place, beside the list or over it; the list keeps its folder and scroll meanwhile.
 */
export function AvalonFilesPage(
  props: AvalonWorkTarget & {
    readonly folderId: AvalonFileId | null;
    readonly trash: boolean;
    readonly onOpenFolder: (id: AvalonFileId | null) => void;
    readonly onOpenTrash: () => void;
    readonly onOpenDoc: (key: AvalonRecordKey) => void;
    readonly onOpenFile: (id: AvalonFileId) => void;
    /** The doc or file open beside the list, marked in it. */
    readonly selected: string | null;
    /** Kept mounted under a doc or file shown over it, so its folder and scroll stay. */
    readonly hidden: boolean;
  },
) {
  const { environmentId, orgId, trash } = props;
  const m = useMessages();
  const input = trash
    ? { orgId, view: "trash" as const }
    : props.folderId === null
      ? { orgId }
      : { orgId, folderId: props.folderId };
  const listAtom = avalonFiles.list({ environmentId, input });
  const result = useAtomValue(listAtom);
  const listed = Option.getOrNull(AsyncResult.value(result));
  // A folder that's gone reads exactly as one that isn't shared, as a file does.
  const gone =
    AsyncResult.isFailure(result) &&
    listed === null &&
    !trash &&
    ["gone", "refused"].includes(avalonFailure(result.cause, "").kind);
  const { names } = useAvalonWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  const display = useAvalonFilesDisplay();
  const changes = useAvalonFilesChanges(props, m);
  const { canChange, canEmpty, canLabel } = changes;
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const found = useAvalonFilesSearch(props, m);
  const starter = useAvalonWhatWeSellStart(props);
  const openedRow = useRef<HTMLButtonElement | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const place = trash ? "trash" : (props.folderId ?? "top");

  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<{
    readonly files: ReadonlyArray<File>;
    /** Files already in the folder. */
    readonly filed: number;
    readonly ids: ReadonlySet<string>;
  } | null>(null);
  const [making, setMaking] = useState(false);
  const [renaming, setRenaming] = useState<AvalonFileItem | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [wider, setWider] = useState<Wider | null>(null);
  const [again, setAgain] = useState<Again | null>(null);
  const [sending, setSending] = useState<AvalonFileItem | null>(null);
  const canPost = useAtomValue(avalonClient.send.permissionAtom(environmentId));
  const [emptying, setEmptying] = useState<{
    readonly title: string;
    readonly detail: string;
    readonly count: number;
    readonly revision: string;
  } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const lostAtom = (folderId: string) => notUploadedAtom(`${environmentId}:${orgId}:${folderId}`);
  const setLost = (folderId: string, next: NotUploaded | null) =>
    appAtomRegistry.set(lostAtom(folderId), next);
  // Uploaded rows the list hasn't shown yet: the folder says they're on their way, never empty,
  // until the next list arrives, whatever it holds.
  const [arriving, setArriving] = useState<{
    readonly place: string;
    readonly listed: typeof listed;
  } | null>(null);

  const folder = listed?.folder ?? null;
  const trashRevision = listed?.trashRevision;
  const crumbs = listed === null || trash ? [] : avalonFilesCrumbs(listed, m);
  const items =
    listed === null ? [] : avalonFilesBrowse(listed.items, trash ? "nameAsc" : display.sort);
  const lost = useAtomValue(lostAtom(trash || folder === null ? "" : folder.id));
  if (arriving !== null && (arriving.place !== place || arriving.listed !== listed))
    setArriving(null);
  const companyFolder = !trash && listed?.folder?.role === "company";
  const sellsStarter =
    companyFolder && starter !== null && !items.some((item) => item.doc?.whatWeSell === true)
      ? starter
      : null;
  const searching = !trash && found.searching;
  const atTop = props.folderId === null && !trash;
  const recents = useAvalonRecentFiles(
    props,
    atTop && !searching && AsyncResult.isSuccess(result) ? folder : null,
  );
  const [moreRecent, setMoreRecent] = useState(false);
  const shownRecents = moreRecent ? recents : recents.slice(0, AVALON_FILES_RECENT_LIMIT);
  const canAdd = canChange && !trash && folder !== null;
  // The empty state offers New folder and Upload itself, so the header doesn't repeat them.
  const emptyFolder =
    !searching && items.length === 0 && sellsStarter === null && busy === null && arriving === null;

  const refresh = () => appAtomRegistry.refresh(listAtom);
  const leave = () => {
    found.clear();
    setProblem(null);
  };
  const openFolder = (id: AvalonFileId | null) => {
    leave();
    props.onOpenFolder(id);
  };
  const openTrash = () => {
    leave();
    props.onOpenTrash();
  };

  /** A change's toast, with Undo while it can be undone. */
  const offerUndo = (title: string, batchId: string | null) => {
    const id = toastManager.add({
      type: "success",
      title,
      ...(batchId === null
        ? {}
        : {
            timeout: AVALON_UNDO_MS,
            actionProps: {
              children: m(AVALON_FILES.undo),
              onClick: () => {
                toastManager.close(id);
                void undo(batchId, undefined, title);
              },
            },
          }),
    });
  };
  /** One change: its toast with Undo, or the refusal in the host's words (returned, not shown). */
  const settle = (outcome: AvalonFilesOutcome): string | null => {
    if (outcome._tag !== "done") return outcome.text;
    setProblem(null);
    offerUndo(outcome.text, outcome.batchId);
    return null;
  };
  /** A change started from the list says its refusal above the list. */
  const shown = (said: string | null) => {
    if (said !== null) setProblem(said);
  };

  /** Null once done, or once the "who would see it" question is up; else the refusal. */
  const undo = async (batchId: string, plan?: AvalonFilePlanId, title = "") => {
    const outcome = await changes.undo(batchId, plan);
    if (outcome._tag === "done") setArriving(null);
    if (outcome._tag === "wider") {
      setWider({ kind: "undo", batchId, title, ...question(outcome) });
      return;
    }
    shown(settle(outcome));
  };

  /** Null once done, or once the "who would see it" question is up; else the refusal. */
  const moveOrCopy = async (
    kind: "move" | "copy",
    ids: ReadonlyArray<AvalonFileId>,
    to: AvalonFileStep,
    whenWider?: AvalonFilesWhenWider,
    plan?: AvalonFilePlanId,
  ) => {
    const outcome = await changes.moveOrCopy(kind, ids, to, whenWider, plan);
    if (outcome._tag === "wider") {
      setWider({
        kind,
        ids,
        to,
        canKeepNarrow: outcome.canKeepNarrow,
        ...question(outcome),
      });
      return null;
    }
    return settle(outcome);
  };

  const ownersOnly = async (item: AvalonFileItem, on: boolean, plan?: AvalonFilePlanId) => {
    setProblem(null);
    const outcome = await changes.ownersOnly(item, on, plan);
    if (outcome._tag === "wider") {
      setWider({ kind: "ownersOnly", item, ...question(outcome) });
      return;
    }
    shown(settle(outcome));
  };

  const act = async (action: AvalonFileAction, item: AvalonFileItem) => {
    setProblem(null);
    switch (action) {
      case "open":
        return open(item);
      case "rename":
        return setRenaming(item);
      case "move":
      case "copy":
        return setPicking({ kind: action, items: [item] });
      case "trash":
        return shown(settle(await changes.trash([item.id])));
      case "restore":
        return shown(settle(await changes.restore([item.id])));
    }
  };

  const open = (item: AvalonFileItem) => {
    if (item.kind === "folder") return openFolder(item.id);
    if (item.doc !== undefined) return props.onOpenDoc(item.doc.key as AvalonRecordKey);
    props.onOpenFile(item.id);
  };

  // Shown again after a doc or file over it, the list is put back where it was scrolled to.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores the list's DOM scroll position, which a hidden element loses, once its rows are there
  useLayoutEffect(() => {
    const at = scroller.current;
    if (props.hidden || at === null || listed === null) return;
    at.scrollTop = scrolled.get(place) ?? 0;
    if (props.selected === null && openedRow.current !== null) {
      const row = openedRow.current;
      openedRow.current = null;
      avalonTakeLostFocus(
        row.isConnected ? row : at.querySelector<HTMLElement>('[role="searchbox"]'),
      );
    }
  }, [props.hidden, place, listed, props.selected]);

  // One upload at a time, however it starts: a second would take over the first's banner, and the
  // files its Retry sends. Held from the drop itself, before `busy` is drawn.
  const uploading = useRef(false);
  const upload = (files: ReadonlyArray<File>) => {
    if (folder === null || files.length === 0 || uploading.current) return;
    setProblem(null);
    const local = avalonFilesUploadRefused(files, m);
    if (local !== null) return setProblem(local);
    uploading.current = true;
    void sendFiles(folder.id, files).finally(() => {
      uploading.current = false;
      setBusy(null);
    });
  };
  const sendFiles = async (at: AvalonFileId, files: ReadonlyArray<File>) => {
    setLost(at, null);
    const held = new Set<string>();
    for (let start = 0; start < files.length; start += PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      const chunk = files.slice(start, start + PROVIDER_SEND_TURN_MAX_ATTACHMENTS);
      const ids = new Set<string>();
      // The queue's own failure reads like a status code; the notice names the files instead.
      const attached = Promise.all(
        chunk.map((file) =>
          uploadAvalonFile(environmentId, file, ids, m(AVALON_FILES.uploadFailed)),
        ),
      ).catch(() => null);
      for (const id of ids) held.add(id);
      setBusy({ files, filed: start, ids });
      const attachments = await attached;
      let left = false;
      const outcome =
        attachments === null
          ? null
          : await changes.upload(at, attachments, async (names) => {
              const same = await new Promise<"version" | "beside" | null>((answer) =>
                setAgain({ names, answer }),
              );
              setAgain(null);
              left = same === null;
              return same;
            });
      if (left) break;
      if (outcome === null || outcome._tag !== "done") {
        setLost(at, {
          files: files.slice(start),
          reason: outcome === null ? null : outcome.text,
        });
        break;
      }
      setArriving({ place, listed });
      settle(outcome);
    }
    for (const id of held) releaseAttachmentUpload(id);
  };

  const dropOver = (event: DragEvent) => {
    if (!canAdd || searching || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy === null ? "copy" : "none";
    if (over !== (busy === null)) setOver(busy === null);
  };

  // The page's own header already says Files: the path shows once inside a folder or Trash.
  const header = (
    <div className="mx-auto flex min-h-11 w-full max-w-4xl shrink-0 items-center gap-2 px-4 pt-2">
      <WorkspaceBreadcrumb
        ariaLabel={m(AVALON_FILES.title)}
        className={cn("flex-1 overflow-hidden", !trash && crumbs.length <= 1 && "invisible")}
      >
        {trash ? (
          <>
            <WorkspaceBreadcrumbItem>
              <button
                type="button"
                className="truncate outline-none hover:text-foreground focus-visible:underline"
                onClick={() => openFolder(null)}
              >
                {m(AVALON_FILES.title)}
              </button>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <span className="truncate">{m(AVALON_FILES.trash)}</span>
            </WorkspaceBreadcrumbItem>
          </>
        ) : crumbs.length === 0 ? (
          <WorkspaceBreadcrumbItem current>
            <span className="truncate">{m(AVALON_FILES.title)}</span>
          </WorkspaceBreadcrumbItem>
        ) : (
          crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1;
            // The top and the two folders nearest stay; any between fold into "…", which opens
            // the nearest hidden one. On a narrow screen only the nearest two show.
            const between = crumbs.length > 4 && index > 0 && index < crumbs.length - 2;
            if (between && index !== crumbs.length - 3) return null;
            if (between) {
              return [
                <WorkspaceBreadcrumbSeparator
                  key={`${crumb.id}-sep`}
                  className="hidden @2xl:flex"
                />,
                <WorkspaceBreadcrumbItem key={crumb.id} className="hidden @2xl:flex">
                  <SharedTooltipTrigger
                    label={crumbs
                      .slice(1, -2)
                      .map((hidden) => hidden.name)
                      .join(" › ")}
                    render={
                      <button
                        type="button"
                        aria-label={crumb.name}
                        className="outline-none hover:text-foreground focus-visible:underline"
                        onClick={() => openFolder(crumb.id)}
                      />
                    }
                  >
                    …
                  </SharedTooltipTrigger>
                </WorkspaceBreadcrumbItem>,
              ];
            }
            const hidden = index < crumbs.length - 2 ? "hidden @2xl:flex" : "";
            const sepHidden = index - 1 < crumbs.length - 2 ? "hidden @2xl:flex" : "";
            return [
              index === 0 ? null : (
                <WorkspaceBreadcrumbSeparator key={`${crumb.id}-sep`} className={sepHidden} />
              ),
              <WorkspaceBreadcrumbItem
                key={crumb.id}
                current={last}
                className={cn("min-w-0 shrink", hidden)}
              >
                {last ? (
                  // The whole path, where narrow windows show only the nearest folders.
                  <SharedTooltipTrigger
                    label={crumbs.map((step) => step.name).join(" › ")}
                    render={<span className="truncate" />}
                  >
                    {crumb.name}
                  </SharedTooltipTrigger>
                ) : (
                  <SharedTooltipTrigger
                    label={crumb.name}
                    render={
                      <button
                        type="button"
                        className="max-w-24 truncate outline-none hover:text-foreground focus-visible:underline sm:max-w-40"
                        onClick={() => openFolder(crumb.top ? null : crumb.id)}
                      />
                    }
                  >
                    {crumb.name}
                  </SharedTooltipTrigger>
                )}
              </WorkspaceBreadcrumbItem>,
            ];
          })
        )}
      </WorkspaceBreadcrumb>
      {/* The toolbar comes in whole, once the folder is known, never a button at a time. */}
      {listed === null || gone ? null : (
        <div className="ms-auto flex shrink-0 items-center gap-1.5">
          {trash ? (
            canEmpty && items.length > 0 && trashRevision !== undefined ? (
              <Button
                size="sm"
                variant="destructive-outline"
                onClick={() => {
                  const { title, detail } = avalonFilesEmptyTrashAsk(items, m);
                  if (title === null) shown(detail);
                  else setEmptying({ title, detail, count: items.length, revision: trashRevision });
                }}
              >
                <Trash2Icon />
                {m(AVALON_FILES.emptyTrash)}
              </Button>
            ) : null
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                aria-label={m(AVALON_FILES.trash)}
                onClick={openTrash}
              >
                <Trash2Icon />
                <span className="hidden @2xl:inline">{m(AVALON_FILES.trash)}</span>
              </Button>
              {canAdd ? (
                <>
                  {emptyFolder ? null : (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={m(AVALON_FILES.newFolder)}
                        onClick={() => setMaking(true)}
                      >
                        <FolderPlusIcon />
                        <span className="hidden @2xl:inline">{m(AVALON_FILES.newFolder)}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="default"
                        aria-label={m(AVALON_FILES.upload)}
                        disabled={busy !== null}
                        onClick={() => fileInput.current?.click()}
                      >
                        <UploadIcon />
                        <span className="hidden @2xl:inline">{m(AVALON_FILES.upload)}</span>
                      </Button>
                    </>
                  )}
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    hidden
                    onChange={(event) => {
                      const chosen = [...(event.target.files ?? [])];
                      event.target.value = "";
                      upload(chosen);
                    }}
                  />
                </>
              ) : null}
            </>
          )}
        </div>
      )}
    </div>
  );

  const grid = !trash && !searching && display.view === "grid";
  const fileRow = (item: AvalonFileItem, where: string | null = null, recent = false) => (
    <FileRow
      key={item.id}
      environmentId={environmentId}
      orgId={orgId}
      item={item}
      where={where}
      names={names}
      now={now}
      grid={grid}
      showDate={recent || display.byDate}
      canChange={canChange}
      canLabel={canLabel}
      onOwnersOnly={(on) => void ownersOnly(item, on)}
      onSend={canPost && avalonFileSendable(item) ? () => setSending(item) : null}
      onImport={avalonImportFromFiles({ environmentId, orgId }, item)}
      selected={props.selected !== null && fileKey(item) === props.selected}
      onAct={(action, row) => {
        if (row && item.kind !== "folder") openedRow.current = row;
        void act(action, item);
      }}
    />
  );

  let body: ReactNode;
  if (gone) {
    body = (
      <AvalonWorkNotice
        {...avalonFileClosed(AVALON_FILES.folderGone, ownerLevel, m)}
        action={
          <Button size="sm" variant="outline" onClick={() => openFolder(null)}>
            <ArrowLeftIcon />
            {m(AVALON_FILES.toFiles)}
          </Button>
        }
      />
    );
  } else if (AsyncResult.isFailure(result) && listed === null) {
    body = (
      <AvalonLoadFailed
        what={m(trash ? AVALON_FILES.trashLoadFailed : AVALON_FILES.loadFailed)}
        cause={result.cause}
        onRetry={refresh}
        className="mx-auto w-full max-w-4xl p-4"
      />
    );
  } else if (listed === null) {
    body = (
      <div
        className="mx-auto w-full max-w-4xl p-4"
        role="status"
        aria-label={m(AVALON_FILES.title)}
      >
        <AvalonWorkRowSkeletons />
      </div>
    );
  } else if (searching) {
    body =
      found.hits === null ? (
        <div className="mx-auto flex w-full max-w-4xl justify-center p-6" role="status">
          <Spinner />
        </div>
      ) : found.hits.items.length === 0 ? (
        <p className="mx-auto w-full max-w-4xl px-6 py-6 text-sm text-muted-foreground">
          {found.hits.problem ?? m(AVALON_FILES.searchNothing)}
        </p>
      ) : (
        <FileList>
          {found.hits.items.map(({ item, path }) => fileRow(item, avalonFilesWhere(path, m)))}
        </FileList>
      );
  } else if (items.length === 0 && sellsStarter === null && (busy !== null || arriving !== null)) {
    body = (
      <div className="mx-auto flex w-full max-w-4xl justify-center p-6" role="status">
        <Spinner />
        <span className="sr-only">{m(AVALON_FILES.uploading)}</span>
      </div>
    );
  } else if (items.length === 0 && sellsStarter === null) {
    body = trash ? (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Trash2Icon />
          </EmptyMedia>
          <EmptyTitle>{m(AVALON_FILES.emptyTrashView)}</EmptyTitle>
          <EmptyDescription>{m(AVALON_FILES.emptyTrashViewDetail)}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    ) : (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderIcon />
          </EmptyMedia>
          <EmptyTitle>{m(AVALON_FILES.emptyFolder)}</EmptyTitle>
          <EmptyDescription>
            {canAdd ? m(AVALON_FILES.emptyFolderDetail) : m(AVALON_FILES.emptyFolderReadOnly)}
          </EmptyDescription>
        </EmptyHeader>
        {canAdd ? (
          <EmptyContent>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setMaking(true)}>
                <FolderPlusIcon />
                {m(AVALON_FILES.newFolder)}
              </Button>
              <Button size="sm" variant="default" onClick={() => fileInput.current?.click()}>
                <UploadIcon />
                {m(AVALON_FILES.upload)}
              </Button>
            </div>
          </EmptyContent>
        ) : null}
      </Empty>
    );
  } else {
    body = (
      <>
        {trash ? (
          <p className="mx-auto w-full max-w-4xl px-6 pt-3 text-xs text-muted-foreground">
            {m(AVALON_FILES.trashKept)}
          </p>
        ) : null}
        {sellsStarter === null || grid ? null : (
          <div className="mx-auto w-full max-w-4xl px-4 pt-3">
            <AvalonWhatWeSellEmpty agent={sellsStarter.agent} start={sellsStarter.start} />
          </div>
        )}
        {shownRecents.length === 0 ? null : (
          <FileList
            columns={false}
            grid={grid}
            tight
            heading={m(AVALON_FILES.recent)}
            action={
              recents.length > AVALON_FILES_RECENT_LIMIT ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  aria-expanded={moreRecent}
                  onClick={() => setMoreRecent(!moreRecent)}
                >
                  {m(moreRecent ? AVALON_FILES.showLess : AVALON_FILES.showMore)}
                </Button>
              ) : null
            }
          >
            {shownRecents.map((item) => fileRow(item, null, true))}
          </FileList>
        )}
        <FileList
          columns={!trash && !grid}
          grid={grid}
          {...(shownRecents.length === 0 ? {} : { heading: m(AVALON_FILES.browse) })}
        >
          {grid && sellsStarter ? (
            <li className="flex min-w-0">
              <AvalonWhatWeSellEmpty {...sellsStarter} grid />
            </li>
          ) : null}
          {items.map((item) => fileRow(item))}
        </FileList>
      </>
    );
  }

  return (
    <div
      ref={keepFilesFocus}
      className={cn("@container flex min-h-0 min-w-0 flex-1 flex-col", props.hidden && "hidden")}
    >
      {header}
      <div
        ref={scroller}
        onScroll={(event) => {
          if (!props.hidden) scrolled.set(place, event.currentTarget.scrollTop);
        }}
        className={cn(
          "relative flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both @container",
          !trash && "scroll-pt-20 @xl:scroll-pt-14",
          over && "ring-2 ring-primary ring-inset",
        )}
        onDragOver={dropOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(event) => {
          if (!over) return;
          event.preventDefault();
          setOver(false);
          upload([...event.dataTransfer.files]);
        }}
      >
        {trash || gone ? null : (
          <div className="sticky top-0 z-10 mx-auto flex w-full max-w-4xl shrink-0 flex-wrap items-center gap-x-2 gap-y-1 bg-background px-4 pt-2 pb-1 @xl:pt-3">
            <div className="min-w-0 flex-[1_1_15rem]">
              <InputGroup>
                <InputGroupAddon>
                  <SearchIcon aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  size="sm"
                  type="text"
                  role="searchbox"
                  enterKeyHint="search"
                  placeholder={m(AVALON_FILES.search)}
                  aria-label={m(AVALON_FILES.search)}
                  spellCheck={false}
                  autoComplete="off"
                  value={found.query}
                  onChange={(event) => found.setQuery(event.target.value)}
                />
              </InputGroup>
            </div>
            {!searching && listed !== null ? <AvalonFilesDisplayControls {...display} /> : null}
          </div>
        )}
        {problem === null ? null : (
          <div className="mx-auto w-full max-w-4xl px-4 pt-3">
            <Alert variant="error">
              <AlertDescription role="alert">{problem}</AlertDescription>
            </Alert>
          </div>
        )}
        {lost === null || folder === null ? null : (
          <div className="mx-auto w-full max-w-4xl px-4 pt-3">
            <Alert variant="error">
              <AlertTitle role="alert">{avalonFilesNotUploaded(lost.files, m)}</AlertTitle>
              {lost.reason === null ? null : <AlertDescription>{lost.reason}</AlertDescription>}
              <AlertAction>
                <Button size="sm" variant="ghost" onClick={() => setLost(folder.id, null)}>
                  {m(AVALON_FILES.dismiss)}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => upload(lost.files)}
                >
                  {m(AVALON_FILES.retry)}
                </Button>
              </AlertAction>
            </Alert>
          </div>
        )}
        {busy === null ? null : <UploadBanner {...busy} />}
        <div
          role="region"
          aria-label={
            trash ? m(AVALON_FILES.trash) : (crumbs.at(-1)?.name ?? m(AVALON_FILES.title))
          }
          tabIndex={-1}
          data-avalon-files=""
          className="flex flex-1 flex-col outline-none"
        >
          {body}
        </div>
        {over ? (
          <p className="pointer-events-none sticky bottom-4 mx-auto mt-auto rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground shadow-sm">
            {m(AVALON_FILES.dropHere)}
          </p>
        ) : null}
      </div>
      {making && folder !== null ? (
        <NameDialog
          title={m(AVALON_FILES.newFolder)}
          label={m(AVALON_FILES.newFolderName)}
          submit={m(AVALON_FILES.make)}
          initial=""
          taken={(name) => avalonFilesNameTaken(items, name, null, m)}
          onSubmit={async (name) => settle(await changes.makeFolder(folder.id, name))}
          onClose={() => setMaking(false)}
        />
      ) : null}
      {renaming === null ? null : (
        <NameDialog
          title={m(AVALON_FILES.renameTitle)}
          label={m(AVALON_FILES.name)}
          submit={m(AVALON_FILES.renameSave)}
          initial={renaming.name}
          stemOnly={renaming.kind === "file"}
          taken={(name) =>
            renaming.parentId === folder?.id
              ? avalonFilesNameTaken(items, name, renaming.id, m)
              : null
          }
          onSubmit={async (name) => {
            if (name === renaming.name) return null;
            return settle(await changes.rename(renaming.id, name));
          }}
          onClose={() => setRenaming(null)}
        />
      )}
      {picking === null ? null : (
        <FolderPicker
          {...props}
          picking={picking}
          start={folder?.id ?? null}
          onPick={(to) =>
            moveOrCopy(
              picking.kind,
              picking.items.map((item) => item.id),
              to,
            )
          }
          onClose={() => setPicking(null)}
        />
      )}
      <AvalonFileSendDialog
        environmentId={environmentId}
        orgId={orgId}
        item={sending}
        onClose={() => setSending(null)}
      />
      <AgainDialog again={again} />
      <AvalonWiderDialog
        wider={wider}
        onChoose={(whenWider) => {
          const asked = wider;
          setWider(null);
          setPicking(null);
          if (asked === null) return;
          if (asked.kind === "undo") {
            if (whenWider === "widen") void undo(asked.batchId, asked.planId, asked.title);
            return;
          }
          if (asked.kind === "ownersOnly") {
            if (whenWider === "widen") void ownersOnly(asked.item, false, asked.planId);
            return;
          }
          void moveOrCopy(
            asked.kind,
            asked.ids,
            asked.to,
            whenWider,
            whenWider === "widen" ? asked.planId : undefined,
          ).then(shown);
        }}
        onClose={() => {
          const asked = wider;
          setWider(null);
          // Cancel on Undo's question leaves the change as it is, Undo still offered.
          if (asked?.kind === "undo") offerUndo(asked.title, asked.batchId);
        }}
      />
      <AvalonConfirm
        ask={
          emptying
            ? {
                title: emptying.title,
                detail: emptying.detail,
                action: m(AVALON_FILES.emptyTrashConfirm),
                destructive: true,
              }
            : null
        }
        onConfirm={() => {
          if (emptying !== null)
            void changes
              .emptyTrash(emptying.count, emptying.revision)
              .then((outcome) => shown(settle(outcome)));
        }}
        onClose={() => setEmptying(null)}
      />
    </div>
  );
}

/** How far an upload is, over the list, which stays in use under it. */
function UploadBanner(props: {
  readonly files: ReadonlyArray<File>;
  readonly filed: number;
  readonly ids: ReadonlySet<string>;
}) {
  const m = useMessages();
  const sent = useAttachmentUploadStore(({ uploadsByImageId }) =>
    [...props.ids].reduce((sum, id) => {
      const upload = uploadsByImageId[id];
      if (upload?.status === "uploading") return sum + upload.progress;
      return upload?.status === "ready" ? sum + 1 : sum;
    }, props.filed),
  );
  const progress = avalonFilesProgress(props.files, sent, m);
  return (
    <div className="sticky top-0 z-10 mx-auto w-full max-w-4xl px-4 pt-3">
      <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-popover px-3 py-2 text-xs shadow-xs">
        <div className="flex min-w-0 items-center gap-2">
          <UploadIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <p role="status" className="min-w-0 flex-1 truncate font-medium text-foreground">
            {progress.text}
          </p>
          {progress.count === null ? null : (
            <span className="shrink-0 text-muted-foreground tabular-nums">{progress.count}</span>
          )}
        </div>
        <div
          role="progressbar"
          aria-label={progress.text}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress.value * 100)}
          className="h-1 overflow-hidden rounded-full bg-foreground/10 forced-colors:border"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none forced-colors:bg-[Highlight]"
            style={{ width: `${progress.value * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/** A file's or a doc's id in the address, as `selected` names the one open beside the list. */
const fileKey = (item: AvalonFileItem) => item.doc?.key ?? item.id;

const FILE_ACTION_ICONS = {
  open: ACTION_ICONS.on,
  rename: ACTION_ICONS.rename,
  move: ACTION_ICONS.move,
  copy: ACTION_ICONS.copy,
  trash: ACTION_ICONS.remove,
  restore: ACTION_ICONS.back,
} satisfies Record<AvalonFileAction, typeof FileIcon>;

const WAY_ICON: Record<AvalonWhatWeSellWay, typeof ArrowRightIcon> = {
  website: ArrowRightIcon,
  brochure: FileTextIcon,
  talk: MessageSquareIcon,
};

/** No What we sell yet: three ways in, each starting it and opening the sales agent's chat. */
function AvalonWhatWeSellEmpty(props: {
  readonly agent: string;
  readonly grid?: boolean;
  readonly start: (draft: string) => Promise<boolean>;
}) {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ways = avalonWhatWeSellWays(props.agent);
  const start = async (draft: string) => {
    setBusy(true);
    setFailed(false);
    const started = await props.start(draft);
    setBusy(false);
    setFailed(!started);
  };
  const failure = failed ? (
    <p role="alert" className="text-xs text-destructive-foreground">
      {AVALON_WHAT_WE_SELL.startFailed}
    </p>
  ) : null;
  if (props.grid)
    return (
      <div className="flex min-w-0 flex-1 flex-col">
        <Menu>
          <MenuTrigger
            disabled={busy}
            render={
              <button type="button" className={cn(ROW, "flex-col gap-1.5 pt-5 pb-3 text-center")} />
            }
          >
            <FilePlusIcon aria-hidden className="size-11 text-muted-foreground" strokeWidth={1.5} />
            <span className="text-sm">{m(AVALON_FILES.whatWeSell)}</span>
            <span className="text-xs text-muted-foreground">
              {m(busy ? AVALON_FILES.opening : AVALON_FILES.whatWeSellUnwritten)}
            </span>
          </MenuTrigger>
          <MenuPopup align="start" aria-label={AVALON_WHAT_WE_SELL.empty.title}>
            {ways.map((way) => {
              const Icon = WAY_ICON[way.way];
              return (
                <MenuItem key={way.way} onClick={() => void start(way.draft)}>
                  <Icon aria-hidden />
                  {way.label}
                </MenuItem>
              );
            })}
          </MenuPopup>
        </Menu>
        {failure}
      </div>
    );
  return (
    <section
      aria-label={AVALON_WHAT_WE_SELL.empty.title}
      className="flex flex-col gap-2 rounded-lg bg-muted/60 px-4 py-3"
    >
      <h2 className="text-sm font-medium text-foreground">{AVALON_WHAT_WE_SELL.empty.title}</h2>
      <p className="text-xs text-muted-foreground">{AVALON_WHAT_WE_SELL.empty.detail}</p>
      <ul className="flex flex-col">
        {ways.map((way) => {
          const Icon = WAY_ICON[way.way];
          return (
            <li key={way.way}>
              <button
                type="button"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void start(way.draft)}
                className={ROW}
              >
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="text-sm text-foreground">{way.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {failure}
    </section>
  );
}

function FileList(props: {
  readonly children: ReactNode;
  readonly columns?: boolean;
  readonly grid?: boolean;
  /** A quiet label over the list, with an optional control at its end. */
  readonly heading?: string;
  readonly action?: ReactNode;
  /** Another list follows close below. */
  readonly tight?: boolean;
}) {
  const m = useMessages();
  return (
    <section
      aria-label={props.heading}
      className={cn(
        "mx-auto w-full max-w-4xl shrink-0 px-4",
        props.tight ? "pt-3 pb-1" : "pt-2 pb-6",
      )}
    >
      {props.heading === undefined && props.action == null ? null : (
        <div className="flex min-h-7 flex-wrap items-center gap-2 px-2 pb-1">
          {props.heading === undefined ? null : (
            <h2 className="me-auto text-xs font-medium text-muted-foreground">{props.heading}</h2>
          )}
          {props.action}
        </div>
      )}
      {props.columns === false ? null : (
        <div
          aria-hidden
          className="hidden gap-3 border-b border-border/60 px-2 pb-1.5 text-xs font-medium text-muted-foreground @xl:flex"
        >
          <span className="ms-11 min-w-0 flex-1">{m(AVALON_FILES.name)}</span>
          <span className="w-20 shrink-0">{m(AVALON_FILES.kind)}</span>
          <span className="w-16 shrink-0 text-end">{m(AVALON_FILES.size)}</span>
          <span className="w-44 shrink-0">{m(AVALON_FILES.changed)}</span>
          <span className="w-4 shrink-0" />
        </div>
      )}
      <ul
        className={
          props.grid
            ? "grid grid-cols-2 gap-2 @min-[23rem]:grid-cols-3 @xl:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]"
            : "flex flex-col"
        }
      >
        {props.children}
      </ul>
    </section>
  );
}

function FileRow(
  props: AvalonWorkTarget & {
    readonly item: AvalonFileItem;
    readonly grid: boolean;
    readonly showDate: boolean;
    /** In search results: the folder it is in. */
    readonly where: string | null;
    readonly names: Parameters<typeof avalonFileRow>[1];
    readonly now: Date;
    readonly canChange: boolean;
    /** The owner level: the item's "Owners only" switch. */
    readonly canLabel: boolean;
    readonly onOwnersOnly: (on: boolean) => void;
    /** Send to chat, for a file this person may post; null where it isn't offered. */
    readonly onSend: (() => void) | null;
    /** Its rows go to a Space; only a spreadsheet has any. */
    readonly onImport: (() => void) | undefined;
    readonly selected?: boolean;
    readonly onAct: (action: AvalonFileAction, row?: HTMLButtonElement) => void;
  },
) {
  const m = useMessages();
  const { item, grid } = props;
  const row = avalonFileRow(item, props.names, props.now, m);
  const inTrash = item.trashed !== undefined;
  const path = inTrash ? null : avalonFileTilePath(props.orgId, item);
  const mark = (
    <AvalonFileMark
      size={grid ? "tile" : "row"}
      icon={row.icon}
      tile={
        path === null
          ? null
          : {
              environmentId: props.environmentId,
              path,
              name: item.name,
              mimeType: item.mimeType,
            }
      }
    />
  );
  // Clicking the row opens it, so its menu holds only the changes.
  const actions = props.canChange
    ? avalonFileActions(item).filter((one) => one.action !== "open")
    : [];
  const label = (action: AvalonFileAction) => avalonFileActionLabel(action, item, "open", m);
  const offReason = actions.find((one) => one.off !== null)?.off ?? undefined;
  const trash = actions.find((one) => one.action === "trash");
  const actionRow = (one: (typeof actions)[number]) => {
    const ActionIcon = FILE_ACTION_ICONS[one.action];
    return (
      <MenuItem
        key={one.action}
        disabled={one.off !== null}
        title={one.off ?? undefined}
        variant={one.action === "trash" ? "destructive" : "default"}
        onClick={() => props.onAct(one.action)}
      >
        <ActionIcon />
        {label(one.action)}
      </MenuItem>
    );
  };
  const sight = props.canLabel ? avalonFileOwnersOnlySwitch(item, m) : null;
  const meta = [row.kind, row.size].filter((one) => one !== "").join(" · ");
  return (
    <li
      className={
        grid
          ? "relative flex min-w-0"
          : "flex min-w-0 items-center gap-1 border-b border-border/60 py-0.5"
      }
    >
      {inTrash ? (
        <div className={cn(ROW, "hover:bg-transparent")}>
          <RowName mark={mark} row={row} where={props.where} meta={row.trashed ?? meta} />
        </div>
      ) : (
        <button
          type="button"
          className={cn(
            ROW,
            "aria-[current=true]:bg-accent",
            grid &&
              "flex-col gap-1.5 pt-5 pb-3 text-center aria-[current=true]:ring-1 aria-[current=true]:ring-primary/50",
          )}
          aria-label={row.accessibilityLabel}
          aria-description={
            [
              row.ownersOnly && m(AVALON_FILES.ownersOnly),
              row.untrusted && m(AVALON_FILES.fromOutside),
            ]
              .filter(Boolean)
              .join(", ") || undefined
          }
          aria-current={props.selected === true ? true : undefined}
          onClick={(event) => props.onAct("open", event.currentTarget)}
        >
          <RowName
            grid={grid}
            showDate={props.showDate}
            mark={mark}
            row={row}
            where={props.where}
            meta={[meta, row.changed].filter((one) => one !== "").join(" · ")}
          />
          {grid ? null : (
            <>
              <span className="hidden w-20 shrink-0 truncate text-xs text-muted-foreground @xl:block">
                {row.kind}
              </span>
              <span className="hidden w-16 shrink-0 text-end text-xs text-muted-foreground tabular-nums @xl:block">
                {row.size}
              </span>
              <span className="hidden w-44 shrink-0 truncate text-xs text-muted-foreground @xl:block">
                {row.changed}
              </span>
            </>
          )}
        </button>
      )}
      {inTrash && actions.some((one) => one.action === "restore") ? (
        <Button
          size="xs"
          variant="outline"
          disabled={actions.find((one) => one.action === "restore")?.off != null}
          title={actions.find((one) => one.action === "restore")?.off ?? undefined}
          onClick={() => props.onAct("restore")}
        >
          {m(AVALON_FILES.restore)}
        </Button>
      ) : inTrash ? null : actions.length === 0 &&
        sight === null &&
        props.onSend === null &&
        props.onImport === undefined ? (
        grid ? null : (
          <span aria-hidden className="w-7 shrink-0 sm:w-6" />
        )
      ) : (
        <div className={grid ? "absolute end-1 top-1" : "shrink-0"}>
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={avalonFileMoreLabel(item.name, m)}
                />
              }
            >
              <MoreHorizontalIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {props.onSend === null ? null : (
                <MenuItem onClick={props.onSend}>
                  <ACTION_ICONS.sendToChat />
                  {m(AVALON_FILE_SEND.action)}
                </MenuItem>
              )}
              {props.onImport === undefined ? null : (
                <MenuItem onClick={props.onImport}>
                  <ACTION_ICONS.import />
                  {m(AVALON_IMPORT_FILE.action)}
                </MenuItem>
              )}
              {actions.filter((one) => one.action !== "trash").map(actionRow)}
              {sight === null ? null : (
                <>
                  <MenuSeparator />
                  <MenuCheckboxItem
                    variant="switch"
                    closeOnClick
                    checked={sight.checked}
                    disabled={sight.off !== null}
                    onCheckedChange={(on) => props.onOwnersOnly(on)}
                  >
                    <span className="flex items-center gap-2">
                      <ACTION_ICONS.lock
                        aria-hidden
                        className="-mx-0.5 size-4 text-muted-foreground"
                      />
                      {m(AVALON_FILES.ownersOnly)}
                    </span>
                  </MenuCheckboxItem>
                </>
              )}
              {trash === undefined ? null : (
                <>
                  <MenuSeparator />
                  {actionRow(trash)}
                </>
              )}
              {(offReason ?? sight?.off ?? null) === null ? null : (
                <p className="max-w-56 px-2 py-1.5 text-xs text-muted-foreground">
                  {offReason ?? sight?.off}
                </p>
              )}
            </MenuPopup>
          </Menu>
        </div>
      )}
    </li>
  );
}

function RowName(props: {
  readonly grid?: boolean;
  readonly showDate?: boolean;
  readonly mark: ReactNode;
  readonly row: ReturnType<typeof avalonFileRow>;
  readonly where: string | null;
  readonly meta: string;
}) {
  const m = useMessages();
  const { row, grid } = props;
  return (
    <>
      {props.mark}
      <span className={cn("flex min-w-0 flex-1 flex-col gap-0.5", grid && "w-full")}>
        <span
          className={cn("flex min-w-0 items-center gap-1.5", grid && "flex-wrap justify-center")}
        >
          <span
            className={cn(
              "text-sm text-foreground",
              grid ? "line-clamp-3 w-full leading-5 wrap-anywhere" : "truncate",
            )}
          >
            {row.name}
          </span>
          {grid && props.showDate && (
            <span className="w-full text-xs text-muted-foreground">{row.when}</span>
          )}
          {row.ownersOnly ? <OwnersOnlyBadge /> : null}
          {row.untrusted ? (
            <Badge size="sm" variant="warning">
              {m(AVALON_FILES.fromOutside)}
            </Badge>
          ) : null}
        </span>
        {props.where === null ? null : (
          <span className="truncate text-xs text-muted-foreground">{props.where}</span>
        )}
        {/* Narrow, it wraps rather than cut the time short. */}
        {grid ? null : (
          <span className="text-xs text-pretty text-muted-foreground @xl:hidden">{props.meta}</span>
        )}
        {row.trashed === null ? null : (
          <span className="hidden truncate text-xs text-muted-foreground @xl:block">
            {row.trashed}
          </span>
        )}
      </span>
    </>
  );
}

function OwnersOnlyBadge() {
  const m = useMessages();
  return (
    <Badge size="sm" variant="outline">
      <LockIcon />
      {m(AVALON_FILES.ownersOnly)}
    </Badge>
  );
}

/** New folder and Rename: one name, the host's refusal shown under it. */
function NameDialog(props: {
  readonly title: string;
  readonly label: string;
  readonly submit: string;
  readonly initial: string;
  /** Selects the name without its extension, as a file manager does. */
  readonly stemOnly?: boolean;
  /** A clash with a name already in the folder, said before the host is asked. */
  readonly taken: (name: string) => string | null;
  readonly onSubmit: (name: string) => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const [initial] = useState(props.initial);
  const [name, setName] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const trimmed = name.trim();
  return (
    <AvalonSettingsFormDialog
      title={props.title}
      submitLabel={props.submit}
      busy={busy}
      notReady={trimmed === "" ? "" : null}
      problem={problem}
      typed={trimmed !== initial.trim()}
      onSubmit={() => {
        const clash = props.taken(trimmed);
        if (clash !== null) return setProblem(clash);
        setBusy(true);
        void props.onSubmit(trimmed).then((refusal) => {
          setBusy(false);
          if (refusal === null) props.onClose();
          else setProblem(refusal);
        });
      }}
      onClose={props.onClose}
    >
      <Input
        aria-label={props.label}
        placeholder={props.label}
        value={name}
        autoFocus
        maxLength={255}
        ref={(node) => {
          if (node === null || node.dataset.selected === "1") return;
          node.dataset.selected = "1";
          node.setSelectionRange(
            0,
            avalonFilesStemEnd(props.initial, props.stemOnly === true ? "file" : "folder"),
          );
        }}
        onChange={(event) => {
          setName(event.target.value);
          setProblem(null);
        }}
      />
    </AvalonSettingsFormDialog>
  );
}

/** "Move to…" and "Make a copy": walk the folders, then put it here. */
function FolderPicker(
  props: AvalonWorkTarget & {
    readonly picking: Picking;
    readonly start: AvalonFileId | null;
    readonly onPick: (to: AvalonFileStep) => Promise<string | null>;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const [at, setAt] = useState<AvalonFileId | null>(props.start);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const result = useAtomValue(
    avalonFiles.list({
      environmentId: props.environmentId,
      input: at === null ? { orgId: props.orgId } : { orgId: props.orgId, folderId: at },
    }),
  );
  const listed = Option.getOrNull(AsyncResult.value(result));
  const here = listed?.folder ?? null;
  const folders =
    listed === null ? [] : avalonFilesSorted(listed.items).filter((item) => item.kind === "folder");
  const copy = props.picking.kind === "copy";
  const notHere =
    here === null || listed === null
      ? null
      : avalonFilesPickerProblem(props.picking.items, { id: here.id, path: listed.path }, copy, m);
  const hereName = here === null ? "" : here.parentId === null ? m(AVALON_FILES.top) : here.name;
  const up = listed?.path.at(-1) ?? null;
  const name = props.picking.items[0]?.name ?? "";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {m(copy ? AVALON_FILES.pickerCopyTitle : AVALON_FILES.pickerTitle)}
          </DialogTitle>
          <DialogDescription>
            <span className="block truncate">{name}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {up === null ? null : (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={m(AVALON_FILES.pickerUp)}
                  onClick={() => {
                    setProblem(null);
                    setAt(listed?.path.length === 1 ? null : up.id);
                  }}
                >
                  <ChevronLeftIcon />
                </Button>
              )}
              <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate text-sm font-medium">{hereName}</span>
            </div>
            <ul className="flex max-h-72 min-h-24 flex-col overflow-y-auto rounded-md border border-border/70 p-1">
              {listed === null ? (
                <li className="flex justify-center p-4" role="status">
                  <Spinner />
                </li>
              ) : folders.length === 0 ? (
                <li className="px-2 py-3 text-xs text-muted-foreground">
                  {m(AVALON_FILES.pickerEmpty)}
                </li>
              ) : (
                folders.map((one) => (
                  <li key={one.id}>
                    <button
                      type="button"
                      className={cn(ROW, "w-full py-1.5")}
                      onClick={() => {
                        setProblem(null);
                        setAt(one.id);
                      }}
                    >
                      <FolderIcon aria-hidden className="size-4 shrink-0" />
                      <span className="truncate text-sm">{one.name}</span>
                      {one.narrower === true ? <OwnersOnlyBadge /> : null}
                    </button>
                  </li>
                ))
              )}
            </ul>
            {problem === null ? (
              notHere === null ? null : (
                <p className="text-xs text-muted-foreground">{notHere}</p>
              )
            ) : (
              <Alert variant="error">
                <AlertDescription role="alert">{problem}</AlertDescription>
              </Alert>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={props.onClose}>
            {m(AVALON_FILES.cancel)}
          </Button>
          <Button
            disabled={busy || here === null || notHere !== null}
            onClick={() => {
              if (here === null) return;
              setBusy(true);
              void props.onPick({ id: here.id, name: here.name }).then((refusal) => {
                setBusy(false);
                if (refusal === null) props.onClose();
                else setProblem(refusal);
              });
            }}
          >
            {m(copy ? AVALON_FILES.copyHere : AVALON_FILES.moveHere)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Uploading over a file of their own: the next version of it, or a second file beside it. */
function AgainDialog(props: { readonly again: Again | null }) {
  const m = useMessages();
  const { again } = props;
  return (
    <AlertDialog
      open={again !== null}
      onOpenChange={(next) => {
        if (!next) again?.answer(null);
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{avalonFilesAgainTitle(again?.names ?? [], m)}</AlertDialogTitle>
          <AlertDialogDescription>{m(AVALON_FILES.againDetail)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {m(AVALON_FILES.cancel)}
          </AlertDialogClose>
          <Button variant="outline" onClick={() => again?.answer("beside")}>
            {m(AVALON_FILES.keepBoth)}
          </Button>
          <Button onClick={() => again?.answer("version")}>{m(AVALON_FILES.newVersion)}</Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
