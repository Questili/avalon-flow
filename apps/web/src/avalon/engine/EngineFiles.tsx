import {
  AVALON_ENGINE_FILES,
  avalonFilesAdded,
  avalonUploadPart,
} from "@t3tools/client-runtime/avalon/engine/files";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_FILES, avalonFilesUploadRefused } from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_ENGINE_UPLOADS_MAX } from "@t3tools/contracts/avalonEngineFiles";
import { useMessages } from "gt-react";
import { PaperclipIcon, UploadIcon } from "lucide-react";
import { use, useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { releaseAttachmentUpload } from "../../lib/attachmentUploadQueue";
import { cn } from "../../lib/utils";
import { toastAvalonDone } from "../avalonUndoToast";
import { uploadAvalonFile } from "../useAvalonFiles";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { DraftPickerContext } from "./build/draftPickerContext";
import { EngineFilePick } from "./EngineFilePick";
import { EngineFileRow } from "./EngineFileRow";

/**
 * What a paste or a drop beside every file field does: it goes to the only one there is, or the
 * first of several says to put it on the right one.
 */
export type EngineFileStray = "takes" | "says" | "leaves";
export const engineFileStray = (at: number, of: number): EngineFileStray =>
  of === 1 ? "takes" : at === 0 ? "says" : "leaves";

/** Which of a form's fields have a file on its way: until none has, the form can't be saved. */
export function useEngineUploading() {
  const [names, setNames] = useState<ReadonlySet<string>>(new Set());
  return {
    uploading: names.size > 0,
    onUploading: (name: string, on: boolean) =>
      setNames((held) => {
        const next = new Set(held);
        if (on) next.add(name);
        else next.delete(name);
        return next;
      }),
  };
}

const BOX = "[data-engine-file-box]";
const filesOf = (data: DataTransfer | null) => [...(data?.files ?? [])];
const inText = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches("input, textarea, select"));

/** A field's files: shown with what they are, and added by drop, paste, upload or from Files. */
export function EngineFiles(props: {
  readonly target: AvalonWorkTarget;
  readonly label: string;
  readonly labelledBy: string;
  readonly held: ReadonlyArray<AvalonCellPart>;
  readonly many: boolean;
  readonly disabled: boolean;
  readonly stray: EngineFileStray;
  readonly describedBy?: string | undefined;
  /** Files are on their way, so a form around this waits. */
  readonly onUploading?: (uploading: boolean) => void;
  /** False when what was given couldn't be kept. */
  readonly onChange: (next: ReadonlyArray<AvalonCellPart>) => void | Promise<boolean>;
}) {
  const { held, many, target, disabled } = props;
  const m = useMessages();
  const draft = use(DraftPickerContext) !== null;
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState<"page" | "here" | null>(null);
  const [sending, setSending] = useState<ReadonlyArray<string>>([]);
  const [problem, setProblem] = useState<{
    readonly text: string;
    readonly files: ReadonlyArray<File> | null;
  } | null>(null);
  const [pictures, setPictures] = useState<ReadonlyMap<string, string>>(new Map());
  /** What this field lets go of when it closes: uploads nobody saved, and local pictures. */
  const mine = useRef({ uploads: new Set<string>(), urls: new Set<string>() });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets go of uploads no save took and of local picture URLs when the field closes
  useEffect(() => {
    const { uploads, urls } = mine.current;
    return () => {
      for (const id of uploads) releaseAttachmentUpload(id);
      for (const url of urls) URL.revokeObjectURL(url);
      uploads.clear();
      urls.clear();
    };
  }, []);

  const busy = disabled || sending.length > 0;
  const give = async (added: ReadonlyArray<AvalonCellPart>) => {
    const kept = await props.onChange(avalonFilesAdded(held, added, many));
    if (kept === false) setProblem({ text: m(AVALON_ENGINE_FILES.notAdded), files: null });
  };
  // The field may hold something else by the time an upload ends.
  const arrived = useEffectEvent(give);
  const take = async (files: ReadonlyArray<File>) => {
    if (busy || draft || files.length === 0) return;
    const refused =
      !many && files.length > 1
        ? m(AVALON_ENGINE_FILES.onlyOne)
        : files.length > AVALON_ENGINE_UPLOADS_MAX
          ? m(AVALON_ENGINE_FILES.atOnce(AVALON_ENGINE_UPLOADS_MAX))
          : avalonFilesUploadRefused(files, m);
    if (refused !== null) return setProblem({ text: refused, files: null });
    setProblem(null);
    setSending(files.map((file) => file.name));
    props.onUploading?.(true);
    const parts = await Promise.all(
      files.map(async (file) => {
        const part = avalonUploadPart(
          await uploadAvalonFile(
            target.environmentId,
            file,
            mine.current.uploads,
            m(AVALON_FILES.uploadFailed),
          ),
        );
        if (/^image\/(?:png|jpeg|gif|webp|avif)$/.test(file.type) && part.id !== null) {
          const url = URL.createObjectURL(file);
          mine.current.urls.add(url);
          const { id } = part;
          setPictures((now) => new Map(now).set(id, url));
        }
        return part;
      }),
    ).catch(() => null);
    if (parts === null) setProblem({ text: m(AVALON_FILES.uploadFailed), files });
    else await arrived(parts);
    setSending([]);
    props.onUploading?.(false);
  };

  /** Beside every file field, and in the same dialog or page as this one. */
  const strays = (target: EventTarget | null) => {
    const at = target instanceof Element ? target : null;
    if (at?.closest(BOX)) return box.current?.contains(at) === true ? "mine" : "other";
    return at?.closest("[role=dialog]") === box.current?.closest("[role=dialog]")
      ? "page"
      : "other";
  };
  const stray = (files: ReadonlyArray<File>) => {
    if (props.stray === "takes") void take(files);
    if (props.stray === "says") toastAvalonDone("", m(AVALON_ENGINE_FILES.elsewhere));
  };
  const pasted = useEffectEvent((event: ClipboardEvent) => {
    const files = filesOf(event.clipboardData);
    if (event.defaultPrevented || busy || draft || files.length === 0) return;
    // Text copied with a picture of itself is meant as text where text is typed.
    if (inText(event.target) && event.clipboardData?.types.includes("text/plain")) return;
    const where = strays(event.target);
    if (where === "other") return;
    event.preventDefault();
    if (where === "mine") void take(files);
    else stray(files);
  });
  const dragged = useEffectEvent((event: DragEvent) => {
    if (busy || draft || !event.dataTransfer?.types.includes("Files")) return;
    const where = strays(event.target);
    if (where === "other") return setOver(null);
    // Otherwise a file let go beside the field opens in place of the page.
    event.preventDefault();
    setOver(where === "mine" ? "here" : "page");
  });
  const dropped = useEffectEvent((event: DragEvent) => {
    setOver(null);
    const files = filesOf(event.dataTransfer);
    if (event.defaultPrevented || busy || draft || files.length === 0) return;
    const where = strays(event.target);
    if (where === "other") return;
    event.preventDefault();
    if (where === "mine") void take(files);
    else stray(files);
  });
  const left = useEffectEvent((event: DragEvent) => {
    if (event.relatedTarget === null) setOver(null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a file pasted or let go anywhere on the record belongs to its file field, so the window listens while the field is shown
  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    window.addEventListener("paste", (event) => pasted(event), { signal });
    window.addEventListener("dragover", (event) => dragged(event), { signal });
    window.addEventListener("dragleave", (event) => left(event), { signal });
    window.addEventListener("drop", (event) => dropped(event), { signal });
    return () => stop.abort();
  }, []);

  const full = !many && held.length > 0;
  return (
    <div
      ref={box}
      role="group"
      aria-labelledby={props.labelledBy}
      aria-describedby={props.describedBy}
      data-engine-file-box
      className={cn(
        "-m-1 flex w-[calc(100%+0.5rem)] min-w-0 flex-col gap-1 rounded-lg border border-dashed border-transparent p-1 transition-colors motion-reduce:transition-none",
        over !== null && "border-primary/60",
        over === "here" && "bg-primary/5",
      )}
    >
      {held.length === 0 ? null : (
        <ul className="flex min-w-0 flex-col">
          {held.map((part) => (
            <EngineFileRow
              key={part.id ?? part.text}
              target={target}
              part={part}
              local={part.id === null ? undefined : pictures.get(part.id)}
              disabled={busy}
              sample={draft}
              onTakeOff={() => void props.onChange(held.filter((one) => one !== part))}
            />
          ))}
        </ul>
      )}
      {sending.length === 0 ? null : (
        <p
          role="status"
          className="flex min-h-9 min-w-0 items-center gap-2 text-sm text-muted-foreground"
        >
          <Spinner className="size-4 shrink-0" />
          <span className="truncate">
            {sending.length === 1 ? sending[0] : m(AVALON_ENGINE_FILES.uploading(sending.length))}
          </span>
        </p>
      )}
      {problem === null ? null : (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-destructive-foreground">{problem.text}</span>
          {problem.files === null ? null : (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => void take(problem.files ?? [])}
            >
              {m(AVALON_RETRY)}
            </Button>
          )}
        </p>
      )}
      {draft ? (
        full ? null : (
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="self-start"
            disabled={busy}
            onClick={() =>
              void give([
                { id: `sample-${held.length + 1}`, text: m(AVALON_ENGINE_FILES.sampleName) },
              ])
            }
          >
            <PaperclipIcon />
            {m(AVALON_ENGINE_FILES.sample)}
          </Button>
        )
      ) : (
        <div className="relative flex min-h-9 flex-wrap items-center gap-1.5">
          {over === null ? null : (
            <span className="pointer-events-none absolute inset-0 z-1 flex items-center bg-background text-xs text-foreground">
              {m(full ? AVALON_ENGINE_FILES.dropReplaces : AVALON_ENGINE_FILES.drop)}
            </span>
          )}
          <input
            ref={input}
            type="file"
            multiple={many}
            className="sr-only"
            tabIndex={-1}
            aria-label={props.label}
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void take(files);
            }}
          />
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <UploadIcon />
            {m(full ? AVALON_ENGINE_FILES.replace : AVALON_ENGINE_FILES.upload)}
          </Button>
          <EngineFilePick
            target={target}
            held={held}
            disabled={busy}
            onPick={(part) => void give([part])}
          />
        </div>
      )}
    </div>
  );
}
