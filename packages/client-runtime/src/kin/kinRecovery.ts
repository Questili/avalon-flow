import { KIN_RECOVERY_REDEEM_ROUTE, KinRecoveryRedeemResult } from "@t3tools/contracts";
import { isPrivateNetworkHost } from "@t3tools/shared/hostClassification";
import { KIN_INVITE_LINK_PATH } from "@t3tools/shared/kinJoinLink";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { formatKinTime } from "./kinScreenState.ts";

export const KIN_RECOVERY_COPY = {
  title: msg("Recovery code"),
  none: msg("Signs you in if you lose your devices. Keep it somewhere safe, off this device."),
  make: msg("Make a recovery code"),
  remake: msg("Make a new code"),
  remove: msg("Remove"),
  replaces: msg("A new code stops the old one working."),
  removeTitle: msg("Remove your recovery code?"),
  removeDetail: msg("It stops working at once. You can make a new one any time."),
  shownTitle: msg("Your recovery code"),
  shownDetail: msg(
    "Keep it somewhere safe, off this device. It signs you in if you lose your devices. You'll see it only now.",
  ),
  copy: msg("Copy code"),
  copied: msg("Copied"),
  save: msg("Save as file"),
  done: msg("Done"),
  makeFailed: msg("Couldn't make a recovery code."),
  removeFailed: msg("Couldn't remove the recovery code."),
  entry: msg("Use a recovery code"),
  entryDetail: msg(
    "Lost your devices? Your recovery code signs this device in as you. It works once.",
  ),
  field: msg("Recovery code"),
  address: msg("Avalon Flow address"),
  signIn: msg("Sign in"),
  back: msg("Back"),
  wrong: msg("That code didn't work. Check it for typos."),
  // oxlint-disable-next-line t3code/kin-failure-words -- the public address slows one address's tries; waiting lifts it
  locked: msg("Too many tries. Wait a moment and try again."),
  unreachable: msg("Couldn't reach Avalon Flow at that address."),
  insecure: msg("Use the https:// address of your Avalon Flow."),
  share: msg("Share"),
  pairOpen: msg("This sign-in stays open for 10 minutes. Press Continue to use it."),
  pairExpired: msg("That sign-in ran out. Enter a new recovery code or ask your team for a link."),
  spent: msg("Code accepted. It's used up now, so make a new one in Your devices once you're in."),
  continue: msg("Continue"),
} as const;

/** What Your devices says about the code it keeps: when it was made, or that it was spent. */
export const kinRecoveryCodeLine = (
  code: { readonly madeAt: string; readonly usedAt: string | null },
  now: Date,
  resolve: M = mSource,
) =>
  code.usedAt === null
    ? resolve(
        msg`Made ${{ when: formatKinTime(DateTime.toDate(DateTime.makeUnsafe(code.madeAt)), now) }}.`,
      )
    : resolve(
        msg`Used ${{ when: formatKinTime(DateTime.toDate(DateTime.makeUnsafe(code.usedAt)), now) }} to sign in. Make a new one so you still have one.`,
      );

/** The host's answer as words; 400 is every refusal alike, 429 the public address slowing tries. */
const kinRecoveryProblem = (status: number | null) =>
  status === 400
    ? KIN_RECOVERY_COPY.wrong
    : status === 429
      ? KIN_RECOVERY_COPY.locked
      : KIN_RECOVERY_COPY.unreachable;

/** Where the credential is spent: the owner's pairing page, or a teammate's join link. */
export const kinRecoverySignInLink = (origin: string, result: KinRecoveryRedeemResult) =>
  result.signIn === "pair"
    ? `${origin}/pair#${new URLSearchParams([["token", result.credential]])}`
    : `${origin}${KIN_INVITE_LINK_PATH}#${result.credential}`;

const decodeResult = Schema.decodeUnknownSync(KinRecoveryRedeemResult);

export type KinRecoveryAnswer =
  | { readonly ok: true; readonly result: KinRecoveryRedeemResult; readonly origin: string }
  | { readonly ok: false; readonly problem: string };

/**
 * Spends a recovery code at `baseUrl`. Unfollowed redirects read as no answer, so the code never
 * goes anywhere but the address the person typed.
 */
export async function redeemKinRecoveryCode(
  baseUrl: string,
  code: string,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): Promise<KinRecoveryAnswer> {
  let url: URL;
  try {
    url = new URL(KIN_RECOVERY_REDEEM_ROUTE, baseUrl);
  } catch {
    return { ok: false, problem: KIN_RECOVERY_COPY.unreachable };
  }
  // As a join link: the code goes out only over https, or plain http on a private network.
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    (url.protocol === "http:" && !isPrivateNetworkHost(url.hostname))
  )
    return { ok: false, problem: KIN_RECOVERY_COPY.insecure };
  const response = await fetchFn(url.toString(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "manual",
    body: JSON.stringify({ code: code.slice(0, 128) }),
  }).catch(() => null);
  if (response === null || !response.ok)
    return { ok: false, problem: kinRecoveryProblem(response?.status ?? null) };
  try {
    return { ok: true, result: decodeResult(await response.json()), origin: url.origin };
  } catch {
    return { ok: false, problem: KIN_RECOVERY_COPY.unreachable };
  }
}

/**
 * Continue on a phone after a redeem. A teammate's join link opens the join screen; the owner's
 * credential is paired right here. A store build's connection form drops a link handed to it, so
 * passing the owner's on would spend the code for nothing.
 */
export async function continueKinRecovery(
  answer: { readonly origin: string; readonly result: KinRecoveryRedeemResult },
  steps: {
    readonly pair: (
      pairingUrl: string,
    ) => Promise<{ readonly ok: boolean; readonly error: string | null }>;
    readonly join: (link: string) => void;
  },
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string | null }> {
  const link = kinRecoverySignInLink(answer.origin, answer.result);
  if (answer.result.signIn === "invite") {
    steps.join(link);
    return { ok: true };
  }
  const paired = await steps.pair(link);
  return paired.ok ? { ok: true } : { ok: false, error: paired.error };
}
