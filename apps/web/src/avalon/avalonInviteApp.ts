import { AVALON_INVITE_APP_ROUTE, AvalonInviteAppResult } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeAppResult = Schema.decodeUnknownOption(AvalonInviteAppResult);
const ASK_MS = 4_000;

/** The phone app this host's links open; null from a host without one, or that doesn't answer. */
export async function inviteApp(): Promise<AvalonInviteAppResult | null> {
  try {
    const response = await fetch(AVALON_INVITE_APP_ROUTE, {
      credentials: "same-origin",
      signal: AbortSignal.timeout(ASK_MS),
    });
    if (!response.ok) return null;
    return Option.getOrNull(decodeAppResult(await response.json()));
  } catch {
    return null;
  }
}
