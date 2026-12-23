/**
 * The kinds Avalon lets T3's previewer show, typed by this list, never by the uploader. Images and
 * video match the outside-media route (`server/src/avalon/media/sniff.ts`); an SVG is drawn from a
 * `data:` URL, where nothing runs. Other text, HTML included, shows as source; the rest downloads.
 */
const SHOWN: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/plain",
  ".log": "text/plain",
};

/** Text kinds that must never render: shown as their source. */
const SOURCE = /^\.(html?|xhtml|xml|json|ya?ml|tsv|js|mjs|ts|css)$/;

export interface AvalonSafePreview {
  /** The name the previewer sees: its extension picks a kind from the list above. */
  readonly name: string;
  readonly mimeType: string;
}

export function avalonSafePreview(file: {
  readonly name: string;
  readonly mimeType: string;
}): AvalonSafePreview {
  const dot = file.name.lastIndexOf(".");
  const extension = dot < 0 ? "" : file.name.slice(dot).toLowerCase();
  const shown = SHOWN[extension];
  if (shown !== undefined) return { name: file.name, mimeType: shown };
  const mime = file.mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  // A name with no kind of its own: an image or video type from the list stands.
  if (extension === "" && /^(image|video)\//.test(mime) && Object.values(SHOWN).includes(mime))
    return { name: file.name, mimeType: mime };
  if (
    SOURCE.test(extension) ||
    mime.startsWith("text/") ||
    mime.endsWith("/xml") ||
    mime.endsWith("+xml") ||
    mime === "application/json"
  )
    return { name: `${file.name}.txt`, mimeType: "text/plain" };
  return { name: `${file.name}.bin`, mimeType: "application/octet-stream" };
}

/** The bytes as the previewer may hold them: typed by the list above, never by the uploader. */
export const avalonSafeBlob = (blob: Blob, mimeType: AvalonSafePreview["mimeType"]) =>
  new Blob([blob], { type: mimeType });
