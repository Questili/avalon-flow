import type { AvalonFileIcon } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  FileAudioIcon,
  FileIcon,
  FileImageIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileTypeIcon,
  FileVideoIcon,
  FolderIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { observeIntersection } from "../lib/observeIntersection";
import { cn } from "../lib/utils";
import { avalonFileDownloadUrl } from "./avalonFileDownload";
import { avalonSafeBlob, avalonSafePreview } from "./avalonSafePreview";

/** Each kind's drawing and colour. The row says the kind in words too. */
const LOOK: Record<AvalonFileIcon, { readonly icon: typeof FileIcon; readonly tone: string }> = {
  folder: { icon: FolderIcon, tone: "bg-primary/10 text-primary [&>svg]:fill-primary/20" },
  doc: {
    icon: FileTextIcon,
    tone: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-300",
  },
  pdf: { icon: FileTypeIcon, tone: "bg-rose-500/10 text-rose-600 dark:text-rose-400" },
  sheet: {
    icon: FileSpreadsheetIcon,
    tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  image: { icon: FileImageIcon, tone: "bg-sky-500/10 text-sky-600 dark:text-sky-400" },
  audio: { icon: FileAudioIcon, tone: "bg-violet-500/10 text-violet-600 dark:text-violet-400" },
  video: { icon: FileVideoIcon, tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  file: { icon: FileIcon, tone: "bg-foreground/[0.05] text-muted-foreground" },
};

const SIZE = {
  row: "size-8 rounded-md [&>svg]:size-4",
  record: "size-9 rounded-md [&>svg]:size-4",
  tile: "size-16 rounded-lg [&>svg]:size-8",
} as const;

/** A file at a glance: a picture itself, anything else its kind. The name beside it says the rest. */
export function AvalonFileMark(props: {
  readonly icon: AvalonFileIcon;
  readonly size: keyof typeof SIZE;
  /** A picture's small tile on the host (`avalonFileTilePath`), read once the row is in view. */
  readonly tile?: {
    readonly environmentId: EnvironmentId;
    readonly path: string;
    readonly name: string;
    readonly mimeType: string | undefined;
  } | null;
  /** This device's own copy of a picture just added. */
  readonly local?: string | undefined;
}) {
  const { tile = null } = props;
  const { icon: Icon, tone } = LOOK[props.icon];
  const [inView, setInView] = useState(false);
  const loaded = useTile(inView ? tile : null);
  const src = props.local ?? loaded.src;
  return (
    <span
      aria-hidden
      ref={
        tile === null || inView
          ? undefined
          : (node) => {
              if (node === null) return;
              return observeIntersection(node, (entry) => {
                if (entry.isIntersecting) setInView(true);
              });
            }
      }
      className={cn("flex shrink-0 items-center justify-center", SIZE[props.size], tone)}
    >
      {src === null ? (
        <Icon />
      ) : (
        <img
          src={src}
          alt=""
          decoding="async"
          onError={loaded.drop}
          className="size-full rounded-[inherit] object-cover"
        />
      )}
    </span>
  );
}

/** The tile's bytes, read on this person's own session: the host serves a file only as a download. */
function useTile(tile: NonNullable<Parameters<typeof AvalonFileMark>[0]["tile"]> | null) {
  const environmentId = tile?.environmentId ?? null;
  const path = tile?.path ?? null;
  const type =
    tile === null
      ? ""
      : avalonSafePreview({ name: tile.name, mimeType: tile.mimeType ?? "" }).mimeType;
  const [src, setSrc] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the tile's bytes from the host while the row is shown, and frees its URL
  useEffect(() => {
    if (environmentId === null || path === null) return;
    const stop = new AbortController();
    let made: string | null = null;
    void (async () => {
      const link = await avalonFileDownloadUrl(environmentId, path);
      if (link === null || stop.signal.aborted) return;
      const answer = await fetch(link, { credentials: "include", signal: stop.signal });
      if (!answer.ok) return;
      const blob = await answer.blob();
      if (stop.signal.aborted) return;
      made = URL.createObjectURL(avalonSafeBlob(blob, type));
      setSrc(made);
    })().catch(() => undefined);
    return () => {
      stop.abort();
      setSrc(null);
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [environmentId, path, type]);
  return { src, drop: () => setSrc(null) };
}
