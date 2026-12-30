// A phone screen has no page: a path resolves here, and the host it names is the app's own.
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
const NO_PAGE = "https://no-page.invalid/";
const NO_PAGE_ORIGIN = new URL(NO_PAGE).origin;
const INLINE = new Set(["data:", "blob:"]);
// On the phone a local file and a doc's own `kin-file:` are read on the device or through the host.
const PHONE_LOCAL = new Set(["file:", STORED_ID.file]);

function parse(address: string, base?: string): URL | null {
  try {
    return new URL(address, base);
  } catch {
    return null;
  }
}

/**
 * The address a browser or phone fetches for what an agent wrote: the URL parser itself drops
 * surrounding spaces and C0 controls, every tab and newline, and reads `\` and a missing `//`
 * after `http:`/`https:` as a host. A page reads `https:/x` on an https page as its own path; a
 * phone has no base, so it reads any address with a scheme as it stands. Null when it is none.
 */
export function avalonResolvedAddress(address: string, page: string | null): URL | null {
  return page === null ? (parse(address) ?? parse(address, NO_PAGE)) : parse(address, page);
}

/**
 * Whether showing this address would fetch it from outside the app. With a page (web, desktop)
 * anything not on the page's origin is outside, except inline `data:`/`blob:` bytes. With none
 * (phone), a path is the host's, and so are local files; any other scheme is outside. What can't
 * be read as an address counts as outside, so it never loads by itself.
 */
export function avalonLoadsFromOutside(address: string, page: string | null): boolean {
  const url = avalonResolvedAddress(address, page);
  if (url === null) return true;
  if (INLINE.has(url.protocol)) return false;
  if (page !== null) return url.origin !== new URL(page).origin;
  // A one-letter scheme is a Windows drive (`C:\\repo\\a.png`), which the host serves.
  if (PHONE_LOCAL.has(url.protocol) || url.protocol.length === 2) return false;
  return url.origin !== NO_PAGE_ORIGIN;
}

/** An address's `user:password@`, as the link keeps it: shown, so no part of it is hidden. */
export function avalonUserInfo(url: URL): string {
  if (url.username === "" && url.password === "") return "";
  return `${url.username}${url.password === "" ? "" : `:${url.password}`}@`;
}
