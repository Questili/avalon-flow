import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Own-server route that fetches and serves outside pictures, video, audio, and site icons. */
export const AVALON_OUTSIDE_MEDIA_ROUTE = "/api/avalon/outside-media";

/**
 * Whether the client loads an outside media address automatically through our server (`auto`)
 * or keeps it behind a one-tap load control (`tap`) because an agent composed the address in a
 * turn that had read outside content. A tap asks `avalon.media.issueUrl` for the address, then loads
 * the url it returns (our server, never directly); the server fetches a `tap` address only then.
 */
export const AvalonOutsideMediaLoad = Schema.Literals(["auto", "tap"]);
export type AvalonOutsideMediaLoad = typeof AvalonOutsideMediaLoad.Type;

export const AvalonOutsideMediaKind = Schema.Literals(["media", "favicon"]);
export type AvalonOutsideMediaKind = typeof AvalonOutsideMediaKind.Type;

/**
 * One outside picture, video, audio, or link site icon in a message, decided by the server for
 * this viewer. Clients render `url` when `load === "auto"`; a `tap` item carries no `url`, and its
 * one-tap control asks `avalon.media.issueUrl` with `tapped` for one.
 */
export const AvalonOutsideMediaItem = Schema.Struct({
  /** Canonical outside address (without fragment) as referenced in the message, or the site icon URL. */
  address: TrimmedNonEmptyString,
  /** Relative own-server path under `AVALON_OUTSIDE_MEDIA_ROUTE`, signed for this viewer's session; `auto` only. */
  url: Schema.optionalKey(TrimmedNonEmptyString),
  /** `"auto"` to load inline immediately; `"tap"` to wait for a person's tap before asking for a url. */
  load: AvalonOutsideMediaLoad,
  /** `"media"` for images, video, and audio; `"favicon"` for a link's site icon. */
  kind: AvalonOutsideMediaKind,
  /** Lowercase link hostname when `kind === "favicon"`, for host-keyed lookup in link renderers. */
  host: Schema.optionalKey(TrimmedNonEmptyString),
});
export type AvalonOutsideMediaItem = typeof AvalonOutsideMediaItem.Type;

/**
 * Normalizes an outside `https:`/`http:` (or protocol-relative `//`) address by resolving `//`
 * to `https://`, lowercasing scheme/host via `URL`, and stripping any `#fragment`.
 */
export function avalonNormalizeOutsideMediaAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const candidate = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    parsed.hash = "";
    return parsed.href;
  } catch {
    return null;
  }
}

const addressLookupKey = (canonical: string): string => {
  try {
    const parsed = new URL(canonical);
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.href;
  } catch {
    return canonical;
  }
};

/** Looks up the server's decision for a media `src` in `message.outsideMedia`. */
export function avalonLookupOutsideMedia(
  items: ReadonlyArray<AvalonOutsideMediaItem> | undefined,
  rawAddress: string,
): AvalonOutsideMediaItem | undefined {
  if (items === undefined || items.length === 0) return undefined;
  const normalized = avalonNormalizeOutsideMediaAddress(rawAddress);
  if (normalized === null) return undefined;
  const exact = items.find((item) => item.kind === "media" && item.address === normalized);
  if (exact !== undefined) return exact;
  const key = addressLookupKey(normalized);
  return items.find((item) => item.kind === "media" && addressLookupKey(item.address) === key);
}

/** Looks up the server's decision for a link's site icon by hostname in `message.outsideMedia`. */
export function avalonLookupOutsideFavicon(
  items: ReadonlyArray<AvalonOutsideMediaItem> | undefined,
  host: string,
): AvalonOutsideMediaItem | undefined {
  if (items === undefined || items.length === 0) return undefined;
  const normalized = host.trim().toLowerCase().replace(/\.+$/u, "");
  if (normalized === "") return undefined;
  return items.find((item) => item.kind === "favicon" && item.host === normalized);
}
