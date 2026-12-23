/**
 * The name a photo-library pick is stored under. Android's photo picker withholds the file's own
 * name and reports its media id instead ("92.png"), and with no name at all the picker's cache
 * copy is a random id: either way the file is named for when it was added, as a camera would.
 */
export function avalonPickedPhotoName(input: {
  /** What the picker reported as the file's name. */
  readonly fileName: string | null | undefined;
  readonly mimeType: string;
  readonly video: boolean;
  /** Only Android's picker reports a media id; an all-digit name elsewhere is the file's own. */
  readonly android: boolean;
  readonly now: Date;
  /** This pick's place among several made at once, from 0, so each keeps its own name. */
  readonly index: number;
  readonly words: {
    readonly photo: (when: string) => string;
    readonly video: (when: string) => string;
  };
}): string {
  const given = input.fileName?.trim() ?? "";
  if (given !== "" && !(input.android && WITHHELD_NAME.test(given))) return given;
  const extension = /\.([a-z0-9]+)$/i.exec(given)?.[1] ?? extensionOf(input.mimeType);
  const when = stamp(input.now) + (input.index > 0 ? ` (${input.index + 1})` : "");
  const base = input.video ? input.words.video(when) : input.words.photo(when);
  return extension === null ? base : `${base}.${extension}`;
}

// The media store id the Android photo picker reports in place of a name.
const WITHHELD_NAME = /^\d+(\.[a-z0-9]+)?$/i;

function extensionOf(mimeType: string): string | null {
  const subtype = /^(?:image|video)\/([a-z0-9.+-]+)$/i.exec(mimeType)?.[1]?.toLowerCase();
  if (subtype === undefined) return null;
  if (subtype === "jpeg") return "jpg";
  if (subtype === "quicktime") return "mov";
  if (subtype === "svg+xml") return "svg";
  return /^[a-z0-9]+$/.test(subtype) ? subtype : null;
}

const two = (value: number) => String(value).padStart(2, "0");

// Sortable, and free of the ":" some computers refuse in a file name.
function stamp(date: Date): string {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}.${two(date.getMinutes())}.${two(date.getSeconds())}`;
}
