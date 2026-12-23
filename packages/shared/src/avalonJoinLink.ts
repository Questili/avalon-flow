import { isPrivateNetworkHost } from "./hostClassification.ts";
import { isAppLinkProtocol, resolveRemotePairingTarget } from "./remote.ts";

/** The web app's invite page. */
export const AVALON_INVITE_LINK_PATH = "/avalon/invite";
/**
 * What a new invite says until the public launch: the only invite address that apps installed
 * before the rename can read. The host and today's apps take both.
 */
export const AVALON_INVITE_SENT_PATH = "/kin/invite";
const INVITE_PATH = /^\/(?:avalon|kin)\/invite$/;

export const buildAvalonJoinAppLink = (scheme: string, joinLink: string): string =>
  `${scheme}://kin/join?${new URLSearchParams({ link: joinLink })}`;

/**
 * Where Avalon Flow's phone app takes an invite: an https address only that app can claim (any
 * app can claim a scheme). The invite rides in the fragment, so it never reaches the web host.
 */
const AVALON_APP_JOIN_LINK = "https://app.avalonflow.app/kin/join";
const HOSTED_WRAPPER = /^https:\/\/app\.avalonflow\.app\/kin\/join#link=[^&#]+$/i;

/** The invite page's "Open in the app": Avalon Flow's app by its hosted address, a fork's by scheme. */
export const avalonJoinOpenInAppLink = (appScheme: string, joinLink: string): string => {
  const link = joinLink.replace(
    /^(https?:\/\/[^/]+)\/avalon\/invite(?=#)/i,
    `$1${AVALON_INVITE_SENT_PATH}`,
  );
  return appScheme === "kin"
    ? `${AVALON_APP_JOIN_LINK}#${new URLSearchParams({ link })}`
    : buildAvalonJoinAppLink(appScheme, link);
};

/** The app's route for a hosted join link: navigation reads the query, not the fragment. */
export const avalonJoinFragmentAsQuery = (path: string): string =>
  path.replace(/^\/?kin\/join#(link=[^&#]+)$/, "kin/join?$1");

export const avalonLinkCandidates = (text: string): Iterable<string> =>
  text.split(/\s+/).map((word) => word.replace(/^[<("']+|[>)"',.;]+$/g, ""));

export const avalonJoinWrapperParam = (url: URL): "link" | null =>
  url.host === "kin" && url.pathname === "/join" ? "link" : null;

export type AvalonJoinLinkRead =
  | { readonly _tag: "Link"; readonly url: string; readonly origin: string }
  | { readonly _tag: "NotALink" }
  | { readonly _tag: "Invalid" }
  | { readonly _tag: "Insecure" }
  | { readonly _tag: "Ambiguous" };

const NOT_A_LINK = { _tag: "NotALink" } as const;
const INVALID = { _tag: "Invalid" } as const;

// Match the raw path and authority: URL otherwise normalizes dot segments and drops empty userinfo.
const WEB_TARGET = /^https?:\/\/[^/@?#\\%\s]+\/(?:avalon|kin)\/invite#([\w.-]+)$/i;
const SPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f-\u009f]/;

function readWebTarget(raw: string, url: URL): AvalonJoinLinkRead {
  if (
    !INVITE_PATH.test(url.pathname) ||
    !WEB_TARGET.test(raw) ||
    SPACE_OR_CONTROL.test(raw) ||
    url.username !== "" ||
    url.password !== ""
  ) {
    return INVALID;
  }
  if (url.protocol === "http:" && !isPrivateNetworkHost(url.hostname)) {
    return { _tag: "Insecure" };
  }
  return { _tag: "Link", url: url.toString(), origin: url.origin };
}

function readWrapper(raw: string, url: URL): AvalonJoinLinkRead {
  const hosted = url.protocol === "https:";
  const link = (hosted ? new URLSearchParams(url.hash.slice(1)) : url.searchParams).get("link");
  if (
    !(hosted ? HOSTED_WRAPPER : /^[\w-]+:\/\/kin\/join\?link=[^&#]+$/i).test(raw) ||
    SPACE_OR_CONTROL.test(raw) ||
    link === null ||
    !URL.canParse(link)
  ) {
    return INVALID;
  }
  return readWebTarget(link, new URL(link));
}

/** People can paste a whole message, but it must name only one link. */
export function inspectAvalonJoinLink(
  text: string,
  options?: { readonly exact?: boolean; readonly isAppProtocol?: (protocol: string) => boolean },
): AvalonJoinLinkRead {
  const isAppProtocol = options?.isAppProtocol ?? isAppLinkProtocol;
  let links = 0;
  let invite: AvalonJoinLinkRead = NOT_A_LINK;
  const pasted = () => avalonLinkCandidates(text.replace(/([,;>])(?=[a-z][\w+.-]*:\/\/)/gi, "$1 "));
  for (const raw of options?.exact ? [text] : pasted()) {
    if (!URL.canParse(raw)) continue;
    const url = new URL(raw);
    const web = /^(?:https?|wss?):$/.test(url.protocol);
    const app = isAppProtocol(url.protocol);
    if (!web && !app && !/^[a-z][\w+.-]*:\/\//i.test(raw)) continue;
    links++;
    if (web && INVITE_PATH.test(url.pathname)) invite = readWebTarget(raw, url);
    if (web && `${url.origin}${url.pathname}` === AVALON_APP_JOIN_LINK)
      invite = readWrapper(raw, url);
    if (app && avalonJoinWrapperParam(url) !== null) invite = readWrapper(raw, url);
    if (links > 1 && invite._tag !== "NotALink") return { _tag: "Ambiguous" };
  }
  return invite;
}

/** A join link stays whole in an address field: its secret is the whole fragment. */
export function avalonJoinAddressFields(text: string) {
  const read = inspectAvalonJoinLink(text);
  if (read._tag === "NotALink") return null;
  return { host: read._tag === "Link" ? read.url : text, code: "" };
}

export function readAvalonJoinLink(text: string): string | null {
  const read = inspectAvalonJoinLink(text);
  return read._tag === "Link" ? read.url : null;
}

export function resolveAvalonInviteTarget(link: string | undefined) {
  if (!link || !URL.canParse(link)) return null;
  const url = new URL(link);
  if (readWebTarget(link, url)._tag !== "Link") return null;
  return resolveRemotePairingTarget({ host: url.origin, pairingCode: url.hash.slice(1) });
}
