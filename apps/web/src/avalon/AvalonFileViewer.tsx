import { AVALON_IMPORT_FILE } from "@t3tools/client-runtime/avalon/engine/importFile";
import { AVALON_OFFLINE_PAGE, avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_FILE_SEND,
  avalonFileSendable,
} from "@t3tools/client-runtime/avalon/avalonFileSend";
import {
  AVALON_FILES,
  avalonFileClosed,
  avalonFileIsNote,
  avalonFileVersions,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { avalonFileMarkdown } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { AVALON_DOCS } from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AvalonFileId } from "@t3tools/contracts/avalonChat";
import type { AvalonFilesGetResult } from "@t3tools/contracts/avalonFiles";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import {
  ArrowLeftIcon,
  CopyIcon,
  DownloadIcon,
  HistoryIcon,
  SendIcon,
  UploadIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonImportFromFiles } from "./engine/importFile";
import { avalonClient } from "./avalonClient";
import { avalonFileDownloadUrl } from "./avalonFileDownload";
import { AvalonFileSendDialog } from "./AvalonFileSendDialog";
import { LazyAttachmentFilePreview } from "./AvalonLazyFilePreview";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { AvalonNoteChange } from "./AvalonNoteDialog";
import { avalonSafePreview } from "./avalonSafePreview";
import { AvalonLoadFailed, AvalonWorkNotice } from "./AvalonWorkParts";
import { useNowMinuteMs } from "./useAvalonClock";
import {
  avalonFiles,
  useAvalonFileItem,
  useAvalonFileLines,
  useAvalonFilesChanges,
} from "./useAvalonFiles";
import { avalonTakeLostFocus } from "./avalonFocus";
import { avalonHostConnected } from "./useAvalonHost";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";

/** Past this a file is not read into the page to be shown; it is downloaded instead. */
const AVALON_FILE_VIEW_MAX_BYTES = 25 * 1024 * 1024;

type Bytes =
  | { readonly _tag: "reading" }
  | { readonly _tag: "ready"; readonly blob: Blob }
  | { readonly _tag: "large" }
  /** Not a kind this page shows: known from its name and type, before any bytes are read. */
  | { readonly _tag: "unshown" }
  | { readonly _tag: "failed" };

type Opened = NonNullable<AvalonFilesGetResult["open"]>;

/**
 * A note's words; null while they are read, or where they aren't UTF-8 and the previewer decides.
 * `drawn`: the bytes to draw, which say in words where a copied doc's picture stood.
 */
function useNoteText(blob: Blob | null) {
  const m = useMessages();
  const pictureLeft = useEffectEvent((alt: string) => m(AVALON_FILES.pictureLeft(alt)));
  const [held, setHeld] = useState<{
    readonly blob: Blob;
    readonly text: string | null;
    readonly drawn: Blob;
  }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- decodes the open file's bytes, which a Blob only gives asynchronously
  useEffect(() => {
    if (blob === null) return;
    let stale = false;
    const hold = (text: string | null) => {
      if (stale) return;
      const words = text === null ? null : avalonFileMarkdown(text, pictureLeft);
      const drawn = words === null || words === text ? blob : new Blob([words]);
      setHeld({ blob, text, drawn });
    };
    void blob.text().then(
      (text) => hold(text.includes("\0") || text.includes("\uFFFD") ? null : text),
      () => hold(null),
    );
    return () => {
      stale = true;
    };
  }, [blob]);
  return blob !== null && held?.blob === blob
    ? { read: true, text: held.text, drawn: held.drawn }
    : { read: false, text: null, drawn: null };
}

/** The file's bytes, read on the viewer's own session; a newer open drops an older read. */
function useAvalonFileBytes(
  target: AvalonWorkTarget,
  open: Opened | null,
  version: string,
  attempt: number,
) {
  const [held, setHeld] = useState<{ readonly key: string; readonly bytes: Bytes } | null>(null);
  const url = open?.url ?? null;
  const size = open?.bytes ?? 0;
  // A Retry reads again: the same file and version, one more attempt.
  const key = url === null ? "" : `${url}:${version}:${attempt}`;
  const { environmentId } = target;
  const large = size > AVALON_FILE_VIEW_MAX_BYTES;
  const unshown =
    open !== null && avalonSafePreview(open).mimeType === "application/octet-stream" && !large;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the file's bytes from the host whenever the open file or its version changes
  useEffect(() => {
    if (url === null || large || unshown) return;
    let stale = false;
    void (async () => {
      const link = await avalonFileDownloadUrl(environmentId, url);
      const response =
        link === null ? null : await fetch(link, { credentials: "include" }).catch(() => null);
      const blob = response?.ok === true ? await response.blob().catch(() => null) : null;
      if (stale) return;
      setHeld({
        key,
        bytes: blob === null ? { _tag: "failed" } : { _tag: "ready", blob },
      });
    })();
    return () => {
      stale = true;
    };
  }, [key, url, large, unshown, environmentId]);
  if (large) return { _tag: "large" } as const;
  if (unshown) return { _tag: "unshown" } as const;
  return held?.key === key ? held.bytes : ({ _tag: "reading" } as const);
}

async function download(target: AvalonWorkTarget, open: Opened, failed: string) {
  const url = await avalonFileDownloadUrl(target.environmentId, open.url);
  if (url === null) return toastManager.add({ type: "error", title: failed });
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = open.name;
  anchor.rel = "noreferrer";
  anchor.click();
}

/**
 * One file opened in Files: what it is, shown in place, its Download, and its versions with who
 * saved each. Back returns to the folder it was opened from.
 */
export function AvalonFileViewer(
  props: AvalonWorkTarget & {
    readonly fileId: AvalonFileId;
    readonly directory: AvalonWorkDirectory;
    /** Back to the folder; absent where the folder is already beside it. */
    readonly onBack: (() => void) | null;
    readonly backLabel: string;
    /** Closes it where the folder is beside it, as a doc's pane does; absent elsewhere. */
    readonly onClose?: () => void;
  },
) {
  const m = useMessages();
  const gt = useGT();
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const result = useAvalonFileItem(props, props.fileId);
  const held = Option.getOrNull(AsyncResult.value(result));
  const [versions, setVersions] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const canPost = useAtomValue(avalonClient.send.permissionAtom(props.environmentId));
  // The previewer's own actions sit in this header, not under a second "Attachment" row.
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const open = held?.open ?? null;
  const bytes = useAvalonFileBytes(props, open, held?.item.changedAt ?? "", attempt);
  const isNote = held !== null && avalonFileIsNote(held.item);
  const note = useNoteText(isNote && bytes._tag === "ready" ? bytes.blob : null);
  const { copyToClipboard } = useCopyToClipboard<void>({
    onCopy: () => toastManager.add({ type: "success", title: AVALON_DOCS.textCopied }),
    onError: () => toastManager.add({ type: "error", title: AVALON_DOCS.copyFailed }),
  });
  const refresh = () =>
    appAtomRegistry.refresh(
      avalonFiles.item({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, id: props.fileId },
      }),
    );

  const back =
    props.onBack === null ? null : (
      <Button size="icon-sm" variant="ghost" aria-label={props.backLabel} onClick={props.onBack}>
        <ArrowLeftIcon />
      </Button>
    );

  if (held === null) {
    const failure = AsyncResult.isFailure(result)
      ? avalonFailure(result.cause, "", undefined, m)
      : null;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {back === null ? null : <div className="px-2 pt-2">{back}</div>}
        {failure === null ? (
          <div className="flex flex-1 items-center justify-center p-6" role="status">
            <Spinner className="size-4" />
            <span className="sr-only">{m(AVALON_FILES.opening)}</span>
          </div>
        ) : failure.kind === "gone" || failure.kind === "refused" ? (
          <AvalonWorkNotice {...avalonFileClosed(AVALON_FILES.viewerGone, ownerLevel, m)} />
        ) : !avalonHostConnected(props.environmentId) ? (
          <AvalonWorkNotice
            title={m(AVALON_OFFLINE_PAGE.title)}
            detail={m(AVALON_OFFLINE_PAGE.detail)}
          />
        ) : (
          <AvalonLoadFailed
            what={m(AVALON_FILES.openFailed)}
            cause={AsyncResult.isFailure(result) ? result.cause : null}
            onRetry={refresh}
            className="mx-auto w-full max-w-3xl p-4"
          />
        )}
      </div>
    );
  }

  const { item } = held;
  const importRows = avalonImportFromFiles(props, item);
  // Plain words read as a page; markdown keeps the previewer, which draws it.
  const plain = /\.txt$/i.test(item.name) ? note.text : null;
  let shown: ReactNode;
  if (open === null) {
    shown = <AvalonWorkNotice {...avalonFileClosed(AVALON_FILES.viewerGone, ownerLevel, m)} />;
  } else if (bytes._tag === "large" || bytes._tag === "unshown") {
    shown = (
      <AvalonWorkNotice
        title={m(bytes._tag === "large" ? AVALON_FILES.tooLarge : AVALON_FILES.cantShow)}
        detail={gt`Download it to open it on this computer.`}
        action={
          <Button size="sm" onClick={() => void download(props, open, m(AVALON_FILES.openFailed))}>
            <DownloadIcon />
            {m(AVALON_FILES.download)}
          </Button>
        }
      />
    );
  } else if (bytes._tag === "failed") {
    shown = (
      <AvalonLoadFailed
        what={m(AVALON_FILES.openFailed)}
        cause={null}
        onRetry={() => {
          setAttempt((count) => count + 1);
          refresh();
        }}
        className="mx-auto w-full max-w-3xl p-4"
      />
    );
  } else if (bytes._tag === "reading" || (isNote && !note.read)) {
    shown = (
      <div className="flex flex-1 items-center justify-center p-6" role="status">
        <Spinner className="size-4" />
        <span className="sr-only">{m(AVALON_FILES.opening)}</span>
      </div>
    );
  } else if (plain !== null) {
    shown = (
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <p
          dir="auto"
          className="mx-auto w-full max-w-3xl px-6 pt-6 pb-24 text-base leading-relaxed whitespace-pre-wrap text-foreground wrap-anywhere"
        >
          {plain}
        </p>
      </div>
    );
  } else {
    shown = (
      <LazyAttachmentFilePreview
        key={`${item.id}:${item.changedAt}`}
        name={open.name}
        mimeType={open.mimeType}
        sizeBytes={open.bytes}
        file={note.drawn ?? bytes.blob}
        actionsTarget={actions}
      />
    );
  }

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      {/* The name keeps its room: the buttons drop their words first, as the pane is often narrow. */}
      <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
        {back}
        <h2
          ref={avalonTakeLostFocus}
          tabIndex={-1}
          className="min-w-0 flex-1 truncate px-1 text-sm font-medium text-foreground"
        >
          {item.name}
        </h2>
        {isNote ? (
          <AvalonNoteChange
            environmentId={props.environmentId}
            orgId={props.orgId}
            item={item}
            text={note.text}
            onChanged={refresh}
          />
        ) : null}
        {plain === null || versions ? null : (
          <Button
            size="sm"
            variant="ghost"
            aria-label={m(AVALON_FILES.noteCopyText)}
            onClick={() => copyToClipboard(plain)}
          >
            <CopyIcon />
            <span className="hidden @5xl:inline">{m(AVALON_FILES.noteCopyText)}</span>
          </Button>
        )}
        <Button
          size="sm"
          variant={versions ? "secondary" : "ghost"}
          aria-label={m(AVALON_FILES.history)}
          aria-pressed={versions}
          onClick={() => setVersions(!versions)}
        >
          <HistoryIcon />
          <span className="hidden @3xl:inline">{m(AVALON_FILES.history)}</span>
        </Button>
        {/* The previewer's Save is hidden here: it saves the preview's name (a page's source as
            .txt) and goes when Versions opens. This header's Download saves the file as it is. */}
        <div
          ref={setActions}
          className="flex items-center gap-1 empty:hidden [&_button:has(>svg.lucide-download)]:hidden"
        />
        {open === null || !canPost || !avalonFileSendable(item) ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-label={m(AVALON_FILE_SEND.action)}
            onClick={() => setSending(true)}
          >
            <SendIcon />
            <span className="hidden @3xl:inline">{m(AVALON_FILE_SEND.action)}</span>
          </Button>
        )}
        {open === null || importRows === undefined ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-label={m(AVALON_IMPORT_FILE.action)}
            onClick={importRows}
          >
            <UploadIcon />
            <span className="hidden @3xl:inline">{m(AVALON_IMPORT_FILE.action)}</span>
          </Button>
        )}
        {/* One Download: the middle one for a file this page can't show, else this one. */}
        {open === null ||
        (!versions && (bytes._tag === "large" || bytes._tag === "unshown")) ? null : (
          <Button
            size="sm"
            variant="outline"
            aria-label={m(AVALON_FILES.download)}
            onClick={() => void download(props, open, m(AVALON_FILES.openFailed))}
          >
            <DownloadIcon />
            <span className="hidden @3xl:inline">{m(AVALON_FILES.download)}</span>
          </Button>
        )}
        {props.onClose === undefined ? null : (
          <Button size="icon-sm" variant="ghost" aria-label={gt`Close`} onClick={props.onClose}>
            <XIcon />
          </Button>
        )}
      </div>
      <AvalonFileSendDialog
        environmentId={props.environmentId}
        orgId={props.orgId}
        item={sending ? item : null}
        onClose={() => setSending(false)}
      />
      {item.untrusted === true ? (
        <p className="border-b border-border/60 px-4 py-1.5 text-xs text-muted-foreground">
          {m(AVALON_FILES.fromOutsideNote)}
          {item.afterReading === undefined
            ? null
            : ` ${m(AVALON_FILES.savedAfterReading(item.afterReading))}`}
        </p>
      ) : null}
      {versions ? (
        <AvalonFileVersionsPanel
          {...props}
          fixed={item.bySpace === true}
          onClose={() => setVersions(false)}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{shown}</div>
      )}
    </div>
  );
}

/** A file's versions, newest first, each with who saved it; any earlier one can come back. */
export function AvalonFileVersionsPanel(
  props: AvalonWorkTarget & {
    readonly fileId: AvalonFileId;
    readonly directory: AvalonWorkDirectory;
    /** Changed where a Space's record holds it, not here. */
    readonly fixed?: boolean;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const result = useAvalonFileLines(props, props.fileId);
  const lines = Option.getOrNull(AsyncResult.value(result));
  const changes = useAvalonFilesChanges(props, m);
  const now = new Date(useNowMinuteMs());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const refresh = () =>
    appAtomRegistry.refresh(
      avalonFiles.activity({
        environmentId: props.environmentId,
        input: { orgId: props.orgId, fileId: props.fileId, limit: 50 },
      }),
    );
  let body: ReactNode;
  if (lines === null) {
    body = AsyncResult.isFailure(result) ? (
      <AvalonLoadFailed
        what={m(AVALON_FILES.historyFailed)}
        cause={result.cause}
        onRetry={refresh}
      />
    ) : (
      <div className="flex justify-center p-4" role="status">
        <Spinner className="size-4" />
      </div>
    );
  } else {
    const versions = avalonFileVersions(lines.changes, props.directory.names, now, m);
    body =
      versions.length < 2 ? (
        <>
          {versions.map((one) => (
            <VersionRow key={one.id} version={one} />
          ))}
          <p className="px-2 py-2 text-xs text-muted-foreground">{m(AVALON_FILES.historyEmpty)}</p>
        </>
      ) : (
        versions.map((one) => (
          <VersionRow
            key={one.id}
            version={one}
            action={
              one.gone ? (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {m(AVALON_FILES.versionGone)}
                </span>
              ) : one.bringBack === null || !changes.canChange || props.fixed ? null : (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  aria-busy={busy}
                  aria-label={`${m(AVALON_FILES.bringBack)}: ${one.who}, ${one.when}`}
                  onClick={async () => {
                    const version = one.bringBack;
                    if (version === null) return;
                    setBusy(true);
                    setProblem(null);
                    const outcome = await changes.bringBack(props.fileId, version);
                    setBusy(false);
                    if (outcome._tag === "done")
                      toastManager.add({ type: "success", title: m(AVALON_FILES.broughtBack) });
                    else setProblem(outcome.text);
                  }}
                >
                  {m(AVALON_FILES.bringBack)}
                </Button>
              )
            }
          />
        ))
      );
  }
  return (
    <section
      aria-label={m(AVALON_FILES.history)}
      className="mx-auto flex w-full max-w-3xl flex-col gap-2 overflow-y-auto p-4"
    >
      <div className="flex items-start justify-between gap-2 px-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-sm font-medium text-foreground">{m(AVALON_FILES.history)}</h3>
          <p className="text-xs text-muted-foreground">{m(AVALON_FILES.historyDetail)}</p>
        </div>
        <Button size="xs" variant="ghost" onClick={props.onClose}>
          <T>Done</T>
        </Button>
      </div>
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription role="alert">{problem}</AlertDescription>
        </Alert>
      )}
      <ul className="flex flex-col">{body}</ul>
    </section>
  );
}

function VersionRow(props: {
  readonly version: ReturnType<typeof avalonFileVersions>[number];
  readonly action?: ReactNode;
}) {
  const m = useMessages();
  const { version } = props;
  return (
    <li className="flex items-center gap-3 border-b border-border/60 px-2 py-2">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm text-foreground">{version.who}</span>
        <span className="truncate text-xs text-muted-foreground">
          {[version.what, version.when].filter((one) => one !== "").join(" · ")}
        </span>
      </span>
      {version.current ? (
        <span className="shrink-0 text-xs text-muted-foreground">{m(AVALON_FILES.versionNow)}</span>
      ) : null}
      {props.action ?? null}
    </li>
  );
}
