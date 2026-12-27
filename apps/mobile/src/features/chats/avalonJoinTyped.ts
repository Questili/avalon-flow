import { avalonJoinReadProblem } from "@t3tools/client-runtime/avalon/avalonJoin";
import { inspectAvalonJoinLink, inspectAvalonPairingAppLink } from "@t3tools/shared/avalonJoinLink";

import { parsePairingUrl } from "../connection/pairing";

/** What someone typed, pasted or scanned to get in. */
export type AvalonJoinTyped =
  | { readonly _tag: "invite"; readonly link: string }
  /** A pairing link: the address and the code. */
  | { readonly _tag: "pairing"; readonly host: string; readonly code: string }
  /** A code alone, which doesn't say where it is for. */
  | { readonly _tag: "code"; readonly code: string }
  | { readonly _tag: "recovery"; readonly code: string }
  | { readonly _tag: "problem"; readonly problem: string };

const RECOVERY_CODE = /^[0-9A-Z]{28}$/;
const CODE = /^[0-9A-Z]{6,27}$/;

/** One field takes them all, so the person never has to know which they were sent. */
export function avalonJoinTyped(text: string): AvalonJoinTyped {
  const pairing = inspectAvalonPairingAppLink(text.trim());
  if (pairing._tag === "Link")
    return { _tag: "pairing", host: pairing.origin, code: pairing.token };
  const read = inspectAvalonJoinLink(text);
  if (read._tag === "Link") return { _tag: "invite", link: read.url };
  if (read._tag !== "NotALink")
    return { _tag: "problem", problem: avalonJoinReadProblem(read._tag) };
  const { host, code } = parsePairingUrl(text);
  if (code !== "") return { _tag: "pairing", host, code };
  // Codes are shown in groups, and read aloud in either case.
  const bare = text.replace(/[\s-]/g, "").toUpperCase();
  if (RECOVERY_CODE.test(bare)) return { _tag: "recovery", code: text.trim() };
  if (CODE.test(bare)) return { _tag: "code", code: text.trim() };
  return { _tag: "problem", problem: avalonJoinReadProblem("NotALink") };
}
