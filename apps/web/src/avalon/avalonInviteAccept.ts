import { AVALON_INVITE_BROWSER_ACCEPT_ROUTE } from "@t3tools/contracts/avalonPeople";

/**
 * What the host said about a join link. `unreachable` makes no claim about the link: a proxy can
 * answer 502 or drop the connection after the host has already spent it.
 */
export type AvalonInviteOutcome = "joined" | "spent" | "conflict" | "unreachable" | "failed";

/** `null` when no answer came back at all. */
export function avalonInviteOutcome(status: number | null): AvalonInviteOutcome {
  if (status === null || status >= 500) return "unreachable";
  if (status >= 200 && status < 300) return "joined";
  // The host answers 400 only when it refused the link itself: used, expired, revoked or forged.
  if (status === 400) return "spent";
  // The host answers 409 when an active session blocked redeeming the link without spending it.
  if (status === 409) return "conflict";
  return "failed";
}

/** No definite answer came, so the link may still work and asking again is worth it. */
export const avalonInviteMayRetry = (outcome: string) =>
  outcome === "unreachable" || outcome === "failed";

/**
 * Each link is single use, so asking again for the same link reuses the host's first answer. The
 * router runs the invite page's load twice on open, so only `again` (Try again) asks anew, and only
 * after an answer that promised nothing about the link.
 */
const answers = new Map<string, Promise<AvalonInviteOutcome>>();

const ATTEMPT_KEY = "t3code:avalon:join-attempt";

/** The link's own id, and only from a whole link of three parts: nothing else is ever kept. */
function inviteOf(secret: string): string | undefined {
  const parts = secret.split(".");
  return parts.length === 3 && parts.every((part) => part !== "") ? parts[1] : undefined;
}

let heldAttempt: { readonly invite: string; readonly attempt: string } | null = null;

function readAttempt(secret: string): string | null {
  const invite = inviteOf(secret);
  if (invite === undefined) return null;
  if (heldAttempt?.invite === invite) return heldAttempt.attempt;
  try {
    const [saved, attempt] = (window.sessionStorage.getItem(ATTEMPT_KEY) ?? "").split(" ");
    return saved === invite && attempt !== undefined ? attempt : null;
  } catch {
    return null;
  }
}

/**
 * What proves a repeated Join comes from the browser that pressed it first (`attempt`): random, kept
 * in this tab through a reload, and forgotten once the host gives a definite answer.
 *
 * A scanner may flag the storage below, as the id is cut from the link. Neither that id nor the
 * random bytes sign anyone in, and without them a reload would strand a person whose link is spent.
 */
function attemptFor(secret: string): string | undefined {
  const known = readAttempt(secret);
  if (known !== null) return known;
  const invite = inviteOf(secret);
  if (invite === undefined) return undefined;
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const attempt = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  heldAttempt = { invite, attempt };
  try {
    window.sessionStorage.setItem(ATTEMPT_KEY, `${invite} ${attempt}`);
  } catch {
    // Storage off: Try again still works until the page is reloaded.
  }
  return attempt;
}

/** Only this link's: the tab may have started on another link since. */
function forgetAttempt(secret: string) {
  const invite = inviteOf(secret);
  if (heldAttempt?.invite === invite) heldAttempt = null;
  try {
    if (window.sessionStorage.getItem(ATTEMPT_KEY)?.split(" ")[0] === invite) {
      window.sessionStorage.removeItem(ATTEMPT_KEY);
    }
  } catch {
    // Nothing was kept there.
  }
}

/** This tab pressed Join on the link and never heard back, so a used link may be its own doing. */
export const avalonJoinUnanswered = (secret: string) => readAttempt(secret) !== null;

export async function acceptAvalonInvite(
  secret: string,
  options?: { readonly again?: boolean; readonly replace?: boolean },
): Promise<AvalonInviteOutcome> {
  const replace = options?.replace === true;
  const key = replace ? `${secret}\0replace` : secret;
  const known = answers.get(key);
  if (known !== undefined && !(options?.again === true && avalonInviteMayRetry(await known))) {
    return known;
  }
  const attempt = attemptFor(secret);
  const answer = fetch(AVALON_INVITE_BROWSER_ACCEPT_ROUTE, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    // A redirect would carry the secret elsewhere; unfollowed, it reads as a failed answer.
    redirect: "manual",
    body: JSON.stringify({
      secret,
      label: "Browser",
      ...(replace ? { replace: true } : {}),
      ...(attempt === undefined ? {} : { attempt }),
    }),
  }).then(
    (response) => avalonInviteOutcome(response.status),
    () => avalonInviteOutcome(null),
  );
  void answer.then((outcome) => {
    if (!avalonInviteMayRetry(outcome)) forgetAttempt(secret);
  });
  answers.set(key, answer);
  return answer;
}
