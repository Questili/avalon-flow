import {
  AVALON_RECOVERY_REDEEM_ROUTE,
  avalonIsLocalOnlyHost,
  AvalonRecoveryRedeemResult,
} from "@t3tools/contracts/avalonPeople";
import { isPrivateNetworkHost } from "@t3tools/shared/hostClassification";
import { AVALON_INVITE_SENT_PATH } from "@t3tools/shared/avalonJoinLink";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { mSource, msg, type M } from "gt-i18n";

import { formatAvalonTime } from "./avalonScreenState.ts";

export const AVALON_RECOVERY_COPY = {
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
  whereToUse: (address: string) => msg`Use it at ${{ address }}`,
  copy: msg("Copy code and address"),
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
  // oxlint-disable-next-line t3code/avalon-failure-words -- the public address slows one address's tries; waiting lifts it
  locked: msg("Too many tries. Wait a moment and try again."),
  unreachable: msg(
    // oxlint-disable-next-line t3code/avalon-failure-words -- shown only when that address gave no usable answer
    "Couldn't reach Avalon Flow at that address. Check your internet connection and try again.",
  ),
  insecure: msg("Use the https:// address of your Avalon Flow."),
  share: msg("Share"),
  pairOpen: msg("This sign-in stays open for 10 minutes. Press Continue to use it."),
  pairExpired: msg("That sign-in ran out. Enter a new recovery code or ask your team for a link."),
  spent: msg("Code accepted. It's used up now, so make a new one in Your devices once you're in."),
  continue: msg("Continue"),
  leave: msg("Leave without signing in?"),
  leaveDetail: msg(
    "Your recovery code has already been used. If you leave now, you'll lose this sign-in and need another way back in.",
  ),
  stay: msg("Stay"),
  leaveAnyway: msg("Leave anyway"),
} as const;

/** Where a recovery code is used: the sign-in page, at the address other devices reach. */
export const avalonRecoveryPage = (address: {
  readonly publicUrl: string | undefined;
  readonly httpBaseUrl: string;
}) => new URL("/pair", address.publicUrl ?? address.httpBaseUrl).toString();

/** What Copy, Save as file and Share give: enough to get back in with nothing else at hand. */
export const avalonRecoverySaved = (code: string, page: string | null, resolve: M = mSource) =>
  [
    resolve(msg("Avalon Flow recovery code")),
    "",
    code,
    ...(page === null
      ? []
      : [
          page,
          "",
          resolve(
            avalonIsLocalOnlyHost(new URL(page).hostname)
              ? msg(
                  "To get back in, open that address in a browser on Avalon Flow's computer, choose “Use a recovery code” and enter the code. It works once.",
                )
              : msg(
                  "To get back in, open that address in a browser, choose “Use a recovery code” and enter the code. In the phone app, enter both. It works once.",
                ),
          ),
        ]),
  ].join("\n");

/**
 * The code and address in what `avalonRecoverySaved` gave, pasted whole into one field. A field
 * may drop the line breaks, so neither is taken to end where its line did.
 */
export function readAvalonRecoverySaved(text: string) {
  const code = /(?:[0-9A-Z]{4}-){6}[0-9A-Z]{4}/i.exec(text)?.[0];
  if (code === undefined) return null;
  const page = /https?:\/\/[^\s/]+\/pair/i.exec(text)?.[0];
  return { code, address: page !== undefined && URL.canParse(page) ? new URL(page).origin : null };
}

/** What Your devices says about the code it keeps: when it was made, or that it was spent. */
export const avalonRecoveryCodeLine = (
  code: { readonly madeAt: string; readonly usedAt: string | null },
  now: Date,
  resolve: M = mSource,
) =>
  code.usedAt === null
    ? resolve(
        msg`Made ${{ when: formatAvalonTime(DateTime.toDate(DateTime.makeUnsafe(code.madeAt)), now) }}.`,
      )
    : resolve(
        msg`Used ${{ when: formatAvalonTime(DateTime.toDate(DateTime.makeUnsafe(code.usedAt)), now) }} to sign in. Make a new one so you still have one.`,
      );

/** The host's answer as words; 400 is every refusal alike, 429 the public address slowing tries. */
const avalonRecoveryProblem = (status: number | null) =>
  status === 400
    ? AVALON_RECOVERY_COPY.wrong
    : status === 429
      ? AVALON_RECOVERY_COPY.locked
      : AVALON_RECOVERY_COPY.unreachable;

/** Where the credential is spent: the owner's pairing page, or a teammate's join link. */
export const avalonRecoverySignInLink = (origin: string, result: AvalonRecoveryRedeemResult) =>
  result.signIn === "pair"
    ? `${origin}/pair#${new URLSearchParams([["token", result.credential]])}`
    : `${origin}${AVALON_INVITE_SENT_PATH}#${result.credential}`;

const decodeResult = Schema.decodeUnknownSync(AvalonRecoveryRedeemResult);

export type AvalonRecoveryAnswer =
  | { readonly ok: true; readonly result: AvalonRecoveryRedeemResult; readonly origin: string }
  | { readonly ok: false; readonly problem: string };

const ATTEMPT_KEY = "t3code:avalon:recovery-attempt";

/**
 * What proves to the host that a code asked about again comes from the device that spent it: random,
 * the same for as long as `kept` lasts, and worth nothing without the code, which is never kept.
 */
export function makeAvalonRecoveryAttempt(
  randomBytes: (size: number) => Uint8Array,
  kept?: () => Pick<Storage, "getItem" | "setItem">,
) {
  let attempt: string | null = null;
  return () => {
    if (attempt !== null) return attempt;
    try {
      attempt = kept?.().getItem(ATTEMPT_KEY) ?? null;
    } catch {
      // Storage off: asking again still works until the page is reloaded.
    }
    if (attempt !== null && /^[a-f0-9]{64}$/.test(attempt)) return attempt;
    attempt = Array.from(randomBytes(32), (byte) => byte.toString(16).padStart(2, "0")).join("");
    try {
      kept?.().setItem(ATTEMPT_KEY, attempt);
    } catch {
      // As above.
    }
    return attempt;
  };
}

/**
 * Spends a recovery code at `baseUrl`. With the same `attempt`, asking again after a lost answer
 * gives the same device its sign-in again. Unfollowed redirects read as no answer, so the code never
 * goes anywhere but the address the person typed.
 */
export async function redeemAvalonRecoveryCode(
  baseUrl: string,
  code: string,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
  attempt?: string,
): Promise<AvalonRecoveryAnswer> {
  let url: URL;
  try {
    url = new URL(AVALON_RECOVERY_REDEEM_ROUTE, baseUrl);
  } catch {
    return { ok: false, problem: AVALON_RECOVERY_COPY.unreachable };
  }
  // As a join link: the code goes out only over https, or plain http on a private network.
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    (url.protocol === "http:" && !isPrivateNetworkHost(url.hostname))
  )
    return { ok: false, problem: AVALON_RECOVERY_COPY.insecure };
  const response = await fetchFn(url.toString(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "manual",
    body: JSON.stringify({
      code: code.slice(0, 128),
      ...(attempt === undefined ? {} : { attempt }),
    }),
  }).catch(() => null);
  if (response === null || !response.ok)
    return { ok: false, problem: avalonRecoveryProblem(response?.status ?? null) };
  try {
    return { ok: true, result: decodeResult(await response.json()), origin: url.origin };
  } catch {
    return { ok: false, problem: AVALON_RECOVERY_COPY.unreachable };
  }
}

/** A null error means the pairing already said why itself, so asking again changes nothing. */
interface Paired<E> {
  readonly ok: boolean;
  readonly error: E | null;
}

/**
 * Pairs with the owner's credential. If that fails, `again` redeems the code once more: the host
 * answers with a new credential only when this one was spent and its answer lost on the way.
 * `refused`: the host has nothing more for the code. `problem`: why it couldn't be asked, so the
 * sign-in may still be good.
 */
export async function pairAvalonRecovery<E>(
  credential: string,
  pair: (credential: string) => Promise<Paired<E>>,
  again: () => Promise<AvalonRecoveryAnswer>,
): Promise<Paired<E> & { readonly refused?: boolean; readonly problem?: string }> {
  const first = await pair(credential);
  if (first.ok || first.error === null) return first;
  const answer = await again();
  if (!answer.ok)
    return answer.problem === AVALON_RECOVERY_COPY.wrong
      ? { ...first, refused: true }
      : { ...first, problem: answer.problem };
  return answer.result.signIn === "pair" && answer.result.credential !== credential
    ? pair(answer.result.credential)
    : first;
}

/**
 * Continue on a phone after a redeem. A teammate's join link opens the join screen; the owner's
 * credential is paired right here. A store build's connection form drops a link handed to it, so
 * passing the owner's on would spend the code for nothing.
 */
export async function continueAvalonRecovery(
  answer: { readonly origin: string; readonly result: AvalonRecoveryRedeemResult },
  steps: {
    readonly pair: (pairingUrl: string) => Promise<Paired<string>>;
    readonly join: (link: string) => void;
    /** Redeems the same code once more. */
    readonly again: () => Promise<AvalonRecoveryAnswer>;
  },
): Promise<
  | { readonly ok: true }
  /** `problem`, still to be translated, says more than what the pairing said (`error`). */
  | { readonly ok: false; readonly error: string | null; readonly problem?: string }
> {
  const { origin, result } = answer;
  if (result.signIn === "invite") {
    steps.join(avalonRecoverySignInLink(origin, result));
    return { ok: true };
  }
  const paired = await pairAvalonRecovery(
    result.credential,
    (credential) => steps.pair(avalonRecoverySignInLink(origin, { signIn: "pair", credential })),
    steps.again,
  );
  if (paired.ok) return { ok: true };
  const { error, problem } = paired;
  return { ok: false, error, ...(problem === undefined ? {} : { problem }) };
}
