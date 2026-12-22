import { useGT, useMessages } from "gt-react";
import {
  AVALON_FILES,
  avalonDocInTrash,
  avalonFilesOutcome,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_RETRY,
  AVALON_CHECK_CONNECTION,
  avalonFailureText,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { FileDiff } from "@pierre/diffs/react";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_DOCS,
  AVALON_DOC_HOMES,
  AVALON_DOC_KIND_LABELS,
  avalonDocKindOf,
  avalonDocUnfiled,
  avalonDocCanEdit,
  avalonDocCanRestore,
  avalonDocCopyText,
  avalonDocDeletedLine,
  avalonDocEditInput,
  avalonDocEditOpen,
  avalonDocEditOutcome,
  type AvalonDocEditOpened,
  avalonDocDiffSummary,
  avalonDocIsGeneratedFile,
  avalonDocSameWords,
  avalonDocPdfInput,
  avalonDocRestoreOutcome,
  avalonDocVersionView,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  AVALON_LINKED,
  avalonLinked,
  type AvalonLinkedGroupName,
} from "@t3tools/client-runtime/avalon/avalonLinked";
import type { AvalonNotificationDestination } from "@t3tools/client-runtime/avalon/avalonNotificationDestination";
import { AVALON_TASK_RECORD } from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import { AVALON_DOC_CHANGES } from "@t3tools/client-runtime/avalon/avalonDocChanges";
import {
  avalonDocLookedUpTo,
  avalonDocSinceLooked,
} from "@t3tools/client-runtime/avalon/avalonSinceLooked";
import { avalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type {
  AvalonDocDetail,
  AvalonFileId,
  AvalonRecordKey,
  AvalonWidgetId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { ArrowLeftIcon, ChevronDownIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { DiffWorkerPoolProvider } from "../components/DiffWorkerPoolProvider";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { DIFF_VIEW_UNSAFE_CSS } from "../components/diffs/StyledDiffCodeView";
import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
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
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Skeleton } from "../components/ui/skeleton";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { useRenderedAppearance } from "../hooks/useTheme";
import {
  getRenderablePatch,
  resolveDiffThemeName,
  resolveFileDiffPath,
} from "../lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "../lib/syntaxHighlighting";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonDocChangesView } from "./AvalonDocChangesView";
import { AvalonDocReader } from "./AvalonDocReader";
import { AvalonDocReadersRow } from "./AvalonDocReadersRow";
import { avalonDocPreviewFile, useAvalonOpenHere } from "./AvalonFilePreview";
import { openDestination } from "./AvalonNotifications";
import { useAvalonPageVisible } from "./AvalonSinceLookedLine";
import { AvalonWorkNotice, AvalonLoadFailed } from "./AvalonWorkParts";
import { avalonClient } from "./avalonClient";
import { avalonTakeLostFocus } from "./avalonFocus";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonDoc, useAvalonDocAsk, useAvalonDocHistory } from "./useAvalonDocs";
import { avalonFiles } from "./useAvalonFiles";
import { avalonHostConnected } from "./useAvalonHost";
import {
  useAvalonPinnedDocLook,
  useAvalonRecordLooked,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";

/** Which doc is open and how: read, or compared with another version, with its history beside. */
export interface AvalonDocWhere {
  readonly doc: AvalonRecordKey;
  readonly version?: number;
  /** The long draft card it was opened from: its reader may read that version without Files. */
  readonly card?: AvalonWidgetId;
  readonly section?: string;
  /** The two versions compared; `from` is the one before `to` when absent. */
  readonly changes?: { readonly to: number; readonly from?: number };
  readonly history?: boolean;
}

type Restoring = { readonly version: number; readonly latest: number } | null;

export function AvalonDocPage(
  props: AvalonWorkTarget & {
    readonly where: AvalonDocWhere;
    readonly directory: AvalonWorkDirectory;
    readonly onGo: (where: AvalonDocWhere | null) => void;
    /** The address of this doc, or one section of it, for Copy link. */
    readonly linkTo: (section: string | null) => string;
    /** The place the doc was opened from, which Back returns to. */
    readonly placeTitle: string;
    /** Beside its place's list, under that place's header, rather than the whole page. */
    readonly inPane: boolean;
    /** A task or money entry linked to the doc, on its panel over the place. */
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    readonly onOpenClient: (key: AvalonRecordKey) => void;
    readonly onOpenProject: (key: AvalonRecordKey) => void;
  },
) {
  const { placeTitle, inPane } = props;
  const gt = useGT();
  const m = useMessages();
  const backToPlace = gt`Back to ${{ place: placeTitle }}`;
  const { where, onGo } = props;
  const { environmentId, orgId } = props;
  const { names } = props.directory;
  const key = where.doc;
  const comparing = where.changes;
  // Compared versions are read at `to`, so the page names the doc as it was then.
  const { state, refresh } = useAvalonDoc(
    props,
    key,
    comparing?.to ?? where.version ?? null,
    comparing === undefined ? (where.card ?? null) : null,
  );
  const doc = state._tag === "ready" ? state.value : null;
  const isGeneratedFile = avalonDocIsGeneratedFile(doc);
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const mayRestore = useAtomValue(avalonClient.docRestore.permissionAtom(environmentId));
  const canRestore = avalonDocCanRestore(doc, ownerLevel, mayRestore);
  const canTrash = useAtomValue(avalonFiles.trash.permissionAtom(environmentId));
  const searchFiles = useAtomCommand(avalonFiles.search, { reportFailure: false });
  const trashFiles = useAtomCommand(avalonFiles.trash, { reportFailure: false });
  const undoFiles = useAtomCommand(avalonFiles.undo, { reportFailure: false });
  const canDelete =
    doc !== null &&
    !doc.archived &&
    doc.deletable === true &&
    doc.character !== true &&
    doc.whatWeSell !== true &&
    canTrash;
  const canRender = useAtomValue(avalonClient.docRender.permissionAtom(environmentId));
  const render = useAtomCommand(avalonClient.docRender, { reportFailure: false });
  const canPdf = doc !== null && canRender && avalonDocPdfInput(orgId, doc, "pdf") !== null;
  const exportPdf = async () => {
    const pdfInput = doc === null ? null : avalonDocPdfInput(orgId, doc, randomUUID());
    if (pdfInput === null) return;
    const toast = toastManager.add({ type: "loading", title: AVALON_DOCS.exportingPdf });
    const result = await render({ environmentId, input: pdfInput });
    toastManager.close(toast);
    const made = AsyncResult.isSuccess(result) ? result.value.documents[0] : undefined;
    if (made === undefined)
      return setProblem(
        avalonFailureText(
          AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
          AVALON_DOCS.exportPdfFailed,
          undefined,
          m,
        ),
      );
    onGo({ doc: made.key });
  };
  const restore = useAtomCommand(avalonClient.docRestore, { reportFailure: false });
  const navigate = useNavigate();
  const ask = useAvalonDocAsk(props, doc, names.me, ownerLevel);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The version that was latest before a restore, which restoring again undoes. */
  const [undo, setUndo] = useState<number | null>(null);
  // Taken when the editor opens; the doc may refresh underneath without touching the draft.
  const [editing, setEditing] = useState<AvalonDocEditOpened | null>(null);
  const nowMs = useNowMinuteMs();
  const pageVisible = useAvalonPageVisible();
  const isLatestView =
    comparing === undefined && where.version === undefined && where.card === undefined;
  const pinnedLook = useAvalonPinnedDocLook(props, doc, isLatestView);
  const lookedUpTo = doc === null ? null : avalonDocLookedUpTo(doc, { isLatest: isLatestView });
  useAvalonRecordLooked(
    props,
    doc === null || lookedUpTo === null ? null : { recordId: doc.recordId, upTo: lookedUpTo },
    pageVisible && isLatestView,
  );
  const sinceLooked =
    doc === null || !isLatestView
      ? null
      : avalonDocSinceLooked(
          doc,
          pinnedLook?.lookedAt,
          pinnedLook?.sinceLooked,
          names,
          new Date(nowMs),
        );

  const run = async (target: NonNullable<Restoring>, undoing: boolean) => {
    if (!avalonHostConnected(environmentId)) {
      setProblem(AVALON_DOCS.restoreOffline);
      return;
    }
    setBusy(true);
    setProblem(null);
    const outcome = avalonDocRestoreOutcome(
      await restore({ environmentId, input: { orgId, key, ...target } }),
    );
    setBusy(false);
    if (outcome._tag === "refused") {
      setProblem(outcome.text);
      if (outcome.moved) refresh();
      return;
    }
    setUndo(undoing ? null : target.latest);
    refresh();
    onGo({ doc: key });
  };

  const runDelete = async () => {
    if (doc === null || deleting) return;
    if (!avalonHostConnected(environmentId)) {
      setProblem(m(AVALON_FILES.changeFailed));
      return;
    }
    setDeleting(true);
    setProblem(null);
    const queries = [
      ...new Set(
        [doc.latest.file?.name, doc.version.file?.name, doc.title]
          .map((q) => q?.trim() ?? "")
          .filter((q) => q !== ""),
      ),
    ];
    let fileId: AvalonFileId | null = null;
    for (const q of queries) {
      const found = await searchFiles({
        environmentId,
        input: { orgId, query: q.slice(0, 200), limit: 100 },
      });
      if (AsyncResult.isSuccess(found)) {
        const hit = found.value.hits.find((one) => one.item.doc?.key === doc.key);
        if (hit !== undefined) {
          fileId = hit.item.id;
          break;
        }
      }
    }
    if (fileId === null) {
      setDeleting(false);
      setProblem(m(AVALON_FILES.changeFailed));
      return;
    }
    const answer = await trashFiles({ environmentId, input: { orgId, ids: [fileId] } });
    setDeleting(false);
    const outcome = avalonFilesOutcome("trash", answer, null, m);
    if (outcome._tag !== "done") {
      setProblem(outcome.text);
      return;
    }
    const { batchId, text } = outcome;
    const toastId = toastManager.add({
      type: "success",
      title: text,
      ...(batchId === null
        ? {}
        : {
            timeout: AVALON_UNDO_MS,
            actionProps: {
              children: m(AVALON_FILES.undo),
              onClick: () => {
                toastManager.close(toastId);
                void undoFiles({ environmentId, input: { orgId, batchId } });
              },
            },
          }),
    });
    onGo(null);
  };

  const openLinked = (to: AvalonNotificationDestination) => {
    if (to._tag !== "record") return void openDestination(navigate, props, to);
    if (to.kind === "doc") return onGo({ doc: to.key });
    if (to.kind === "client") return props.onOpenClient(to.key);
    if (to.kind === "project") return props.onOpenProject(to.key);
    props.onOpenKey(to.key);
  };

  const copyLink = (section: string | null) => {
    void navigator.clipboard.writeText(props.linkTo(section)).then(
      () => toastManager.add({ type: "success", title: AVALON_DOCS.copied }),
      () => setProblem("Couldn't copy the link."),
    );
  };
  const copyText = (markdown: string) => {
    void navigator.clipboard.writeText(avalonDocCopyText(markdown)).then(
      () => toastManager.add({ type: "success", title: AVALON_DOCS.textCopied }),
      () => setProblem(AVALON_DOCS.copyFailed),
    );
  };

  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome && !inPane} titlebarInset={!inPane}>
        {inPane && comparing === undefined ? null : (
          <Button
            size="icon-sm"
            variant="ghost"
            ref={inPane ? undefined : avalonTakeLostFocus}
            aria-label={comparing === undefined ? backToPlace : gt`Back to the doc`}
            className={inPane ? undefined : "md:hidden"}
            onClick={() => onGo(comparing === undefined ? null : { doc: key })}
          >
            <ArrowLeftIcon />
          </Button>
        )}
        <WorkspaceBreadcrumb ariaLabel={m(AVALON_DOCS.title)}>
          {comparing === undefined ? (
            <>
              {inPane ? null : (
                <WorkspaceBreadcrumbItem className="max-md:hidden">
                  <Button size="xs" variant="ghost" onClick={() => onGo(null)}>
                    {placeTitle}
                  </Button>
                </WorkspaceBreadcrumbItem>
              )}
              {doc === null ? null : (
                <WorkspaceBreadcrumbItem current>
                  <Badge size="sm" variant="outline">
                    {AVALON_DOC_KIND_LABELS[avalonDocKindOf(doc)].one}
                  </Badge>
                </WorkspaceBreadcrumbItem>
              )}
            </>
          ) : (
            <>
              {inPane ? null : (
                <>
                  <WorkspaceBreadcrumbItem className="max-md:hidden">
                    <Button size="xs" variant="ghost" onClick={() => onGo(null)}>
                      {placeTitle}
                    </Button>
                  </WorkspaceBreadcrumbItem>
                  <WorkspaceBreadcrumbSeparator className="max-md:hidden" />
                </>
              )}
              <WorkspaceBreadcrumbItem className="max-md:hidden">
                <Button size="xs" variant="ghost" onClick={() => onGo({ doc: key })}>
                  <span className="max-w-48 truncate">{doc?.title.trim() ? doc.title : key}</span>
                </Button>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator className="max-md:hidden" />
              <WorkspaceBreadcrumbItem current>
                <span className="truncate">Changes</span>
              </WorkspaceBreadcrumbItem>
            </>
          )}
        </WorkspaceBreadcrumb>
        <div ref={setActions} className="ms-auto flex items-center gap-1" />
        {inPane ? (
          <Button size="icon-sm" variant="ghost" aria-label="Close doc" onClick={() => onGo(null)}>
            <XIcon />
          </Button>
        ) : null}
      </WorkspacePageHeader>
      {problem === null && undo === null ? null : (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-6 pt-3">
          {problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{problem}</AlertDescription>
              <AlertAction>
                <Button size="xs" variant="outline" onClick={() => setProblem(null)}>
                  Dismiss
                </Button>
              </AlertAction>
            </Alert>
          )}
          {undo === null || doc === null ? null : (
            <Alert variant="success">
              <AlertDescription>{AVALON_DOCS.restored(doc.latest.version)}</AlertDescription>
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run({ version: undo, latest: doc.latest.version }, true)}
                >
                  Undo
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setUndo(null)}>
                  Dismiss
                </Button>
              </AlertAction>
            </Alert>
          )}
        </div>
      )}
      {doc === null || comparing !== undefined || !doc.archived ? null : (
        <div className="mx-auto w-full max-w-3xl px-6 pt-3">
          <Alert variant="warning">
            <AlertDescription>
              {avalonDocInTrash(
                doc.deleted === undefined
                  ? null
                  : avalonDocDeletedLine(doc.deleted, names, new Date(nowMs)),
                m,
              )}
            </AlertDescription>
          </Alert>
        </div>
      )}
      {doc === null || comparing !== undefined ? null : <AvalonDocFiling doc={doc} />}
      {doc === null ||
      comparing !== undefined ||
      doc.archived ||
      doc.sensitiveInherited === true ? null : doc.readers !== undefined ? (
        <div className="mx-auto w-full max-w-3xl px-6 pt-3">
          <AvalonDocReadersRow
            environmentId={environmentId}
            orgId={orgId}
            doc={doc}
            names={names}
            disabled={busy}
            onSettled={refresh}
          />
        </div>
      ) : null}
      {editing === null ? null : (
        <AvalonDocSectionEditor
          {...props}
          docTitle={doc?.title ?? editing.key}
          opened={editing}
          onClose={() => setEditing(null)}
          onSaved={(version) => {
            setEditing(null);
            toastManager.add({ type: "success", title: AVALON_DOCS.saved(version) });
            refresh();
          }}
        />
      )}
      {state._tag === "refused" ? (
        <AvalonWorkNotice
          title={m(AVALON_DOCS.unavailable.title)}
          detail={m(AVALON_DOCS.unavailable.detail)}
        />
      ) : state._tag === "gone" || state._tag === "private" ? (
        <AvalonWorkNotice
          {...(state._tag === "private"
            ? AVALON_DOCS.privateNow(state.by)
            : { title: m(AVALON_DOCS.gone.title), detail: m(AVALON_DOCS.gone.detail) })}
          action={
            <Button size="sm" variant="outline" onClick={() => onGo(null)}>
              {backToPlace}
            </Button>
          }
        />
      ) : state._tag === "failed" ? (
        <AvalonWorkNotice
          {...AVALON_DOCS.failed}
          action={
            <Button size="sm" variant="outline" onClick={refresh}>
              {m(AVALON_RETRY)}
            </Button>
          }
        />
      ) : doc === null ? (
        <div
          className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 pt-8"
          role="status"
          aria-label="Loading doc"
        >
          <Skeleton className="h-7 w-2/5" />
          <Skeleton className="h-3.5 w-3/5" />
          <Skeleton className="mt-4 h-3.5 w-full" />
          <Skeleton className="h-3.5 w-11/12" />
          <Skeleton className="h-3.5 w-4/5" />
        </div>
      ) : comparing !== undefined ? (
        <AvalonDocChanges
          {...props}
          doc={doc}
          comparing={comparing}
          onRestore={
            canRestore
              ? (version) => void run({ version, latest: doc.latest.version }, false)
              : null
          }
        />
      ) : (
        <AvalonDocReader
          {...props}
          // A fresh reader per version, so one version's headings never serve another's.
          key={doc.version.version}
          doc={doc}
          section={where.section ?? null}
          actions={actions}
          onPoint={ask}
          suggests={!ownerLevel}
          onCopyLink={copyLink}
          onCopyText={copyText}
          onEdit={
            avalonDocCanEdit(doc) ? (section) => setEditing(avalonDocEditOpen(doc, section)) : null
          }
          onSeeChanges={isGeneratedFile ? null : (to) => onGo({ doc: key, changes: { to } })}
          sinceLooked={isGeneratedFile ? null : sinceLooked}
          onOpenSinceLooked={() => {
            if (sinceLooked?.opens.kind === "diff") {
              onGo({
                doc: key,
                changes: { to: sinceLooked.opens.to, from: sinceLooked.opens.from },
              });
            }
          }}
          onOpenLatest={() => onGo({ doc: key })}
          onHistory={() => onGo({ ...where, history: true })}
          onExportPdf={canPdf ? () => void exportPdf() : null}
          onRestore={
            canRestore
              ? (version) => void run({ version, latest: doc.latest.version }, false)
              : null
          }
          onDelete={canDelete && !deleting ? () => setConfirmDelete(true) : null}
          linked={<AvalonDocLinkedFooter doc={doc} onOpen={openLinked} />}
        />
      )}
      <AvalonConfirm
        ask={
          confirmDelete && doc !== null
            ? {
                title: gt`Delete this document?`,
                detail: gt`${{ title: doc.title }} will move to Trash. You can restore it from Files.`,
                action: AVALON_DOCS.delete,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void runDelete()}
        onClose={() => setConfirmDelete(false)}
      />
      {where.history === true && doc !== null ? (
        <AvalonDocHistory
          {...props}
          doc={doc}
          onClose={() => onGo({ ...where, history: false })}
          onOpen={(version) =>
            onGo(version === doc.latest.version ? { doc: key } : { doc: key, version })
          }
          onCompare={(changes) => onGo({ doc: key, changes })}
          onRestore={
            canRestore
              ? (version) => void run({ version, latest: doc.latest.version }, false)
              : null
          }
        />
      ) : null}
    </>
  );
}

const ALL_DOC_LINKED_GROUPS: ReadonlySet<AvalonLinkedGroupName> = new Set([
  "client",
  "people",
  "projects",
  "tasks",
  "docs",
  "money",
  "chats",
]);

/** Quiet, collapsed-by-default disclosure row for links at the bottom of a document. */
function AvalonDocLinkedFooter(props: {
  readonly doc: AvalonDocDetail;
  readonly onOpen: (to: AvalonNotificationDestination) => void;
}) {
  const [open, setOpen] = useState(false);
  const linked = avalonLinked(props.doc, undefined, {
    expanded: ALL_DOC_LINKED_GROUPS,
    parentsShown: true,
  });
  const items = linked.groups.flatMap((group) => group.items);
  const total = items.length + linked.unlisted;
  if (total === 0) return null;
  return (
    <div className="mt-6 flex flex-col gap-2 border-t border-border/60 pt-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex w-fit items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted-foreground outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset"
      >
        {open ? (
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
        ) : (
          <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
        )}
        <span>
          {AVALON_TASK_RECORD.linked} · {total}
        </span>
      </button>
      {open ? (
        <div className="flex flex-col gap-2">
          {items.length === 0 ? null : (
            <ul className="flex flex-wrap items-center gap-1.5">
              {items.map((item) => {
                const label = item.title ?? AVALON_LINKED.message;
                const pill = (
                  <>
                    {item.number === null ? null : (
                      <span className="shrink-0 text-muted-foreground">{item.number}</span>
                    )}
                    <span className="max-w-64 truncate text-foreground">{label}</span>
                    {item.deleted === true ? (
                      <span className="shrink-0 text-muted-foreground">{AVALON_DOCS.archived}</span>
                    ) : null}
                  </>
                );
                return (
                  <li key={item.key}>
                    {item.open === null ? (
                      <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 px-2.5 py-1 text-xs text-muted-foreground">
                        {pill}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => props.onOpen(item.open!)}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 px-2.5 py-1 text-xs outline-none ring-ring transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                      >
                        {pill}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {linked.unlisted === 0 ? null : (
            <p className="px-1 text-xs text-muted-foreground">
              {AVALON_LINKED.unlisted(linked.unlisted)}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Where this doc is filed; it moves in Files like any file. */
function AvalonDocFiling(props: { readonly doc: AvalonDocDetail }) {
  const { doc } = props;
  const unfiled = avalonDocUnfiled(doc);
  const home =
    doc.company === true
      ? AVALON_DOC_HOMES.company
      : [doc.party?.title, doc.project?.title].filter(Boolean).join(" · ");
  if (!unfiled && home === "") return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-1.5 px-6 pt-3">
      {unfiled ? (
        <Badge size="sm" variant="warning">
          {AVALON_DOC_HOMES.unfiled}
        </Badge>
      ) : (
        <span className="truncate text-xs text-muted-foreground">{home}</span>
      )}
    </div>
  );
}

function AvalonDocChanges(
  props: AvalonWorkTarget & {
    readonly doc: AvalonDocDetail;
    readonly comparing: NonNullable<AvalonDocWhere["changes"]>;
    readonly directory: AvalonWorkDirectory;
    readonly onRestore: ((version: number) => void) | null;
  },
) {
  const m = useMessages();
  const { doc, comparing } = props;
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const theme = useRenderedAppearance();
  const atom = avalonClient.docDiff({
    environmentId: props.environmentId,
    input: {
      orgId: props.orgId,
      key: doc.key,
      to: comparing.to,
      ...(comparing.from === undefined ? {} : { from: comparing.from }),
    },
  });
  const state = avalonWorkReadState(useAtomValue(atom));
  const [source, setSource] = useState(false);
  if (comparing.to === 1 && comparing.from === undefined)
    return <AvalonWorkNotice {...AVALON_DOCS.firstVersion} />;
  if (state._tag === "loading")
    return (
      <div
        className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 pt-8"
        role="status"
        aria-label="Loading changes"
      >
        <Skeleton className="h-4 w-2/5" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (state._tag !== "ready")
    return (
      <AvalonWorkNotice
        title={AVALON_DOCS.changesFailed}
        detail={m(AVALON_CHECK_CONNECTION)}
        action={
          <Button size="sm" variant="outline" onClick={() => appAtomRegistry.refresh(atom)}>
            {m(AVALON_RETRY)}
          </Button>
        }
      />
    );
  const diff = state.value;
  const to = avalonDocVersionView(diff.to, doc.latest.version, names, now);
  const patch = getRenderablePatch(diff.patch, `avalon-doc:${doc.key}:${theme}`);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 pt-6 pb-24">
        <header className="flex flex-col gap-1">
          <div className="flex items-start gap-3">
            <h1 className="min-w-0 flex-1 text-lg font-semibold text-foreground">
              Version {diff.from.version} to {diff.to.version}
            </h1>
            {patch === null ? null : (
              <Button size="xs" variant="outline" onClick={() => setSource(!source)}>
                {source ? AVALON_DOC_CHANGES.showDocument : AVALON_DOC_CHANGES.showSource}
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {to.line.lead}
            {to.asked === null ? null : ` · ${to.asked}`}
          </p>
          {to.line.summary === null ? null : (
            <p className="text-sm text-foreground">“{to.line.summary}”</p>
          )}
        </header>
        {patch === null ? (
          <AvalonWorkNotice {...avalonDocSameWords(diff)} />
        ) : !source ? (
          <AvalonDocChangesView
            environmentId={props.environmentId}
            orgId={props.orgId}
            docKey={doc.key}
            from={diff.from.version}
            to={diff.to.version}
          />
        ) : patch.kind === "raw" ? (
          <pre className="overflow-x-auto rounded-md bg-muted/40 p-3 text-xs">{patch.text}</pre>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border">
            <DiffWorkerPoolProvider>
              {patch.files.map((file) => (
                <FileDiff
                  key={resolveFileDiffPath(file)}
                  fileDiff={file}
                  options={{
                    collapsed: false,
                    diffStyle: "unified",
                    overflow: "wrap",
                    disableFileHeader: true,
                    theme: resolveDiffThemeName(theme),
                    themeType: theme,
                    preferredHighlighter: PREFERRED_HIGHLIGHTER,
                    unsafeCSS: DIFF_VIEW_UNSAFE_CSS,
                  }}
                />
              ))}
            </DiffWorkerPoolProvider>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {avalonDocDiffSummary(diff, doc.outline.length)}
        </p>
        {props.onRestore === null || diff.from.version === doc.latest.version ? null : (
          <div>
            <Button variant="outline" onClick={() => props.onRestore?.(diff.from.version)}>
              Restore version {diff.from.version}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Every version, newest first: who made it, when and why, and the way to open, compare or restore it. */
function AvalonDocHistory(
  props: AvalonWorkTarget & {
    readonly doc: AvalonDocDetail;
    readonly directory: AvalonWorkDirectory;
    readonly onClose: () => void;
    readonly onOpen: (version: number) => void;
    readonly onCompare: (changes: NonNullable<AvalonDocWhere["changes"]>) => void;
    readonly onRestore: ((version: number) => void) | null;
  },
) {
  const { doc } = props;
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const gt = useGT();
  const m = useMessages();
  const here = useAvalonOpenHere();
  const isDocFile = avalonDocIsGeneratedFile(doc);
  const latest = doc.latest.version;
  const { state, list } = useAvalonDocHistory(props, doc.key, doc.seq);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <SheetPopup side="right">
        <SheetHeader>
          <SheetTitle>{AVALON_DOCS.history}</SheetTitle>
          <SheetDescription>{doc.title}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-6 pb-6">
          {state.loading ? (
            <div className="flex flex-col gap-2" role="status" aria-label="Loading history">
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-3.5 w-3/5" />
              <Skeleton className="h-3.5 w-2/5" />
            </div>
          ) : state.failed !== null ? (
            <AvalonLoadFailed
              what={AVALON_DOCS.historyFailed}
              cause={state.failed}
              onRetry={list.refresh}
            />
          ) : (
            <ol className="flex flex-col">
              {state.records.map((held) => {
                const view = avalonDocVersionView(held, latest, names, now);
                const file = held.file;
                const isFileVersion = file !== undefined || isDocFile;
                return (
                  <li
                    key={view.version}
                    aria-label={view.accessibilityLabel}
                    className="flex flex-col gap-1.5 border-b border-border/60 py-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{view.label}</span>
                      {view.current ? (
                        <Badge size="sm" variant="outline">
                          Current
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {view.line.lead}
                      {view.asked === null ? null : ` · ${view.asked}`}
                    </p>
                    {view.afterReading === null ? null : (
                      <p className="text-xs text-muted-foreground">
                        {m(AVALON_FILES.savedAfterReading(view.afterReading))}
                      </p>
                    )}
                    {view.line.summary === null ? null : (
                      <p className="text-sm text-foreground">{view.line.summary}</p>
                    )}
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {file !== undefined ? (
                        <>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              here.file(avalonDocPreviewFile(props.environmentId, file))
                            }
                          >
                            {file.mimeType === "application/pdf"
                              ? gt({ context: "verb, opens a PDF version" })`Open PDF`
                              : gt({ context: "verb, opens a file version" })`Open file`}
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => props.onOpen(view.version)}
                          >
                            {gt({ context: "opens a document version's details" })`Details`}
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => props.onOpen(view.version)}
                        >
                          Open
                        </Button>
                      )}
                      {view.previous === null || isFileVersion ? null : (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => props.onCompare({ to: view.version })}
                        >
                          {AVALON_DOCS.changes}
                        </Button>
                      )}
                      {view.current || isFileVersion ? null : (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => props.onCompare({ from: view.version, to: latest })}
                        >
                          {AVALON_DOCS.compare}
                        </Button>
                      )}
                      {view.current || isFileVersion || props.onRestore === null ? null : (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => props.onRestore?.(view.version)}
                        >
                          Restore
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {!state.more ? null : (
            <div className="flex items-center gap-3 pt-3">
              <Button
                size="xs"
                variant="outline"
                disabled={state.loadingMore}
                aria-busy={state.loadingMore}
                onClick={() => void list.loadMore()}
              >
                {state.moreFailed ? m(AVALON_RETRY) : AVALON_DOCS.earlierVersions}
              </Button>
            </div>
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

/** One section changed by hand; a refusal keeps what was typed, and nothing else closes it. */
function AvalonDocSectionEditor(
  props: AvalonWorkTarget & {
    readonly docTitle: string;
    /** What the editor opened on (`avalonDocEditOpen`): the save names it, never the doc as it reads now. */
    readonly opened: AvalonDocEditOpened;
    readonly onClose: () => void;
    readonly onSaved: (version: number) => void;
  },
) {
  const { environmentId, orgId, opened } = props;
  const send = useAtomCommand(avalonClient.docEditSection, { reportFailure: false });
  const [text, setText] = useState(opened.was);
  const [requestId] = useState(randomUUID);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const changed = text !== opened.was;
  const discard = useAvalonFormDiscard(changed, props.onClose);
  const save = async () => {
    if (busy || !changed) return;
    if (!avalonHostConnected(environmentId)) return setProblem(AVALON_DOCS.editOffline);
    const input = avalonDocEditInput(orgId, opened, text, requestId);
    setBusy(true);
    setProblem(null);
    const outcome = avalonDocEditOutcome(await send({ environmentId, input }));
    setBusy(false);
    if (outcome._tag === "refused") return setProblem(outcome.text);
    props.onSaved(outcome.doc.version.version);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) discard.close();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{AVALON_DOCS.editing(opened.title)}</DialogTitle>
            <DialogDescription>{props.docTitle}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <Textarea
                aria-label={AVALON_DOCS.editing(opened.title)}
                rows={14}
                value={text}
                disabled={busy}
                autoFocus
                onChange={(event) => setText(event.target.value)}
              />
              {problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>
              {AVALON_DOCS.cancel}
            </Button>
            <Button type="submit" disabled={busy || !changed} aria-busy={busy}>
              {busy ? AVALON_DOCS.saving : AVALON_DOCS.save}
            </Button>
          </DialogFooter>
        </form>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
