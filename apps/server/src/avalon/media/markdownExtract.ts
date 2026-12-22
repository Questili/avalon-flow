import { avalonNormalizeOutsideMediaAddress } from "@t3tools/contracts";
import { isPublicFaviconHost, normalizeHostname } from "@t3tools/shared/hostClassification";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";

export type ExtractedMessageMedia = {
  /** Unique normalized outside media addresses (images, video, audio), in order of appearance. */
  readonly mediaAddresses: ReadonlyArray<string>;
  /** Unique link hostnames with the outside link URLs in the message pointing to each host. */
  readonly linkHosts: ReadonlyArray<{
    readonly host: string;
    readonly faviconUrl: string;
    readonly linkUrls: ReadonlyArray<string>;
  }>;
};

/** Cheap pre-check so plain messages without any URL or media tag skip parsing and DB reads. */
export const mayContainOutsideMedia = (body: string): boolean =>
  body.includes("://") || body.includes("//") || /<(?:img|video|audio|source|a)\b/i.test(body);

const FENCE_LINE = /^[ \t]*(`{3,}(?![^`]*`)|~{3,})/;

/** Strips fenced code blocks and inline code spans while keeping line structure. */
const stripCodeFromMarkdown = (body: string): string => {
  const lines = body.split(/\r?\n/);
  const kept: Array<string> = [];
  let fence: { readonly char: string; readonly length: number } | undefined;
  for (const line of lines) {
    if (fence !== undefined) {
      const close = FENCE_LINE.exec(line)?.[1];
      if (
        close !== undefined &&
        close[0] === fence.char &&
        close.length >= fence.length &&
        line.trim() === close
      ) {
        fence = undefined;
      }
      continue;
    }
    const open = FENCE_LINE.exec(line)?.[1];
    if (open !== undefined) {
      fence = { char: open[0]!, length: open.length };
      continue;
    }
    kept.push(line);
  }
  const text = kept.join("\n");
  // Remove inline code spans (`...`, ``...``, etc.) so code examples aren't treated as live media.
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "`") {
      let ticks = 1;
      while (i + ticks < text.length && text[i + ticks] === "`") ticks += 1;
      const delim = "`".repeat(ticks);
      const close = text.indexOf(delim, i + ticks);
      if (close >= 0) {
        out += " ";
        i = close + ticks;
        continue;
      }
      out += delim;
      i += ticks;
      continue;
    }
    out += text[i]!;
    i += 1;
  }
  return out;
};

const decodeHtmlEntities = (raw: string): string =>
  raw.includes("&")
    ? raw.replace(/&(?:amp|#38|#x26);/gi, "&").replace(/&(?:lt|gt|quot|apos|#39);/gi, (entity) => {
        switch (entity.toLowerCase()) {
          case "&lt;":
            return "<";
          case "&gt;":
            return ">";
          case "&quot;":
            return '"';
          default:
            return "'";
        }
      })
    : raw;

const stripTrailingPunct = (raw: string): string => {
  let value = raw;
  for (let step = 0; step < raw.length; step += 1) {
    const trimmed = value.replace(/[.,;:!?'"`”’»>*]+$/, "");
    if (trimmed !== value) {
      value = trimmed;
      continue;
    }
    let changed = false;
    for (const [close, open] of [
      [")", "("],
      ["]", "["],
      ["}", "{"],
    ] as const) {
      if (value.endsWith(close)) {
        let opens = 0;
        let closes = 0;
        for (let i = 0; i < value.length; i += 1) {
          if (value[i] === open) opens += 1;
          else if (value[i] === close) closes += 1;
        }
        if (closes > opens) {
          value = value.slice(0, -1);
          changed = true;
          break;
        }
      }
    }
    if (!changed) return value;
  }
  return value;
};

/** Parses a CommonMark link/image destination starting at `start` (right after `(`). */
const readInlineDestination = (
  text: string,
  start: number,
): { readonly destination: string; readonly end: number } | null => {
  let i = start;
  while (i < text.length && (text[i] === " " || text[i] === "\t" || text[i] === "\n")) i += 1;
  if (i >= text.length) return null;
  if (text[i] === "<") {
    const close = text.indexOf(">", i + 1);
    if (close < 0) return null;
    const dest = text.slice(i + 1, close).trim();
    let end = close + 1;
    while (end < text.length && text[end] !== ")") {
      if (text[end] === "\n") return null;
      end += 1;
    }
    return end < text.length && text[end] === ")" ? { destination: dest, end: end + 1 } : null;
  }
  const destStart = i;
  let depth = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ")") {
      if (depth === 0) return { destination: text.slice(destStart, i).trim(), end: i + 1 };
      depth -= 1;
      i += 1;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\n") {
      const dest = text.slice(destStart, i).trim();
      let end = i;
      while (end < text.length && text[end] !== ")") end += 1;
      return end < text.length && text[end] === ")" ? { destination: dest, end: end + 1 } : null;
    }
    i += 1;
  }
  return null;
};

const REF_DEF_LINE = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*(?:<([^>\n]+)>|([^\s]+))/gm;
// A quoted attribute may hold `>`; `data-src` is not `src`.
const HTML_TAG = /<(img|video|audio|source|a)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const HTML_ATTR =
  /(?<![\w-])(src|srcset|poster|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const ANGLE_AUTOLINK = /<(https?:\/\/[^\s<>]+)>/gi;
const BARE_URL = /(?:^|[\s([<"'`“‘«*_~])(https?:\/\/[^\s<>'"`“”‘’»]+)/gi;

const collectSrcsetUrls = (raw: string): ReadonlyArray<string> =>
  raw
    .split(",")
    .map((candidate) => candidate.trim().split(/\s+/, 1)[0] ?? "")
    .filter((url) => url.length > 0);

/**
 * Extracts outside media addresses (`img`/`video`/`audio`/`source`/markdown images) and link
 * hostnames (for site icons) from a Markdown message body, ignoring fenced and inline code.
 */
export function extractMessageOutsideMedia(body: string): ExtractedMessageMedia {
  if (!mayContainOutsideMedia(body)) {
    return { mediaAddresses: [], linkHosts: [] };
  }
  const text = stripCodeFromMarkdown(body);
  const mediaSet = new Set<string>();
  const linkByHost = new Map<string, Set<string>>();

  const addMedia = (raw: string) => {
    const normalized = avalonNormalizeOutsideMediaAddress(decodeHtmlEntities(raw));
    if (normalized !== null) mediaSet.add(normalized);
  };

  const addLink = (raw: string) => {
    const normalized = avalonNormalizeOutsideMediaAddress(decodeHtmlEntities(raw));
    if (normalized === null) return;
    const url = new URL(normalized);
    // A link to a picture, video or audio file opens in the app's viewer, so it is media too.
    if (mediaKindFromPath(url.pathname) !== null) mediaSet.add(normalized);
    const host = normalizeHostname(url.hostname);
    if (host === "" || !isPublicFaviconHost(host)) return;
    let urls = linkByHost.get(host);
    if (urls === undefined) {
      urls = new Set<string>();
      linkByHost.set(host, urls);
    }
    urls.add(normalized);
  };

  // Reference definitions: `[label]: url`
  const refDefs = new Map<string, string>();
  for (const match of text.matchAll(REF_DEF_LINE)) {
    const label = match[1]?.trim().toLowerCase();
    const dest = (match[2] ?? match[3] ?? "").trim();
    if (label && dest) refDefs.set(label, dest);
  }

  // Scan markdown images `![...](...)` / `![...][ref]` and links `[...](...)` / `[...][ref]`.
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\" && i + 1 < text.length) {
      i += 1;
      continue;
    }
    const isImage = text[i] === "!" && text[i + 1] === "[";
    const isLink = !isImage && text[i] === "[";
    if (!isImage && !isLink) continue;
    const bracketStart = isImage ? i + 1 : i;
    let depth = 1;
    let j = bracketStart + 1;
    while (j < text.length && depth > 0) {
      if (text[j] === "\\" && j + 1 < text.length) {
        j += 2;
        continue;
      }
      if (text[j] === "[") depth += 1;
      else if (text[j] === "]") depth -= 1;
      j += 1;
    }
    if (depth !== 0) continue;
    const label = text.slice(bracketStart + 1, j - 1);
    if (text[j] === "(") {
      const parsed = readInlineDestination(text, j + 1);
      if (parsed !== null) {
        if (isImage) addMedia(parsed.destination);
        else addLink(parsed.destination);
      }
    } else if (text[j] === "[") {
      const closeRef = text.indexOf("]", j + 1);
      if (closeRef >= 0) {
        const refKey = (text.slice(j + 1, closeRef).trim() || label.trim()).toLowerCase();
        const dest = refDefs.get(refKey);
        if (dest !== undefined) {
          if (isImage) addMedia(dest);
          else addLink(dest);
        }
      }
    } else if (isImage) {
      const dest = refDefs.get(label.trim().toLowerCase());
      if (dest !== undefined) addMedia(dest);
    }
  }

  // HTML media and link tags.
  for (const match of text.matchAll(HTML_TAG)) {
    const tag = match[1]!.toLowerCase();
    const attrs = match[2] ?? "";
    for (const attrMatch of attrs.matchAll(HTML_ATTR)) {
      const name = attrMatch[1]!.toLowerCase();
      const value = (attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "").trim();
      if (value === "") continue;
      if (tag === "a" && name === "href") {
        addLink(value);
      } else if (
        (tag === "img" || tag === "video" || tag === "audio" || tag === "source") &&
        (name === "src" || name === "poster")
      ) {
        addMedia(value);
      } else if ((tag === "img" || tag === "source") && name === "srcset") {
        for (const candidate of collectSrcsetUrls(value)) addMedia(candidate);
      }
    }
  }

  // Angle-bracket autolinks `<https://...>` and bare GFM autolinks.
  for (const match of text.matchAll(ANGLE_AUTOLINK)) {
    addLink(match[1]!);
  }
  for (const match of text.matchAll(BARE_URL)) {
    const candidate = stripTrailingPunct(match[1]!);
    const normalized = avalonNormalizeOutsideMediaAddress(candidate);
    // Avoid creating a favicon entry for an address that is already an embedded media URL unless
    // it also appeared as an explicit link above.
    if (normalized !== null && !mediaSet.has(normalized)) {
      addLink(normalized);
    }
  }

  return {
    mediaAddresses: [...mediaSet],
    linkHosts: [...linkByHost.entries()].map(([host, urls]) => ({
      host,
      faviconUrl: `https://${host}/favicon.ico`,
      linkUrls: [...urls],
    })),
  };
}
