import { KIN_INVITE_BROWSER_ACCEPT_ROUTE } from "@t3tools/contracts";

/**
 * What the host said about a join link. `unreachable` makes no claim about the link: a proxy can
 * answer 502 or drop the connection after the host has already spent it.
 */
export type KinInviteOutcome = "joined" | "spent" | "conflict" | "unreachable" | "failed";

/** `null` when no answer came back at all. */
export function kinInviteOutcome(status: number | null): KinInviteOutcome {
  if (status === null || status >= 500) return "unreachable";
  if (status >= 200 && status < 300) return "joined";
  // The host answers 400 only when it refused the link itself: used, expired, revoked or forged.
  if (status === 400) return "spent";
  // The host answers 409 when an active session blocked redeeming the link without spending it.
  if (status === 409) return "conflict";
  return "failed";
}

/** No definite answer came, so the link may still work and asking again is worth it. */
export const kinInviteMayRetry = (outcome: string) =>
  outcome === "unreachable" || outcome === "failed";

/**
 * Each link is single use, so asking again for the same link reuses the host's first answer. The
 * router runs the invite page's load twice on open, so only `again` (Try again) asks anew, and only
 * after an answer that promised nothing about the link.
 */
const answers = new Map<string, Promise<KinInviteOutcome>>();

export async function acceptKinInvite(
  secret: string,
  options?: { readonly again?: boolean; readonly replace?: boolean },
): Promise<KinInviteOutcome> {
  const replace = options?.replace === true;
  const key = replace ? `${secret}\0replace` : secret;
  const known = answers.get(key);
  if (known !== undefined && !(options?.again === true && kinInviteMayRetry(await known))) {
    return known;
  }
  const answer = fetch(KIN_INVITE_BROWSER_ACCEPT_ROUTE, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    // A redirect would carry the secret elsewhere; unfollowed, it reads as a failed answer.
    redirect: "manual",
    body: JSON.stringify({
      secret,
      label: "Browser",
      ...(replace ? { replace: true } : {}),
    }),
  }).then(
    (response) => kinInviteOutcome(response.status),
    () => kinInviteOutcome(null),
  );
  answers.set(key, answer);
  return answer;
}
