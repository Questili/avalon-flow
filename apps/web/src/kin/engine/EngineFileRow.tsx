import {
  KIN_ENGINE_FILES,
  kinRecordFileLook,
  type KinRecordFileLook,
} from "@t3tools/client-runtime/kin/engine/files";
import type { KinCellPart } from "@t3tools/client-runtime/kin/engine/lookTypes";
import { KinFileId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { FileIcon, FileImageIcon, FileTextIcon, FolderIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { kinFileDownloadUrl } from "../kinFileDownload";
import { KinFileViewer } from "../KinFileViewer";
import { kinSafeBlob, kinSafePreview } from "../kinSafePreview";
import { useKinFileItem } from "../useKinFiles";
import { useKinWorkDirectory, type KinWorkTarget } from "../useKinWork";

const ICON = {
  folder: FolderIcon,
  doc: FileTextIcon,
  pdf: FileTextIcon,
  image: FileImageIcon,
  file: FileIcon,
} as const;
/** A larger picture shows its icon in the row: its bytes are read once someone opens it. */
const THUMB_MAX_BYTES = 6 * 1024 * 1024;

export function EngineFileIcon(props: { readonly icon: KinRecordFileLook["icon"] }) {
  const Icon = ICON[props.icon];
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-foreground/[0.05] text-muted-foreground">
      <Icon aria-hidden className="size-4" />
    </span>
  );
}

/** One file on a record: a picture or its kind, its name, what it is, and how to take it off. */
export function EngineFileRow(props: {
  readonly target: KinWorkTarget;
  readonly part: KinCellPart;
  /** This device's own copy of a picture just added. */
  readonly local?: string | undefined;
  readonly disabled?: boolean;
  /** Made-up records have no file behind them. */
  readonly sample?: boolean;
  readonly onTakeOff?: (() => void) | undefined;
}) {
  const { part, target } = props;
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const look = kinRecordFileLook(part, m);
  const opens = look.opens && props.sample !== true;
  const pictured =
    look.icon === "image" &&
    kinSafePreview({ name: part.text, mimeType: part.file?.mimeType ?? "" }).mimeType !==
      "image/svg+xml";
  const face =
    props.local !== undefined ? (
      <Picture src={props.local} />
    ) : pictured && opens && (part.file?.bytes ?? 0) <= THUMB_MAX_BYTES ? (
      <Thumb target={target} part={part} />
    ) : (
      <EngineFileIcon icon={look.icon} />
    );
  const words = (
    <>
      {face}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          dir="auto"
          className={cn(
            "line-clamp-2 text-sm text-foreground wrap-anywhere",
            opens && "group-hover/file:underline",
          )}
        >
          {part.text}
        </span>
        {props.sample === true ? null : (
          <span className="truncate text-xs text-muted-foreground">{look.line}</span>
        )}
      </span>
    </>
  );
  const shape = "flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 text-start";
  return (
    <li className="flex min-w-0 items-center gap-1" data-engine-file={part.id}>
      {opens ? (
        <button
          type="button"
          className={cn(
            shape,
            "group/file outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset",
          )}
          aria-label={`${m(KIN_ENGINE_FILES.open(part.text))}, ${look.line}`}
          onClick={() => setOpen(true)}
        >
          {words}
        </button>
      ) : (
        <span className={shape}>{words}</span>
      )}
      {props.onTakeOff === undefined ? null : (
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-sm"
          disabled={props.disabled}
          aria-label={m(KIN_ENGINE_FILES.takeOff(part.text))}
          onClick={props.onTakeOff}
        >
          <XIcon />
        </Button>
      )}
      {open && part.id !== null ? (
        <EngineFileDialog
          target={target}
          id={part.id}
          name={part.text}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </li>
  );
}

/** The file over the page, as Files shows it: the page underneath stays where it was. */
function EngineFileDialog(props: {
  readonly target: KinWorkTarget;
  readonly id: string;
  readonly name: string;
  readonly onClose: () => void;
}) {
  const directory = useKinWorkDirectory(props.target, true);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup
        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{props.name}</DialogTitle>
        <KinFileViewer
          {...props.target}
          fileId={KinFileId.make(props.id)}
          directory={directory}
          onBack={null}
          backLabel=""
          onClose={props.onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}

const Picture = (props: { readonly src: string }) => (
  <img
    src={props.src}
    alt=""
    decoding="async"
    className="size-9 shrink-0 rounded-md border border-border/70 object-cover"
  />
);

function Thumb(props: { readonly target: KinWorkTarget; readonly part: KinCellPart }) {
  const { target, part } = props;
  const { environmentId } = target;
  const item = Option.getOrNull(
    AsyncResult.value(useKinFileItem(target, KinFileId.make(part.id ?? ""))),
  );
  const [src, setSrc] = useState<string | null>(null);
  const url = item?.open?.url ?? null;
  const type = kinSafePreview({ name: part.text, mimeType: part.file?.mimeType ?? "" }).mimeType;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the picture's bytes on this person's own session, since the host serves a file only as a download, and frees its URL
  useEffect(() => {
    if (url === null) return;
    const stop = new AbortController();
    let made: string | null = null;
    void (async () => {
      const link = await kinFileDownloadUrl(environmentId, url);
      if (link === null || stop.signal.aborted) return;
      const answer = await fetch(link, { credentials: "include", signal: stop.signal });
      if (!answer.ok) return;
      const blob = await answer.blob();
      if (stop.signal.aborted) return;
      made = URL.createObjectURL(kinSafeBlob(blob, type));
      setSrc(made);
    })().catch(() => undefined);
    return () => {
      stop.abort();
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [environmentId, url, type]);
  return src === null ? <EngineFileIcon icon="image" /> : <Picture src={src} />;
}
