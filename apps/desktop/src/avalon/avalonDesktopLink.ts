import {
  inspectAvalonJoinLink,
  avalonJoinWrapperParam,
  avalonLinkCandidates,
} from "@t3tools/shared/avalonJoinLink";
import { readHashParams } from "@t3tools/shared/remote";

import { isAppPageOrigin, isAppScheme } from "./appPage.ts";

export type AvalonDesktopLink =
  | { readonly _tag: "Link"; readonly url: string; readonly origin: string }
  | { readonly _tag: "NotALink" }
  | { readonly _tag: "Insecure" }
  | { readonly _tag: "Ambiguous" };

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const PAIR_PATH = "/pair";
const PAIR_TOKEN_PARAM = "token";
const SPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f-\u009f]/;
const NOT_A_LINK = { _tag: "NotALink" } as const;

const onlyKeys = (params: URLSearchParams, allowed: string) =>
  [...params.keys()].every((key) => key === allowed);

/**
 * Move a device link's token to the fragment so it never reaches a request line.
 */
function readTarget(raw: string): AvalonDesktopLink {
  if (SPACE_OR_CONTROL.test(raw) || !/^https?:\/\//i.test(raw) || !URL.canParse(raw)) {
    return NOT_A_LINK;
  }
  const url = new URL(raw);
  if (url.username !== "" || url.password !== "") return NOT_A_LINK;
  if (url.pathname !== PAIR_PATH) return NOT_A_LINK;
  const query = url.searchParams;
  const fragment = readHashParams(url);
  const tokens = [...query.getAll(PAIR_TOKEN_PARAM), ...fragment.getAll(PAIR_TOKEN_PARAM)];
  const token = tokens[0]?.trim() ?? "";
  if (tokens.length !== 1 || token === "") return NOT_A_LINK;
  if (!onlyKeys(query, PAIR_TOKEN_PARAM) || !onlyKeys(fragment, PAIR_TOKEN_PARAM)) {
    return NOT_A_LINK;
  }
  const target = new URL(PAIR_PATH, url.origin);
  target.hash = new URLSearchParams([[PAIR_TOKEN_PARAM, token]]).toString();
  if (target.protocol !== "https:" && !LOOPBACK_HOSTNAMES.has(target.hostname)) {
    return { _tag: "Insecure" };
  }
  return { _tag: "Link", url: target.toString(), origin: target.origin };
}

/** The one device link inside the app's own `kin://pair?pairingUrl=…`. */
function readWrapped(url: URL): AvalonDesktopLink {
  if (
    url.host !== "pair" ||
    (url.pathname !== "" && url.pathname !== "/") ||
    url.username !== "" ||
    url.password !== "" ||
    url.hash !== ""
  ) {
    return NOT_A_LINK;
  }
  const param = "pairingUrl";
  const values = url.searchParams.getAll(param);
  if (values.length !== 1 || !onlyKeys(url.searchParams, param)) return NOT_A_LINK;
  return readTarget(values[0] ?? "");
}

/** The app's own link shape, which the operating system hands over; other app links are not Avalon's. */
export function isAvalonOsLink(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return isAppScheme(url.protocol) && (avalonJoinWrapperParam(url) !== null || url.host === "pair");
}

/**
 * A link the operating system handed over (`kin://kin/join?link=…`, `kin://pair?…`): exactly one
 * wrapper holding exactly one target, with nothing to hide which host it names.
 */
export function readAvalonOsLink(value: string): AvalonDesktopLink {
  if (SPACE_OR_CONTROL.test(value) || !isAvalonOsLink(value)) return NOT_A_LINK;
  const invite = inspectAvalonJoinLink(value, { exact: true, isAppProtocol: isAppScheme });
  if (invite._tag !== "NotALink") return invite._tag === "Invalid" ? NOT_A_LINK : invite;
  return readWrapped(new URL(value));
}

/**
 * The link an Avalon host makes to sign a device in, found in pasted text: a teammate's join link or
 * a link for another device, bare or wrapped once for the app. Two different links are refused
 * rather than guessed between.
 */
export function readAvalonDesktopLink(text: string): AvalonDesktopLink {
  const invite = inspectAvalonJoinLink(text, { isAppProtocol: isAppScheme });
  if (invite._tag !== "NotALink") return invite._tag === "Invalid" ? NOT_A_LINK : invite;

  const found = new Map<string, AvalonDesktopLink>();
  for (const candidate of avalonLinkCandidates(text)) {
    if (!URL.canParse(candidate)) continue;
    const url = new URL(candidate);
    const read = isAppScheme(url.protocol) ? readWrapped(url) : readTarget(candidate);
    if (read._tag === "Link") found.set(read.url, read);
    else if (read._tag === "Insecure") found.set(candidate, read);
  }
  const [first, ...rest] = found.values();
  if (first === undefined) return NOT_A_LINK;
  return rest.length === 0 ? first : { _tag: "Ambiguous" };
}

/**
 * Where a page in the main window may send it: the team's host, or the system browser. Only the
 * main process opens the app's own pages, so a page asking for one is refused.
 */
export function avalonShellNavigation(input: {
  readonly url: string;
  readonly hostOrigin: string | null;
  readonly isAppPage: (url: string) => boolean;
}): "stay" | "outside" | "refuse" {
  if (input.isAppPage(input.url)) return "refuse";
  if (!URL.canParse(input.url)) return "refuse";
  const url = new URL(input.url);
  if (input.hostOrigin !== null && url.origin === input.hostOrigin) return "stay";
  return url.protocol === "https:" || url.protocol === "http:" ? "outside" : "refuse";
}

/** How long after a click or Enter a navigation counts as the person's; a link opens in ms. */
export const AVALON_PERSON_ACTION_MS = 1_000;

/**
 * Whether an address outside the team's host opens in the system browser. A click or Enter in the
 * window just before counts as the person's; a page acting alone opens nothing. A server redirect
 * after a click may not be what the person chose, so it is asked about.
 */
export function avalonShellOutsideOpen(input: {
  readonly cause: "navigate" | "new-window" | "redirect";
  readonly sincePersonAction: number;
}): "open" | "ask" | "block" {
  if (input.sincePersonAction > AVALON_PERSON_ACTION_MS || input.sincePersonAction < 0) {
    return "block";
  }
  return input.cause === "redirect" ? "ask" : "open";
}

export type AvalonSessionProbe = "signed-in" | "signed-out" | "unreachable";

/** Only a direct answer from the team's own host says whether this computer is signed in. */
export function avalonShellSessionProbe(input: {
  readonly origin: string;
  readonly response: {
    readonly status: number;
    readonly url: string;
    readonly redirected: boolean;
    readonly body: unknown;
  } | null;
}): AvalonSessionProbe {
  const { response } = input;
  if (response === null || response.redirected || response.status < 200 || response.status > 299) {
    return "unreachable";
  }
  // Electron's session.fetch never sets Response.url; its `redirect: "error"` keeps the answer on
  // the asked origin. An address that is given must still be the team's own.
  if (
    response.url !== "" &&
    (!URL.canParse(response.url) || new URL(response.url).origin !== input.origin)
  ) {
    return "unreachable";
  }
  const body = response.body;
  if (typeof body !== "object" || body === null || !("authenticated" in body)) {
    return "unreachable";
  }
  if (body.authenticated === true) return "signed-in";
  return body.authenticated === false ? "signed-out" : "unreachable";
}

/** What the host's answer to redeeming a link means; `null` is a dropped connection. */
export function avalonShellRedeemResult(status: number | null): "joined" | "try-again" | "spent" {
  if (status === null || status >= 500) return "try-again";
  if (status >= 200 && status < 300) return "joined";
  return "spent";
}

const CRASH_WINDOW_MS = 60_000;
const CRASH_RELOADS = 3;

/** A crashed page reloads a few times a minute at most; then the person gets the local page. */
export function avalonShellCrashReload(
  crashes: ReadonlyArray<number>,
  now: number,
): { readonly reload: boolean; readonly crashes: ReadonlyArray<number> } {
  const recent = [...crashes.filter((at) => now - at < CRASH_WINDOW_MS), now];
  return { reload: recent.length <= CRASH_RELOADS, crashes: recent };
}

/** Avalon's own home on the team's host; the host's bare root is T3 Code's, which an owner can reach. */
export function avalonTeamHome(origin: string): string {
  return new URL("/avalon", origin).toString();
}

/** A top-level load of the team host's bare root goes to Avalon's home instead. */
export function avalonShellRootRedirect(url: string, hostOrigin: string | null): string | null {
  if (hostOrigin === null || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  return parsed.origin === hostOrigin && parsed.pathname === "/"
    ? avalonTeamHome(hostOrigin)
    : null;
}

const HOST_PERMISSIONS = new Set(["notifications", "clipboard-sanitized-write"]);

/**
 * Avalon's web app asks for alerts, for copying links and for the microphone when a message is
 * dictated; nothing else touches this computer, and a request that also wants the camera is refused.
 */
export function avalonShellAllowsPermission(input: {
  readonly permission: string;
  /** What a `media` request wants, as Electron names it: `audio`, `video` or `unknown`. */
  readonly mediaTypes?: ReadonlyArray<string> | undefined;
  readonly requestingUrl: string;
  readonly hostOrigin: string | null;
}): boolean {
  const { mediaTypes = [] } = input;
  const onlyMicrophone =
    input.permission === "media" &&
    mediaTypes.length > 0 &&
    mediaTypes.every((type) => type === "audio");
  return (
    input.hostOrigin !== null &&
    (onlyMicrophone || HOST_PERMISSIONS.has(input.permission)) &&
    URL.canParse(input.requestingUrl) &&
    new URL(input.requestingUrl).origin === input.hostOrigin
  );
}

export function avalonShellAllowsReveal(input: {
  readonly frameOrigin: string;
  readonly hostOrigin: string | null;
}): boolean {
  return input.hostOrigin !== null && input.frameOrigin === input.hostOrigin;
}

/** Ask Chromium for the response filename only after checking who started the download and every redirect. */
export function avalonShellDownloadName(
  hostOrigin: string | null,
  pageOrigin: string,
  item: Pick<Electron.DownloadItem, "getInitiatorOrigin" | "getURLChain" | "getFilename">,
): string | null {
  if (
    hostOrigin === null ||
    (pageOrigin !== hostOrigin && !isAppPageOrigin(pageOrigin)) ||
    item.getInitiatorOrigin() !== pageOrigin
  )
    return null;
  const chain = item.getURLChain();
  if (chain.length === 0 || chain.some((url) => URL.parse(url)?.origin !== hostOrigin)) return null;
  const name = item.getFilename();
  return name === "" || name === "." || name === ".." || /[\\/:\0]/.test(name) ? null : name;
}
