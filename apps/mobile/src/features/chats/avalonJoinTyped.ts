import { avalonJoinReadProblem } from "@t3tools/client-runtime/avalon/avalonJoin";
import { readAvalonRecoverySaved } from "@t3tools/client-runtime/avalon/avalonRecovery";
import {
  inspectAvalonJoinLink,
  inspectAvalonPairingAppLink,
  type AvalonPairingLinkRead,
} from "@t3tools/shared/avalonJoinLink";
import { readHostedPairingRequest } from "@t3tools/shared/remote";

import { buildPairingUrl, parsePairingUrl } from "../connection/pairing";

/** What someone typed, pasted or scanned to get in. */
export type AvalonJoinTyped =
  | { readonly _tag: "invite"; readonly link: string }
  /** A pairing link: the address and the code. */
  | { readonly _tag: "pairing"; readonly host: string; readonly code: string }
  /** A code alone, which doesn't say where it is for. */
  | { readonly _tag: "code"; readonly code: string }
  /** A recovery code, with the address when the whole of what was saved was pasted. */
  | { readonly _tag: "recovery"; readonly code: string; readonly address?: string }
  | { readonly _tag: "problem"; readonly problem: string };

const RECOVERY_CODE = /^[0-9A-Z]{28}$/;
const CODE = /^[0-9A-Z]{6,27}$/;

/** A link that puts the address or code elsewhere, held to the rules of the `/pair` link it means. */
function readOtherPairingLink(text: string): AvalonPairingLinkRead {
  const { host, code } = parsePairingUrl(text);
  if (code === "") return { _tag: "NotALink" };
  const link = buildPairingUrl(host, code);
  if (!URL.canParse(link)) return { _tag: "Invalid" };
  const url = new URL(link);
  url.pathname = "/pair";
  const read = inspectAvalonPairingAppLink(url.toString());
  return read._tag === "NotALink" ? { _tag: "Invalid" } : read;
}

const HOSTED_HASH_TOKEN = /^#token=[^&#]+$/;
const SPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f-\u009f]/;

/** A hosted `/pair?host=…` link carries only `host`, optional `label`, and one `token`. */
function isValidHostedPairingUrl(text: string): boolean {
  if (SPACE_OR_CONTROL.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/pair"
  ) {
    return false;
  }
  const keys = [...url.searchParams.keys()];
  if (keys.some((key) => key !== "host" && key !== "label" && key !== "token")) return false;
  if (url.searchParams.getAll("host").length !== 1 || url.searchParams.getAll("label").length > 1) {
    return false;
  }
  const queryTokens = url.searchParams.getAll("token");
  const hasSingleHashToken = HOSTED_HASH_TOKEN.test(url.hash) && queryTokens.length === 0;
  const hasSingleQueryToken =
    url.hash === "" && queryTokens.length === 1 && queryTokens[0]!.length > 0;
  if (!hasSingleHashToken && !hasSingleQueryToken) return false;
  return readHostedPairingRequest(url) !== null;
}

function readTypedPairing(text: string): AvalonPairingLinkRead {
  const read = inspectAvalonPairingAppLink(text);
  // The hosted page's own link is also at `/pair`, and names the computer in its query.
  const hosted = isValidHostedPairingUrl(text);
  return read._tag === "NotALink" || (read._tag === "Invalid" && hosted)
    ? readOtherPairingLink(text)
    : read;
}

/** One field takes them all, so the person never has to know which they were sent. */
export function avalonJoinTyped(text: string): AvalonJoinTyped {
  const invite = inspectAvalonJoinLink(text);
  if (invite._tag === "Link") return { _tag: "invite", link: invite.url };
  const saved = readAvalonRecoverySaved(text);
  if (saved !== null)
    return {
      _tag: "recovery",
      code: saved.code,
      ...(saved.address === null ? {} : { address: saved.address }),
    };
  const pairing = readTypedPairing(text.trim());
  if (pairing._tag === "Link")
    return { _tag: "pairing", host: pairing.origin, code: pairing.token };
  // An app link is read as both kinds; "not secure" says more than "not a link".
  const refused = pairing._tag === "Insecure" || invite._tag === "NotALink" ? pairing : invite;
  if (refused._tag !== "NotALink")
    return { _tag: "problem", problem: avalonJoinReadProblem(refused._tag) };
  // Codes are shown in groups, and read aloud in either case.
  const bare = text.replace(/[\s-]/g, "").toUpperCase();
  if (RECOVERY_CODE.test(bare)) return { _tag: "recovery", code: text.trim() };
  if (CODE.test(bare)) return { _tag: "code", code: text.trim() };
  return { _tag: "problem", problem: avalonJoinReadProblem("NotALink") };
}
