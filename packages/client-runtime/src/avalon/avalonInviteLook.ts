import { AVALON_INVITE_LOOK_ROUTE, AvalonInviteLookResult } from "@t3tools/contracts/avalonPeople";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { avalonInviteLookOf } from "@t3tools/shared/avalonInviteLook";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

const decode = Schema.decodeUnknownOption(AvalonInviteLookResult);

/** `unknown` when the host didn't say: out of reach, slow, or too old to be asked. */
export type AvalonInviteSeen =
  | {
      readonly _tag: "seen";
      readonly company: string | null;
      readonly inviter: string | null;
      /** Set where this browser is already signed in there as a teammate. */
      readonly switching: AvalonInviteLookResult["switching"] | null;
    }
  | { readonly _tag: "spent" }
  | { readonly _tag: "unknown" };

const UNKNOWN = { _tag: "unknown" } as const;
const LOOK_MS = 4_000;

/** Whose invite an opened link is. It takes nothing, and the link's secret stays on the device. */
export function lookAtAvalonInvite(
  link: string,
  /** The phone's never follows a redirect; React Native's own would. */
  send: typeof globalThis.fetch,
): Promise<AvalonInviteSeen> {
  const ask = avalonInviteLookOf(link);
  if (ask === null) return Promise.resolve(UNKNOWN);
  const look = async (): Promise<AvalonInviteSeen> => {
    const response = await send(`${ask.origin}${AVALON_INVITE_LOOK_ROUTE}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "manual",
      body: JSON.stringify(ask.look),
    });
    if (response.status === 400) return { _tag: "spent" };
    const seen = response.ok ? Option.getOrNull(decode(await response.json())) : null;
    if (seen === null) return UNKNOWN;
    return {
      _tag: "seen",
      company: seen.companyName ?? null,
      inviter: seen.inviterName ?? null,
      switching: seen.switching ?? null,
    };
  };
  const { promise, resolve } = Promise.withResolvers<AvalonInviteSeen>();
  // A slow host never holds the join back.
  const stop = scheduleAvalonBounded({ delayMs: LOOK_MS, maxRuns: 1 }, () => resolve(UNKNOWN));
  void look()
    .then(resolve, () => resolve(UNKNOWN))
    .finally(stop);
  return promise;
}

export const AVALON_INVITE_LOOK_COPY = {
  join: (company: string | null) =>
    company === null ? msg("Join your team") : msg`Join ${{ company }}`,
  invitedBy: (inviter: string) => msg`${{ inviter }} invited you.`,
  action: msg("Join"),
  details: msg("Details"),
} as const;

/** Over an opened pairing link, on the web and on the phone. */
export const AVALON_PAIRING_TITLE = msg("Sign in to Avalon Flow");
