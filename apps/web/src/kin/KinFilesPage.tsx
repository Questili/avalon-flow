import { KIN_IMPORT_FILE } from "@t3tools/client-runtime/kin/engine/importFile";
import { useAtomValue } from "@effect/atom-react";
import {
  KIN_FILES,
  KIN_FILES_RECENT_LIMIT,
  kinFileActionLabel,
  kinFileActions,
  kinFileMoreLabel,
  kinFileOwnersOnlySwitch,
  kinFileRow,
  kinFilesBrowse,
  kinFilesCrumbs,
  kinFilesEmptyTrashDetail,
  kinFilesEmptyTrashTitle,
  kinFilesNameTaken,
  kinFilesNotUploaded,
  kinFilesPickerProblem,
  kinFilesSorted,
  kinFilesStemEnd,
  kinFilesUploadRefused,
  kinFilesUploading,
  kinFilesWhere,
  kinFilesWiderText,
  kinFilesAgainTitle,
  kinFilesWiderTitle,
  kinFilesWidenLabel,
  type KinFileAction,
  type KinFileIcon,
  type KinFilesOutcome,
} from "@t3tools/client-runtime/kin/kinFiles";
import {
  KIN_WHAT_WE_SELL,
  kinWhatWeSellWays,
  type KinWhatWeSellWay,
} from "@t3tools/client-runtime/kin/kinDocs";
import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_UNDO_MS } from "@t3tools/client-runtime/kin/kinWorkChanges";
import { KIN_FILE_SEND, kinFileSendable } from "@t3tools/client-runtime/kin/kinFileSend";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type KinFileId,
  type KinFileItem,
  type KinFilePlanId,
  type KinFileStep,
  type KinFilesWhenWider,
  type KinRecordKey,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronLeftIcon,
  MessageSquareIcon,
  FileIcon,
  FileImageIcon,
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
import { releaseAttachmentUpload } from "../lib/attachmentUploadQueue";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import { KinFilesDisplayControls } from "./KinFilesDisplayControls";
import { KinConfirm } from "./KinConfirm";
import { kinClient } from "./kinClient";
import { kinTakeLostFocus } from "./kinFocus";
import { kinImportFromFiles } from "./engine/importFile";
import { KinFileSendDialog } from "./KinFileSendDialog";
import { KinLoadFailed, KinWorkNotice, KinWorkRowSkeletons } from "./KinWorkParts";
import { KinSettingsFormDialog } from "./settings/KinSettingsControls";
import { useNowMinuteMs } from "./useKinClock";
import {
  kinFiles,
  uploadKinFile,
  useKinFilesChanges,
  useKinFilesDisplay,
  useKinFilesSearch,
  useKinRecentFiles,
} from "./useKinFiles";
import { useKinWhatWeSellStart } from "./useKinDocs";
import { useKinWorkDirectory, type KinWorkTarget } from "./useKinWork";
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

const ICON: Record<KinFileIcon, typeof FileIcon> = {
  folder: FolderIcon,
  doc: FileTextIcon,
  pdf: FileTextIcon,
  image: FileImageIcon,
  file: FileIcon,
};

const ROW =
  "flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

type Wider = {
  readonly gains: ReadonlyArray<{ readonly name: string }>;
  readonly planId: KinFilePlanId;
} & (
  | {
      readonly kind: "move" | "copy";
      readonly canKeepNarrow: boolean;
      readonly ids: ReadonlyArray<KinFileId>;
      readonly to: KinFileStep;
    }
  // Undo puts back what was: it widens or it doesn't happen, nothing to keep narrow.
  // Its Undo toast's text, so Cancel puts the toast back.
  | { readonly kind: "undo"; readonly batchId: string; readonly title: string }
  // Lifting an item's own "owners only": it widens or it doesn't happen.
  | { readonly kind: "ownersOnly"; readonly item: KinFileItem }
);

/** Files of theirs an upload found there under the same names, until they say what to do. */
type Again = {
  readonly names: ReadonlyArray<string>;
  readonly answer: (same: "version" | "beside" | null) => void;
};

type Picking = { readonly kind: "move" | "copy"; readonly items: ReadonlyArray<KinFileItem> };

/**
 * Files on the web: the company's folders in list or grid view, with a path back up, the
 * everyday changes on each item, Trash, and Undo for the last change. A doc or a file opens in
 * place, beside the list or over it; the list keeps its folder and scroll meanwhile.
 */
export function KinFilesPage(
  props: KinWorkTarget & {
    readonly folderId: KinFileId | null;
    readonly trash: boolean;
    readonly onOpenFolder: (id: KinFileId | null) => void;
    readonly onOpenTrash: () => void;
    readonly onOpenDoc: (key: KinRecordKey) => void;
    readonly onOpenFile: (id: KinFileId) => void;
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
  const listAtom = kinFiles.list({ environmentId, input });
  const result = useAtomValue(listAtom);
  const listed = Option.getOrNull(AsyncResult.value(result));
  // A folder that's gone reads exactly as one that isn't shared, as a file does.
  const gone =
    AsyncResult.isFailure(result) &&
    listed === null &&
    !trash &&
    ["gone", "refused"].includes(kinFailure(result.cause, "").kind);
  const { names } = useKinWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  const display = useKinFilesDisplay();
  const changes = useKinFilesChanges(props, m);
  const { canChange, canEmpty, canLabel } = changes;
  const found = useKinFilesSearch(props, m);
  const starter = useKinWhatWeSellStart(props);
  const openedRow = useRef<HTMLButtonElement | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const place = trash ? "trash" : (props.folderId ?? "top");

  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [renaming, setRenaming] = useState<KinFileItem | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [wider, setWider] = useState<Wider | null>(null);
  const [again, setAgain] = useState<Again | null>(null);
  const [sending, setSending] = useState<KinFileItem | null>(null);
  const canPost = useAtomValue(kinClient.send.permissionAtom(environmentId));
  const [emptying, setEmptying] = useState<{
    readonly names: ReadonlyArray<string>;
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
  const crumbs = listed === null || trash ? [] : kinFilesCrumbs(listed, m);
  const items =
    listed === null ? [] : kinFilesBrowse(listed.items, trash ? "nameAsc" : display.sort);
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
  const recents = useKinRecentFiles(
    props,
    atTop && !searching && AsyncResult.isSuccess(result) ? folder : null,
  );
  const [moreRecent, setMoreRecent] = useState(false);
  const shownRecents = moreRecent ? recents : recents.slice(0, KIN_FILES_RECENT_LIMIT);
  const canAdd = canChange && !trash && folder !== null;
  // The empty state offers New folder and Upload itself, so the header doesn't repeat them.
  const emptyFolder =
    !searching && items.length === 0 && sellsStarter === null && busy === null && arriving === null;

  const refresh = () => appAtomRegistry.refresh(listAtom);
  const leave = () => {
    found.clear();
    setProblem(null);
  };
  const openFolder = (id: KinFileId | null) => {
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
            timeout: KIN_UNDO_MS,
            actionProps: {
              children: m(KIN_FILES.undo),
              onClick: () => {
                toastManager.close(id);
                void undo(batchId, undefined, title);
              },
            },
          }),
    });
  };
  /** One change: its toast with Undo, or the refusal in the host's words (returned, not shown). */
  const settle = (outcome: KinFilesOutcome): string | null => {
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
  const undo = async (batchId: string, plan?: KinFilePlanId, title = "") => {
    const outcome = await changes.undo(batchId, plan);
    if (outcome._tag === "done") setArriving(null);
    if (outcome._tag === "wider") {
      setWider({ kind: "undo", batchId, title, gains: outcome.gains, planId: outcome.planId });
      return;
    }
    shown(settle(outcome));
  };

  /** Null once done, or once the "who would see it" question is up; else the refusal. */
  const moveOrCopy = async (
    kind: "move" | "copy",
    ids: ReadonlyArray<KinFileId>,
    to: KinFileStep,
    whenWider?: KinFilesWhenWider,
    plan?: KinFilePlanId,
  ) => {
    const outcome = await changes.moveOrCopy(kind, ids, to, whenWider, plan);
    if (outcome._tag === "wider") {
      setWider({
        kind,
        ids,
        to,
        canKeepNarrow: outcome.canKeepNarrow,
        gains: outcome.gains,
        planId: outcome.planId,
      });
      return null;
    }
    return settle(outcome);
  };

  const ownersOnly = async (item: KinFileItem, on: boolean, plan?: KinFilePlanId) => {
    setProblem(null);
    const outcome = await changes.ownersOnly(item, on, plan);
    if (outcome._tag === "wider") {
      setWider({ kind: "ownersOnly", item, gains: outcome.gains, planId: outcome.planId });
      return;
    }
    shown(settle(outcome));
  };

  const act = async (action: KinFileAction, item: KinFileItem) => {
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

  const open = (item: KinFileItem) => {
    if (item.kind === "folder") return openFolder(item.id);
    if (item.doc !== undefined) return props.onOpenDoc(item.doc.key as KinRecordKey);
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
      kinTakeLostFocus(row.isConnected ? row : at.querySelector<HTMLElement>('[role="searchbox"]'));
    }
  }, [props.hidden, place, listed, props.selected]);

  const upload = async (files: ReadonlyArray<File>) => {
    if (folder === null || files.length === 0) return;
    const at = folder.id;
    setProblem(null);
    const local = kinFilesUploadRefused(files, m);
    if (local !== null) return setProblem(local);
    setLost(at, null);
    const held = new Set<string>();
    setBusy(kinFilesUploading(files, m));
    for (let start = 0; start < files.length; start += PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      const chunk = files.slice(start, start + PROVIDER_SEND_TURN_MAX_ATTACHMENTS);
      // The queue's own failure reads like a status code; the notice names the files instead.
      const attachments = await Promise.all(
        chunk.map((file) => uploadKinFile(environmentId, file, held, m(KIN_FILES.uploadFailed))),
      ).catch(() => null);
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
    setBusy(null);
  };

  const dropOver = (event: DragEvent) => {
    if (!canAdd || searching || !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!over) setOver(true);
  };

  // The page's own header already says Files: the path shows once inside a folder or Trash.
  const header = (
    <div className="mx-auto flex min-h-11 w-full max-w-4xl shrink-0 items-center gap-2 px-4 pt-2">
      <WorkspaceBreadcrumb
        ariaLabel={m(KIN_FILES.title)}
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
                {m(KIN_FILES.title)}
              </button>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
            <WorkspaceBreadcrumbItem current>
              <span className="truncate">{m(KIN_FILES.trash)}</span>
            </WorkspaceBreadcrumbItem>
          </>
        ) : crumbs.length === 0 ? (
          <WorkspaceBreadcrumbItem current>
            <span className="truncate">{m(KIN_FILES.title)}</span>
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
                onClick={() =>
                  setEmptying({ names: items.map((item) => item.name), revision: trashRevision })
                }
              >
                <Trash2Icon />
                {m(KIN_FILES.emptyTrash)}
              </Button>
            ) : null
          ) : (
            <>
              <Button size="sm" variant="ghost" aria-label={m(KIN_FILES.trash)} onClick={openTrash}>
                <Trash2Icon />
                <span className="hidden @2xl:inline">{m(KIN_FILES.trash)}</span>
              </Button>
              {canAdd ? (
                <>
                  {emptyFolder ? null : (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={m(KIN_FILES.newFolder)}
                        onClick={() => setMaking(true)}
                      >
                        <FolderPlusIcon />
                        <span className="hidden @2xl:inline">{m(KIN_FILES.newFolder)}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="default"
                        aria-label={m(KIN_FILES.upload)}
                        disabled={busy !== null}
                        onClick={() => fileInput.current?.click()}
                      >
                        <UploadIcon />
                        <span className="hidden @2xl:inline">{m(KIN_FILES.upload)}</span>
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
                      void upload(chosen);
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
  const fileRow = (item: KinFileItem, where: string | null = null, recent = false) => (
    <FileRow
      key={item.id}
      item={item}
      where={where}
      names={names}
      now={now}
      grid={grid}
      showDate={recent || display.byDate}
      canChange={!recent && canChange}
      canLabel={!recent && canLabel}
      onOwnersOnly={(on) => void ownersOnly(item, on)}
      onSend={!recent && canPost && kinFileSendable(item) ? () => setSending(item) : null}
      onImport={recent ? undefined : kinImportFromFiles({ environmentId, orgId }, item)}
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
      <KinWorkNotice
        title={m(KIN_FILES.folderGone)}
        detail={m(KIN_FILES.viewerGoneDetail)}
        action={
          <Button size="sm" variant="outline" onClick={() => openFolder(null)}>
            <ArrowLeftIcon />
            {m(KIN_FILES.toFiles)}
          </Button>
        }
      />
    );
  } else if (AsyncResult.isFailure(result) && listed === null) {
    body = (
      <KinLoadFailed
        what={m(trash ? KIN_FILES.trashLoadFailed : KIN_FILES.loadFailed)}
        cause={result.cause}
        onRetry={refresh}
        className="mx-auto w-full max-w-4xl p-4"
      />
    );
  } else if (listed === null) {
    body = (
      <div className="mx-auto w-full max-w-4xl p-4" role="status" aria-label={m(KIN_FILES.title)}>
        <KinWorkRowSkeletons />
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
          {found.hits.problem ?? m(KIN_FILES.searchNothing)}
        </p>
      ) : (
        <FileList>
          {found.hits.items.map(({ item, path }) => fileRow(item, kinFilesWhere(path, m)))}
        </FileList>
      );
  } else if (items.length === 0 && sellsStarter === null && (busy !== null || arriving !== null)) {
    body = (
      <div className="mx-auto flex w-full max-w-4xl justify-center p-6" role="status">
        <Spinner />
        <span className="sr-only">{busy ?? m(KIN_FILES.uploading)}</span>
      </div>
    );
  } else if (items.length === 0 && sellsStarter === null) {
    body = trash ? (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Trash2Icon />
          </EmptyMedia>
          <EmptyTitle>{m(KIN_FILES.emptyTrashView)}</EmptyTitle>
          <EmptyDescription>{m(KIN_FILES.emptyTrashViewDetail)}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    ) : (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FolderIcon />
          </EmptyMedia>
          <EmptyTitle>{m(KIN_FILES.emptyFolder)}</EmptyTitle>
          <EmptyDescription>
            {canAdd ? m(KIN_FILES.emptyFolderDetail) : m(KIN_FILES.emptyFolderReadOnly)}
          </EmptyDescription>
        </EmptyHeader>
        {canAdd ? (
          <EmptyContent>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setMaking(true)}>
                <FolderPlusIcon />
                {m(KIN_FILES.newFolder)}
              </Button>
              <Button size="sm" variant="default" onClick={() => fileInput.current?.click()}>
                <UploadIcon />
                {m(KIN_FILES.upload)}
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
            {m(KIN_FILES.trashKept)}
          </p>
        ) : null}
        {sellsStarter === null || grid ? null : (
          <div className="mx-auto w-full max-w-4xl px-4 pt-3">
            <KinWhatWeSellEmpty agent={sellsStarter.agent} start={sellsStarter.start} />
          </div>
        )}
        {shownRecents.length === 0 ? null : (
          <FileList
            columns={false}
            grid={grid}
            tight
            heading={m(KIN_FILES.recent)}
            action={
              recents.length > KIN_FILES_RECENT_LIMIT ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  aria-expanded={moreRecent}
                  onClick={() => setMoreRecent(!moreRecent)}
                >
                  {m(moreRecent ? KIN_FILES.showLess : KIN_FILES.showMore)}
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
          {...(shownRecents.length === 0 ? {} : { heading: m(KIN_FILES.browse) })}
        >
          {grid && sellsStarter ? (
            <li className="flex min-w-0">
              <KinWhatWeSellEmpty {...sellsStarter} grid />
            </li>
          ) : null}
          {items.map((item) => fileRow(item))}
        </FileList>
      </>
    );
  }

  return (
    <div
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
          void upload([...event.dataTransfer.files]);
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
                  placeholder={m(KIN_FILES.search)}
                  aria-label={m(KIN_FILES.search)}
                  spellCheck={false}
                  autoComplete="off"
                  value={found.query}
                  onChange={(event) => found.setQuery(event.target.value)}
                />
              </InputGroup>
            </div>
            {!searching && listed !== null ? <KinFilesDisplayControls {...display} /> : null}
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
              <AlertTitle role="alert">{kinFilesNotUploaded(lost.files, m)}</AlertTitle>
              {lost.reason === null ? null : <AlertDescription>{lost.reason}</AlertDescription>}
              <AlertAction>
                <Button size="sm" variant="ghost" onClick={() => setLost(folder.id, null)}>
                  {m(KIN_FILES.dismiss)}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void upload(lost.files)}
                >
                  {m(KIN_FILES.retry)}
                </Button>
              </AlertAction>
            </Alert>
          </div>
        )}
        {busy === null ? null : (
          <p
            role="status"
            className="mx-auto flex w-full max-w-4xl items-center gap-2 px-6 pt-3 text-xs text-muted-foreground"
          >
            <Spinner className="size-3.5" />
            {busy}
          </p>
        )}
        {body}
        {over ? (
          <p className="pointer-events-none sticky bottom-4 mx-auto mt-auto rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground shadow-sm">
            {m(KIN_FILES.dropHere)}
          </p>
        ) : null}
      </div>
      {making && folder !== null ? (
        <NameDialog
          title={m(KIN_FILES.newFolder)}
          label={m(KIN_FILES.newFolderName)}
          submit={m(KIN_FILES.make)}
          initial=""
          taken={(name) => kinFilesNameTaken(items, name, null, m)}
          onSubmit={async (name) => settle(await changes.makeFolder(folder.id, name))}
          onClose={() => setMaking(false)}
        />
      ) : null}
      {renaming === null ? null : (
        <NameDialog
          title={m(KIN_FILES.renameTitle)}
          label={m(KIN_FILES.name)}
          submit={m(KIN_FILES.renameSave)}
          initial={renaming.name}
          stemOnly={renaming.kind === "file"}
          taken={(name) =>
            renaming.parentId === folder?.id ? kinFilesNameTaken(items, name, renaming.id, m) : null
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
      <KinFileSendDialog
        environmentId={environmentId}
        orgId={orgId}
        item={sending}
        onClose={() => setSending(null)}
      />
      <AgainDialog again={again} />
      <WiderDialog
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
      <KinConfirm
        ask={
          emptying
            ? {
                title: kinFilesEmptyTrashTitle(emptying.names.length, m),
                detail: kinFilesEmptyTrashDetail(emptying.names, m),
                action: m(KIN_FILES.emptyTrashConfirm),
                destructive: true,
              }
            : null
        }
        onConfirm={() => {
          if (emptying !== null)
            void changes
              .emptyTrash(emptying.names.length, emptying.revision)
              .then((outcome) => shown(settle(outcome)));
        }}
        onClose={() => setEmptying(null)}
      />
    </div>
  );
}

/** A file's or a doc's id in the address, as `selected` names the one open beside the list. */
const fileKey = (item: KinFileItem) => item.doc?.key ?? item.id;

const WAY_ICON: Record<KinWhatWeSellWay, typeof ArrowRightIcon> = {
  website: ArrowRightIcon,
  brochure: FileTextIcon,
  talk: MessageSquareIcon,
};

/** No What we sell yet: three ways in, each starting it and opening the sales agent's chat. */
function KinWhatWeSellEmpty(props: {
  readonly agent: string;
  readonly grid?: boolean;
  readonly start: (draft: string) => Promise<boolean>;
}) {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ways = kinWhatWeSellWays(props.agent);
  const start = async (draft: string) => {
    setBusy(true);
    setFailed(false);
    const started = await props.start(draft);
    setBusy(false);
    setFailed(!started);
  };
  const failure = failed ? (
    <p role="alert" className="text-xs text-destructive-foreground">
      {KIN_WHAT_WE_SELL.startFailed}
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
            <span className="text-sm">{m(KIN_FILES.whatWeSell)}</span>
            <span className="text-xs text-muted-foreground">
              {m(busy ? KIN_FILES.opening : KIN_FILES.whatWeSellUnwritten)}
            </span>
          </MenuTrigger>
          <MenuPopup align="start" aria-label={KIN_WHAT_WE_SELL.empty.title}>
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
      aria-label={KIN_WHAT_WE_SELL.empty.title}
      className="flex flex-col gap-2 rounded-lg bg-muted/60 px-4 py-3"
    >
      <h2 className="text-sm font-medium text-foreground">{KIN_WHAT_WE_SELL.empty.title}</h2>
      <p className="text-xs text-muted-foreground">{KIN_WHAT_WE_SELL.empty.detail}</p>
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
          <span className="ms-7 min-w-0 flex-1">{m(KIN_FILES.name)}</span>
          <span className="w-20 shrink-0">{m(KIN_FILES.kind)}</span>
          <span className="w-16 shrink-0 text-end">{m(KIN_FILES.size)}</span>
          <span className="w-44 shrink-0">{m(KIN_FILES.changed)}</span>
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

function FileRow(props: {
  readonly item: KinFileItem;
  readonly grid: boolean;
  readonly showDate: boolean;
  /** In search results: the folder it is in. */
  readonly where: string | null;
  readonly names: Parameters<typeof kinFileRow>[1];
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
  readonly onAct: (action: KinFileAction, row?: HTMLButtonElement) => void;
}) {
  const m = useMessages();
  const { item, grid } = props;
  const row = kinFileRow(item, props.names, props.now, m);
  const Icon = ICON[row.icon];
  // Clicking the row opens it, so its menu holds only the changes.
  const actions = props.canChange
    ? kinFileActions(item).filter((one) => one.action !== "open")
    : [];
  const inTrash = item.trashed !== undefined;
  const label = (action: KinFileAction) => kinFileActionLabel(action, item, "open", m);
  const offReason = actions.find((one) => one.off !== null)?.off ?? undefined;
  const sight = props.canLabel ? kinFileOwnersOnlySwitch(item, m) : null;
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
          <RowName icon={<Icon />} row={row} where={props.where} meta={row.trashed ?? meta} />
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
            [row.ownersOnly && m(KIN_FILES.ownersOnly), row.untrusted && m(KIN_FILES.fromOutside)]
              .filter(Boolean)
              .join(", ") || undefined
          }
          aria-current={props.selected === true ? true : undefined}
          onClick={(event) => props.onAct("open", event.currentTarget)}
        >
          <RowName
            grid={grid}
            showDate={props.showDate}
            icon={<Icon strokeWidth={grid ? 1.5 : 2} />}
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
          {m(KIN_FILES.restore)}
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
                  aria-label={kinFileMoreLabel(item.name, m)}
                />
              }
            >
              <MoreHorizontalIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {props.onSend === null ? null : (
                <MenuItem onClick={props.onSend}>{m(KIN_FILE_SEND.action)}</MenuItem>
              )}
              {props.onImport === undefined ? null : (
                <MenuItem onClick={props.onImport}>{m(KIN_IMPORT_FILE.action)}</MenuItem>
              )}
              {actions.map((one) => (
                <MenuItem
                  key={one.action}
                  disabled={one.off !== null}
                  title={one.off ?? undefined}
                  variant={one.action === "trash" ? "destructive" : "default"}
                  onClick={() => props.onAct(one.action)}
                >
                  {label(one.action)}
                </MenuItem>
              ))}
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
                      <LockIcon aria-hidden className="size-4 text-muted-foreground" />
                      {m(KIN_FILES.ownersOnly)}
                    </span>
                  </MenuCheckboxItem>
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
  readonly icon: ReactNode;
  readonly row: ReturnType<typeof kinFileRow>;
  readonly where: string | null;
  readonly meta: string;
}) {
  const m = useMessages();
  const { row, grid } = props;
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 text-muted-foreground [&>svg]:size-full",
          grid ? "size-11" : "size-4",
          row.icon === "folder" &&
            (grid ? "text-primary [&>svg]:fill-primary/15" : "text-foreground"),
          grid && row.icon === "pdf" && "text-destructive",
          grid && row.icon === "image" && "text-success",
        )}
      >
        {props.icon}
      </span>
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
              {m(KIN_FILES.fromOutside)}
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
      {m(KIN_FILES.ownersOnly)}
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
    <KinSettingsFormDialog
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
            kinFilesStemEnd(props.initial, props.stemOnly === true ? "file" : "folder"),
          );
        }}
        onChange={(event) => {
          setName(event.target.value);
          setProblem(null);
        }}
      />
    </KinSettingsFormDialog>
  );
}

/** "Move to…" and "Make a copy": walk the folders, then put it here. */
function FolderPicker(
  props: KinWorkTarget & {
    readonly picking: Picking;
    readonly start: KinFileId | null;
    readonly onPick: (to: KinFileStep) => Promise<string | null>;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const [at, setAt] = useState<KinFileId | null>(props.start);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const result = useAtomValue(
    kinFiles.list({
      environmentId: props.environmentId,
      input: at === null ? { orgId: props.orgId } : { orgId: props.orgId, folderId: at },
    }),
  );
  const listed = Option.getOrNull(AsyncResult.value(result));
  const here = listed?.folder ?? null;
  const folders =
    listed === null ? [] : kinFilesSorted(listed.items).filter((item) => item.kind === "folder");
  const copy = props.picking.kind === "copy";
  const notHere =
    here === null || listed === null
      ? null
      : kinFilesPickerProblem(props.picking.items, { id: here.id, path: listed.path }, copy, m);
  const hereName = here === null ? "" : here.parentId === null ? m(KIN_FILES.top) : here.name;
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
          <DialogTitle>{m(copy ? KIN_FILES.pickerCopyTitle : KIN_FILES.pickerTitle)}</DialogTitle>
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
                  aria-label={m(KIN_FILES.pickerUp)}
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
                  {m(KIN_FILES.pickerEmpty)}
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
            {m(KIN_FILES.cancel)}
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
            {m(copy ? KIN_FILES.copyHere : KIN_FILES.moveHere)}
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
          <AlertDialogTitle>{kinFilesAgainTitle(again?.names ?? [], m)}</AlertDialogTitle>
          <AlertDialogDescription>{m(KIN_FILES.againDetail)}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {m(KIN_FILES.cancel)}
          </AlertDialogClose>
          <Button variant="outline" onClick={() => again?.answer("beside")}>
            {m(KIN_FILES.keepBoth)}
          </Button>
          <Button onClick={() => again?.answer("version")}>{m(KIN_FILES.newVersion)}</Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** Moving into a folder more people may open: say who, and let the person choose. */
function WiderDialog(props: {
  readonly wider: Wider | null;
  readonly onChoose: (whenWider: KinFilesWhenWider) => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  return (
    <AlertDialog
      open={props.wider !== null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{kinFilesWiderTitle(props.wider?.gains ?? [], m)}</AlertDialogTitle>
          <AlertDialogDescription>
            {props.wider === null ? "" : kinFilesWiderText(props.wider.gains, m)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {m(KIN_FILES.cancel)}
          </AlertDialogClose>
          {props.wider && "canKeepNarrow" in props.wider && props.wider.canKeepNarrow ? (
            <Button variant="outline" onClick={() => props.onChoose("keepNarrow")}>
              {m(KIN_FILES.keepNarrow)}
            </Button>
          ) : null}
          <Button onClick={() => props.onChoose("widen")}>
            {kinFilesWidenLabel(props.wider?.gains ?? [], m)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
