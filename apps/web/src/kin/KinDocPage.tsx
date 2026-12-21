import { useGT, useMessages } from "gt-react";
import { KIN_FILES, kinDocInTrash, kinFilesOutcome } from "@t3tools/client-runtime/kin/kinFiles";
import { KIN_UNDO_MS } from "@t3tools/client-runtime/kin/kinWorkChanges";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { useKinFormDiscard } from "./KinFormDiscard";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  KIN_RETRY,
  KIN_CHECK_CONNECTION,
  kinFailureText,
} from "@t3tools/client-runtime/kin/kinAnswers";
import { FileDiff } from "@pierre/diffs/react";
import { useAtomValue } from "@effect/atom-react";
import {
  KIN_DOCS,
  KIN_DOC_HOMES,
  KIN_DOC_KIND_LABELS,
  kinDocKindOf,
  kinDocUnfiled,
  kinDocCanEdit,
  kinDocCanRestore,
  kinDocCopyText,
  kinDocDeletedLine,
  kinDocEditInput,
  kinDocEditOpen,
  kinDocEditOutcome,
  type KinDocEditOpened,
  kinDocDiffSummary,
  kinDocIsGeneratedFile,
  kinDocSameWords,
  kinDocPdfInput,
  kinDocRestoreOutcome,
  kinDocVersionView,
} from "@t3tools/client-runtime/kin/kinDocs";
import {
  KIN_LINKED,
  kinLinked,
  type KinLinkedGroupName,
} from "@t3tools/client-runtime/kin/kinLinked";
import type { KinNotificationDestination } from "@t3tools/client-runtime/kin/kinNotificationDestination";
import { KIN_TASK_RECORD } from "@t3tools/client-runtime/kin/kinTaskRecord";
import { KIN_DOC_CHANGES } from "@t3tools/client-runtime/kin/kinDocChanges";
import { kinDocLookedUpTo, kinDocSinceLooked } from "@t3tools/client-runtime/kin/kinSinceLooked";
import { kinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import type { KinDocDetail, KinFileId, KinRecordKey, KinWidgetId } from "@t3tools/contracts";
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
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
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
import { KinConfirm } from "./KinConfirm";
import { KinDocChangesView } from "./KinDocChangesView";
import { KinDocReader } from "./KinDocReader";
import { KinDocReadersRow } from "./KinDocReadersRow";
import { kinDocPreviewFile, useKinOpenHere } from "./KinFilePreview";
import { openDestination } from "./KinNotifications";
import { useKinPageVisible } from "./KinSinceLookedLine";
import { KinWorkNotice, KinLoadFailed } from "./KinWorkParts";
import { kinClient } from "./kinClient";
import { kinTakeLostFocus } from "./kinFocus";
import { useNowMinuteMs } from "./useKinClock";
import { useKinDoc, useKinDocAsk, useKinDocHistory } from "./useKinDocs";
import { kinFiles } from "./useKinFiles";
import { kinHostConnected } from "./useKinHost";
import {
  useKinPinnedDocLook,
  useKinRecordLooked,
  type KinWorkDirectory,
  type KinWorkTarget,
} from "./useKinWork";

/** Which doc is open and how: read, or compared with another version, with its history beside. */
export interface KinDocWhere {
  readonly doc: KinRecordKey;
  readonly version?: number;
  /** The long draft card it was opened from: its reader may read that version without Files. */
  readonly card?: KinWidgetId;
  readonly section?: string;
  /** The two versions compared; `from` is the one before `to` when absent. */
  readonly changes?: { readonly to: number; readonly from?: number };
  readonly history?: boolean;
}

type Restoring = { readonly version: number; readonly latest: number } | null;

export function KinDocPage(
  props: KinWorkTarget & {
    readonly where: KinDocWhere;
    readonly directory: KinWorkDirectory;
    readonly onGo: (where: KinDocWhere | null) => void;
    /** The address of this doc, or one section of it, for Copy link. */
    readonly linkTo: (section: string | null) => string;
    /** The place the doc was opened from, which Back returns to. */
    readonly placeTitle: string;
    /** Beside its place's list, under that place's header, rather than the whole page. */
    readonly inPane: boolean;
    /** A task or money entry linked to the doc, on its panel over the place. */
    readonly onOpenKey: (key: KinRecordKey) => void;
    readonly onOpenClient: (key: KinRecordKey) => void;
    readonly onOpenProject: (key: KinRecordKey) => void;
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
  const { state, refresh } = useKinDoc(
    props,
    key,
    comparing?.to ?? where.version ?? null,
    comparing === undefined ? (where.card ?? null) : null,
  );
  const doc = state._tag === "ready" ? state.value : null;
  const isGeneratedFile = kinDocIsGeneratedFile(doc);
  const ownerLevel = useKinOwnerLevel(environmentId);
  const mayRestore = useAtomValue(kinClient.docRestore.permissionAtom(environmentId));
  const canRestore = kinDocCanRestore(doc, ownerLevel, mayRestore);
  const canTrash = useAtomValue(kinFiles.trash.permissionAtom(environmentId));
  const searchFiles = useAtomCommand(kinFiles.search, { reportFailure: false });
  const trashFiles = useAtomCommand(kinFiles.trash, { reportFailure: false });
  const undoFiles = useAtomCommand(kinFiles.undo, { reportFailure: false });
  const canDelete =
    doc !== null &&
    !doc.archived &&
    doc.deletable === true &&
    doc.character !== true &&
    doc.whatWeSell !== true &&
    canTrash;
  const canRender = useAtomValue(kinClient.docRender.permissionAtom(environmentId));
  const render = useAtomCommand(kinClient.docRender, { reportFailure: false });
  const canPdf = doc !== null && canRender && kinDocPdfInput(orgId, doc, "pdf") !== null;
  const exportPdf = async () => {
    const pdfInput = doc === null ? null : kinDocPdfInput(orgId, doc, randomUUID());
    if (pdfInput === null) return;
    const toast = toastManager.add({ type: "loading", title: KIN_DOCS.exportingPdf });
    const result = await render({ environmentId, input: pdfInput });
    toastManager.close(toast);
    const made = AsyncResult.isSuccess(result) ? result.value.documents[0] : undefined;
    if (made === undefined)
      return setProblem(
        kinFailureText(
          AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
          KIN_DOCS.exportPdfFailed,
          undefined,
          m,
        ),
      );
    onGo({ doc: made.key });
  };
  const restore = useAtomCommand(kinClient.docRestore, { reportFailure: false });
  const navigate = useNavigate();
  const ask = useKinDocAsk(props, doc, names.me, ownerLevel);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The version that was latest before a restore, which restoring again undoes. */
  const [undo, setUndo] = useState<number | null>(null);
  // Taken when the editor opens; the doc may refresh underneath without touching the draft.
  const [editing, setEditing] = useState<KinDocEditOpened | null>(null);
  const nowMs = useNowMinuteMs();
  const pageVisible = useKinPageVisible();
  const isLatestView =
    comparing === undefined && where.version === undefined && where.card === undefined;
  const pinnedLook = useKinPinnedDocLook(props, doc, isLatestView);
  const lookedUpTo = doc === null ? null : kinDocLookedUpTo(doc, { isLatest: isLatestView });
  useKinRecordLooked(
    props,
    doc === null || lookedUpTo === null ? null : { recordId: doc.recordId, upTo: lookedUpTo },
    pageVisible && isLatestView,
  );
  const sinceLooked =
    doc === null || !isLatestView
      ? null
      : kinDocSinceLooked(
          doc,
          pinnedLook?.lookedAt,
          pinnedLook?.sinceLooked,
          names,
          new Date(nowMs),
        );

  const run = async (target: NonNullable<Restoring>, undoing: boolean) => {
    if (!kinHostConnected(environmentId)) {
      setProblem(KIN_DOCS.restoreOffline);
      return;
    }
    setBusy(true);
    setProblem(null);
    const outcome = kinDocRestoreOutcome(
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
    if (!kinHostConnected(environmentId)) {
      setProblem(m(KIN_FILES.changeFailed));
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
    let fileId: KinFileId | null = null;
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
      setProblem(m(KIN_FILES.changeFailed));
      return;
    }
    const answer = await trashFiles({ environmentId, input: { orgId, ids: [fileId] } });
    setDeleting(false);
    const outcome = kinFilesOutcome("trash", answer, null, m);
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
            timeout: KIN_UNDO_MS,
            actionProps: {
              children: m(KIN_FILES.undo),
              onClick: () => {
                toastManager.close(toastId);
                void undoFiles({ environmentId, input: { orgId, batchId } });
              },
            },
          }),
    });
    onGo(null);
  };

  const openLinked = (to: KinNotificationDestination) => {
    if (to._tag !== "record") return void openDestination(navigate, props, to);
    if (to.kind === "doc") return onGo({ doc: to.key });
    if (to.kind === "client") return props.onOpenClient(to.key);
    if (to.kind === "project") return props.onOpenProject(to.key);
    props.onOpenKey(to.key);
  };

  const copyLink = (section: string | null) => {
    void navigator.clipboard.writeText(props.linkTo(section)).then(
      () => toastManager.add({ type: "success", title: KIN_DOCS.copied }),
      () => setProblem("Couldn't copy the link."),
    );
  };
  const copyText = (markdown: string) => {
    void navigator.clipboard.writeText(kinDocCopyText(markdown)).then(
      () => toastManager.add({ type: "success", title: KIN_DOCS.textCopied }),
      () => setProblem(KIN_DOCS.copyFailed),
    );
  };

  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome && !inPane} titlebarInset={!inPane}>
        {inPane && comparing === undefined ? null : (
          <Button
            size="icon-sm"
            variant="ghost"
            ref={inPane ? undefined : kinTakeLostFocus}
            aria-label={comparing === undefined ? backToPlace : gt`Back to the doc`}
            className={inPane ? undefined : "md:hidden"}
            onClick={() => onGo(comparing === undefined ? null : { doc: key })}
          >
            <ArrowLeftIcon />
          </Button>
        )}
        <WorkspaceBreadcrumb ariaLabel={m(KIN_DOCS.title)}>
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
                    {KIN_DOC_KIND_LABELS[kinDocKindOf(doc)].one}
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
              <AlertDescription>{KIN_DOCS.restored(doc.latest.version)}</AlertDescription>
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
              {kinDocInTrash(
                doc.deleted === undefined
                  ? null
                  : kinDocDeletedLine(doc.deleted, names, new Date(nowMs)),
                m,
              )}
            </AlertDescription>
          </Alert>
        </div>
      )}
      {doc === null || comparing !== undefined ? null : <KinDocFiling doc={doc} />}
      {doc === null ||
      comparing !== undefined ||
      doc.archived ||
      doc.sensitiveInherited === true ? null : doc.readers !== undefined ? (
        <div className="mx-auto w-full max-w-3xl px-6 pt-3">
          <KinDocReadersRow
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
        <KinDocSectionEditor
          {...props}
          docTitle={doc?.title ?? editing.key}
          opened={editing}
          onClose={() => setEditing(null)}
          onSaved={(version) => {
            setEditing(null);
            toastManager.add({ type: "success", title: KIN_DOCS.saved(version) });
            refresh();
          }}
        />
      )}
      {state._tag === "refused" ? (
        <KinWorkNotice
          title={m(KIN_DOCS.unavailable.title)}
          detail={m(KIN_DOCS.unavailable.detail)}
        />
      ) : state._tag === "gone" || state._tag === "private" ? (
        <KinWorkNotice
          {...(state._tag === "private"
            ? KIN_DOCS.privateNow(state.by)
            : { title: m(KIN_DOCS.gone.title), detail: m(KIN_DOCS.gone.detail) })}
          action={
            <Button size="sm" variant="outline" onClick={() => onGo(null)}>
              {backToPlace}
            </Button>
          }
        />
      ) : state._tag === "failed" ? (
        <KinWorkNotice
          {...KIN_DOCS.failed}
          action={
            <Button size="sm" variant="outline" onClick={refresh}>
              {m(KIN_RETRY)}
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
        <KinDocChanges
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
        <KinDocReader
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
          onEdit={kinDocCanEdit(doc) ? (section) => setEditing(kinDocEditOpen(doc, section)) : null}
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
          linked={<KinDocLinkedFooter doc={doc} onOpen={openLinked} />}
        />
      )}
      <KinConfirm
        ask={
          confirmDelete && doc !== null
            ? {
                title: gt`Delete this document?`,
                detail: gt`${{ title: doc.title }} will move to Trash. You can restore it from Files.`,
                action: KIN_DOCS.delete,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void runDelete()}
        onClose={() => setConfirmDelete(false)}
      />
      {where.history === true && doc !== null ? (
        <KinDocHistory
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

const ALL_DOC_LINKED_GROUPS: ReadonlySet<KinLinkedGroupName> = new Set([
  "client",
  "people",
  "projects",
  "tasks",
  "docs",
  "money",
  "chats",
]);

/** Quiet, collapsed-by-default disclosure row for links at the bottom of a document. */
function KinDocLinkedFooter(props: {
  readonly doc: KinDocDetail;
  readonly onOpen: (to: KinNotificationDestination) => void;
}) {
  const [open, setOpen] = useState(false);
  const linked = kinLinked(props.doc, undefined, {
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
          {KIN_TASK_RECORD.linked} · {total}
        </span>
      </button>
      {open ? (
        <div className="flex flex-col gap-2">
          {items.length === 0 ? null : (
            <ul className="flex flex-wrap items-center gap-1.5">
              {items.map((item) => {
                const label = item.title ?? KIN_LINKED.message;
                const pill = (
                  <>
                    {item.kind === "message" ? null : (
                      <span className="shrink-0 text-muted-foreground">{item.name}</span>
                    )}
                    <span className="max-w-64 truncate text-foreground">{label}</span>
                    {item.deleted === true ? (
                      <span className="shrink-0 text-muted-foreground">{KIN_DOCS.archived}</span>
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
              {KIN_LINKED.unlisted(linked.unlisted)}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Where this doc is filed; it moves in Files like any file. */
function KinDocFiling(props: { readonly doc: KinDocDetail }) {
  const { doc } = props;
  const unfiled = kinDocUnfiled(doc);
  const home =
    doc.company === true
      ? KIN_DOC_HOMES.company
      : [doc.party?.title, doc.project?.title].filter(Boolean).join(" · ");
  if (!unfiled && home === "") return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-1.5 px-6 pt-3">
      {unfiled ? (
        <Badge size="sm" variant="warning">
          {KIN_DOC_HOMES.unfiled}
        </Badge>
      ) : (
        <span className="truncate text-xs text-muted-foreground">{home}</span>
      )}
    </div>
  );
}

function KinDocChanges(
  props: KinWorkTarget & {
    readonly doc: KinDocDetail;
    readonly comparing: NonNullable<KinDocWhere["changes"]>;
    readonly directory: KinWorkDirectory;
    readonly onRestore: ((version: number) => void) | null;
  },
) {
  const m = useMessages();
  const { doc, comparing } = props;
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const theme = useRenderedAppearance();
  const atom = kinClient.docDiff({
    environmentId: props.environmentId,
    input: {
      orgId: props.orgId,
      key: doc.key,
      to: comparing.to,
      ...(comparing.from === undefined ? {} : { from: comparing.from }),
    },
  });
  const state = kinWorkReadState(useAtomValue(atom));
  const [source, setSource] = useState(false);
  if (comparing.to === 1 && comparing.from === undefined)
    return <KinWorkNotice {...KIN_DOCS.firstVersion} />;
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
      <KinWorkNotice
        title={KIN_DOCS.changesFailed}
        detail={m(KIN_CHECK_CONNECTION)}
        action={
          <Button size="sm" variant="outline" onClick={() => appAtomRegistry.refresh(atom)}>
            {m(KIN_RETRY)}
          </Button>
        }
      />
    );
  const diff = state.value;
  const to = kinDocVersionView(diff.to, doc.latest.version, names, now);
  const patch = getRenderablePatch(diff.patch, `kin-doc:${doc.key}:${theme}`);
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
                {source ? KIN_DOC_CHANGES.showDocument : KIN_DOC_CHANGES.showSource}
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
          <KinWorkNotice {...kinDocSameWords(diff)} />
        ) : !source ? (
          <KinDocChangesView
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
          {kinDocDiffSummary(diff, doc.outline.length)}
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
function KinDocHistory(
  props: KinWorkTarget & {
    readonly doc: KinDocDetail;
    readonly directory: KinWorkDirectory;
    readonly onClose: () => void;
    readonly onOpen: (version: number) => void;
    readonly onCompare: (changes: NonNullable<KinDocWhere["changes"]>) => void;
    readonly onRestore: ((version: number) => void) | null;
  },
) {
  const { doc } = props;
  const { names } = props.directory;
  const now = new Date(useNowMinuteMs());
  const gt = useGT();
  const m = useMessages();
  const here = useKinOpenHere();
  const isDocFile = kinDocIsGeneratedFile(doc);
  const latest = doc.latest.version;
  const { state, list } = useKinDocHistory(props, doc.key, doc.seq);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <SheetPopup side="right">
        <SheetHeader>
          <SheetTitle>{KIN_DOCS.history}</SheetTitle>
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
            <KinLoadFailed
              what={KIN_DOCS.historyFailed}
              cause={state.failed}
              onRetry={list.refresh}
            />
          ) : (
            <ol className="flex flex-col">
              {state.records.map((held) => {
                const view = kinDocVersionView(held, latest, names, now);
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
                        {m(KIN_FILES.savedAfterReading(view.afterReading))}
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
                            onClick={() => here.file(kinDocPreviewFile(props.environmentId, file))}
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
                          {KIN_DOCS.changes}
                        </Button>
                      )}
                      {view.current || isFileVersion ? null : (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => props.onCompare({ from: view.version, to: latest })}
                        >
                          {KIN_DOCS.compare}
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
                {state.moreFailed ? m(KIN_RETRY) : KIN_DOCS.earlierVersions}
              </Button>
            </div>
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

/** One section changed by hand; a refusal keeps what was typed, and nothing else closes it. */
function KinDocSectionEditor(
  props: KinWorkTarget & {
    readonly docTitle: string;
    /** What the editor opened on (`kinDocEditOpen`): the save names it, never the doc as it reads now. */
    readonly opened: KinDocEditOpened;
    readonly onClose: () => void;
    readonly onSaved: (version: number) => void;
  },
) {
  const { environmentId, orgId, opened } = props;
  const send = useAtomCommand(kinClient.docEditSection, { reportFailure: false });
  const [text, setText] = useState(opened.was);
  const [requestId] = useState(randomUUID);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const changed = text !== opened.was;
  const discard = useKinFormDiscard(changed, props.onClose);
  const save = async () => {
    if (busy || !changed) return;
    if (!kinHostConnected(environmentId)) return setProblem(KIN_DOCS.editOffline);
    const input = kinDocEditInput(orgId, opened, text, requestId);
    setBusy(true);
    setProblem(null);
    const outcome = kinDocEditOutcome(await send({ environmentId, input }));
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
            <DialogTitle>{KIN_DOCS.editing(opened.title)}</DialogTitle>
            <DialogDescription>{props.docTitle}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <Textarea
                aria-label={KIN_DOCS.editing(opened.title)}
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
              {KIN_DOCS.cancel}
            </Button>
            <Button type="submit" disabled={busy || !changed} aria-busy={busy}>
              {busy ? KIN_DOCS.saving : KIN_DOCS.save}
            </Button>
          </DialogFooter>
        </form>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
