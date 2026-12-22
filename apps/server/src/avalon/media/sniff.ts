export type SniffedMediaCategory = "image" | "video" | "audio";

export type SniffedMedia = {
  readonly category: SniffedMediaCategory;
  readonly mimeType: string;
  readonly ext: string;
};

/** How many leading bytes are buffered before deciding the media type from magic bytes. */
export const OUTSIDE_MEDIA_SNIFF_BYTES = 4096;

const asciiAt = (bytes: Uint8Array, offset: number, text: string): boolean => {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
};

const readUint32BE = (bytes: Uint8Array, offset: number): number =>
  (((bytes[offset]! << 24) >>> 0) |
    (bytes[offset + 1]! << 16) |
    (bytes[offset + 2]! << 8) |
    bytes[offset + 3]!) >>>
  0;

const readUint32LE = (bytes: Uint8Array, offset: number): number =>
  (bytes[offset]! |
    (bytes[offset + 1]! << 8) |
    (bytes[offset + 2]! << 16) |
    (bytes[offset + 3]! << 24)) >>>
  0;

const readUint16LE = (bytes: Uint8Array, offset: number): number =>
  bytes[offset]! | (bytes[offset + 1]! << 8);

const fourCcAt = (bytes: Uint8Array, offset: number): string =>
  String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!);

const AVIF_BRANDS = new Set(["avif", "avis"]);
const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx"]);
const HEIF_BRANDS = new Set(["mif1", "msf1", "heif"]);
const AUDIO_MP4_BRANDS = new Set(["M4A ", "M4B ", "M4P "]);
const VIDEO_MP4_BRANDS = new Set([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "M4V ",
  "M4VH",
  "M4VP",
  "mmp4",
  "mp71",
  "dash",
  "msdh",
  "msix",
  "3gp4",
  "3gp5",
  "3gp6",
  "3gp7",
  "3g2a",
  "3g2b",
]);

const sniffIsoBmff = (bytes: Uint8Array): SniffedMedia | null => {
  if (bytes.length < 12 || !asciiAt(bytes, 4, "ftyp")) return null;
  const boxSize = readUint32BE(bytes, 0);
  if (boxSize < 12 && boxSize !== 0) return null;
  const major = fourCcAt(bytes, 8);
  const limit = boxSize === 0 ? bytes.length : Math.min(bytes.length, boxSize);
  const brands: Array<string> = [major];
  for (let offset = 16; offset + 4 <= limit; offset += 4) {
    brands.push(fourCcAt(bytes, offset));
  }
  if (brands.some((brand) => AVIF_BRANDS.has(brand))) {
    return { category: "image", mimeType: "image/avif", ext: "avif" };
  }
  if (brands.some((brand) => HEIC_BRANDS.has(brand))) {
    return { category: "image", mimeType: "image/heic", ext: "heic" };
  }
  if (brands.some((brand) => HEIF_BRANDS.has(brand))) {
    return { category: "image", mimeType: "image/heif", ext: "heif" };
  }
  if (AUDIO_MP4_BRANDS.has(major)) {
    return { category: "audio", mimeType: "audio/mp4", ext: "m4a" };
  }
  if (major === "qt  ") {
    return { category: "video", mimeType: "video/quicktime", ext: "mov" };
  }
  if (brands.some((brand) => VIDEO_MP4_BRANDS.has(brand))) {
    return { category: "video", mimeType: "video/mp4", ext: "mp4" };
  }
  return null;
};

const indexOfAscii = (bytes: Uint8Array, needle: string, limit: number): number => {
  const max = Math.min(bytes.length, limit) - needle.length;
  for (let i = 0; i <= max; i += 1) {
    if (asciiAt(bytes, i, needle)) return i;
  }
  return -1;
};

const sniffEbml = (bytes: Uint8Array): SniffedMedia | null => {
  if (
    bytes.length < 4 ||
    bytes[0] !== 0x1a ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0xdf ||
    bytes[3] !== 0xa3
  ) {
    return null;
  }
  if (indexOfAscii(bytes, "matroska", 128) >= 0) {
    return { category: "video", mimeType: "video/x-matroska", ext: "mkv" };
  }
  if (indexOfAscii(bytes, "webm", 128) >= 0) {
    return { category: "video", mimeType: "video/webm", ext: "webm" };
  }
  return { category: "video", mimeType: "video/webm", ext: "webm" };
};

const sniffOgg = (bytes: Uint8Array): SniffedMedia | null => {
  if (bytes.length < 4 || !asciiAt(bytes, 0, "OggS")) return null;
  if (indexOfAscii(bytes, "\x80theora", 128) >= 0) {
    return { category: "video", mimeType: "video/ogg", ext: "ogv" };
  }
  return { category: "audio", mimeType: "audio/ogg", ext: "ogg" };
};

const sniffSvg = (bytes: Uint8Array): SniffedMedia | null => {
  if (bytes.length < 4) return null;
  const sample =
    bytes.length > OUTSIDE_MEDIA_SNIFF_BYTES ? bytes.subarray(0, OUTSIDE_MEDIA_SNIFF_BYTES) : bytes;
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) return null;
  }
  let text = new TextDecoder("utf-8", { fatal: false }).decode(sample);
  if (text.startsWith("\uFEFF")) text = text.slice(1);
  // Skip leading whitespace, XML declarations, comments, and simple DOCTYPE svg prologues.
  for (let step = 0; step < 32; step += 1) {
    text = text.trimStart();
    if (text.startsWith("<?xml")) {
      const end = text.indexOf("?>");
      if (end < 0) return null;
      text = text.slice(end + 2);
      continue;
    }
    if (text.startsWith("<!--")) {
      const end = text.indexOf("-->");
      if (end < 0) return null;
      text = text.slice(end + 3);
      continue;
    }
    if (/^<!DOCTYPE\s+svg\b/i.test(text)) {
      if (/<!ENTITY\b/i.test(text)) return null;
      const end = text.indexOf(">");
      if (end < 0) return null;
      text = text.slice(end + 1);
      continue;
    }
    break;
  }
  if (/^<svg(?:[\s>/]|$)/i.test(text)) {
    return { category: "image", mimeType: "image/svg+xml", ext: "svg" };
  }
  return null;
};

const BMP_HEADER_SIZES = new Set([12, 40, 52, 56, 108, 124]);

/**
 * Sniffs picture, video, or audio MIME type purely from leading magic bytes.
 * Never trusts remote `Content-Type` headers or URL extensions. Returns `null` for non-media.
 */
export function sniffOutsideMedia(bytes: Uint8Array): SniffedMedia | null {
  if (bytes.length === 0) return null;

  // PNG
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { category: "image", mimeType: "image/png", ext: "png" };
  }

  // JPEG
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { category: "image", mimeType: "image/jpeg", ext: "jpg" };
  }

  // GIF
  if (asciiAt(bytes, 0, "GIF87a") || asciiAt(bytes, 0, "GIF89a")) {
    return { category: "image", mimeType: "image/gif", ext: "gif" };
  }

  // RIFF containers: WebP, WAV, AVI
  if (bytes.length >= 12 && asciiAt(bytes, 0, "RIFF")) {
    if (asciiAt(bytes, 8, "WEBP")) {
      return { category: "image", mimeType: "image/webp", ext: "webp" };
    }
    if (asciiAt(bytes, 8, "WAVE")) {
      return { category: "audio", mimeType: "audio/wav", ext: "wav" };
    }
    if (asciiAt(bytes, 8, "AVI ")) {
      return { category: "video", mimeType: "video/x-msvideo", ext: "avi" };
    }
  }

  // ICO / CUR (favicons)
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    (bytes[2] === 0x01 || bytes[2] === 0x02) &&
    bytes[3] === 0x00 &&
    readUint16LE(bytes, 4) >= 1
  ) {
    return { category: "image", mimeType: "image/x-icon", ext: "ico" };
  }

  // ISO BMFF (AVIF, HEIC, HEIF, MP4, MOV, M4A)
  const bmff = sniffIsoBmff(bytes);
  if (bmff !== null) return bmff;

  // WebM / Matroska
  const ebml = sniffEbml(bytes);
  if (ebml !== null) return ebml;

  // Ogg (Theora video / Opus, Vorbis, FLAC audio)
  const ogg = sniffOgg(bytes);
  if (ogg !== null) return ogg;

  // TIFF
  if (
    bytes.length >= 4 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
  ) {
    return { category: "image", mimeType: "image/tiff", ext: "tiff" };
  }

  // BMP (require valid DIB header size so plain text starting with "BM" never matches)
  if (
    bytes.length >= 26 &&
    bytes[0] === 0x42 &&
    bytes[1] === 0x4d &&
    BMP_HEADER_SIZES.has(readUint32LE(bytes, 14))
  ) {
    return { category: "image", mimeType: "image/bmp", ext: "bmp" };
  }

  // FLAC
  if (asciiAt(bytes, 0, "fLaC")) {
    return { category: "audio", mimeType: "audio/flac", ext: "flac" };
  }

  // AIFF
  if (
    bytes.length >= 12 &&
    asciiAt(bytes, 0, "FORM") &&
    (asciiAt(bytes, 8, "AIFF") || asciiAt(bytes, 8, "AIFC"))
  ) {
    return { category: "audio", mimeType: "audio/aiff", ext: "aiff" };
  }

  // AMR
  if (asciiAt(bytes, 0, "#!AMR\n")) {
    return { category: "audio", mimeType: "audio/amr", ext: "amr" };
  }

  // MP3 with ID3v2 tag
  if (
    bytes.length >= 10 &&
    asciiAt(bytes, 0, "ID3") &&
    bytes[3]! < 0xff &&
    bytes[4]! < 0xff &&
    (bytes[6]! & 0x80) === 0 &&
    (bytes[7]! & 0x80) === 0 &&
    (bytes[8]! & 0x80) === 0 &&
    (bytes[9]! & 0x80) === 0
  ) {
    return { category: "audio", mimeType: "audio/mpeg", ext: "mp3" };
  }

  // Raw MPEG audio frame sync (MP3 / MP2 / MP1)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xff &&
    (bytes[1]! & 0xe0) === 0xe0 &&
    ((bytes[1]! >> 3) & 0x03) !== 1 &&
    ((bytes[1]! >> 1) & 0x03) !== 0 &&
    ((bytes[2]! >> 4) & 0x0f) !== 0x0f &&
    ((bytes[2]! >> 2) & 0x03) !== 0x03
  ) {
    return { category: "audio", mimeType: "audio/mpeg", ext: "mp3" };
  }

  // Raw ADTS AAC frame sync (layer bits === 0)
  if (bytes.length >= 7 && bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0) {
    return { category: "audio", mimeType: "audio/aac", ext: "aac" };
  }

  // SVG (XML/text picture — checked last among images)
  return sniffSvg(bytes);
}

/** Fixed ASCII-only safe filename for `Content-Disposition: inline`. */
export const safeOutsideMediaFileName = (ext: string, favicon = false): string => {
  const clean = ext.toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  return `${favicon ? "favicon" : "media"}.${clean}`;
};
