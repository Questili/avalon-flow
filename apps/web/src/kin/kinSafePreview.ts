/**
 * What Kin lets T3's previewer show of a file someone uploaded, decided here from a short list of
 * kinds it renders without running anything: the type the bytes are handed over with is this
 * list's, never the uploader's (which may be empty, unparseable, or HTML). Anything else that is
 * text, HTML and SVG included, is shown as its source; the rest is only downloaded.
 */
const SHOWN: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/plain",
  ".log": "text/plain",
};

/** Text kinds that must never render: shown as their source. */
const SOURCE = /^\.(html?|xhtml|svg|xml|json|ya?ml|tsv|js|mjs|ts|css)$/;

export interface KinSafePreview {
  /** The name the previewer sees: its extension picks a kind from the list above. */
  readonly name: string;
  readonly mimeType: string;
}

export function kinSafePreview(file: {
  readonly name: string;
  readonly mimeType: string;
}): KinSafePreview {
  const dot = file.name.lastIndexOf(".");
  const extension = dot < 0 ? "" : file.name.slice(dot).toLowerCase();
  const shown = SHOWN[extension];
  if (shown !== undefined) return { name: file.name, mimeType: shown };
  const mime = file.mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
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
export const kinSafeBlob = (blob: Blob, mimeType: KinSafePreview["mimeType"]) =>
  new Blob([blob], { type: mimeType });
