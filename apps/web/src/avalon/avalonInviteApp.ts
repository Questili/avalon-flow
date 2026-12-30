import { AVALON_INVITE_APP_ROUTE, AvalonInviteAppResult } from "@t3tools/contracts/avalonPeople";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeAppResult = Schema.decodeUnknownOption(AvalonInviteAppResult);
const ASK_MS = 4_000;

/** `none` only when the host itself said it has no phone app; `unknown` when it gave no usable answer. */
export type InviteAppAnswer =
  | { readonly _tag: "app"; readonly app: AvalonInviteAppResult }
  | { readonly _tag: "none" }
  | { readonly _tag: "unknown" };

/** Asks this host which phone app its links open. */
export async function inviteApp(): Promise<InviteAppAnswer> {
  try {
    const response = await fetch(AVALON_INVITE_APP_ROUTE, {
      credentials: "same-origin",
      signal: AbortSignal.timeout(ASK_MS),
    });
    if (response.status === 404 || response.status === 503) return { _tag: "none" };
    if (!response.ok) return { _tag: "unknown" };
    const app = Option.getOrNull(decodeAppResult(await response.json()));
    return app === null ? { _tag: "unknown" } : { _tag: "app", app };
  } catch {
    return { _tag: "unknown" };
  }
}
