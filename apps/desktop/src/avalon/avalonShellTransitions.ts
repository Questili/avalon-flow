/** A link the window is redeeming on a team's host. */
export interface AvalonJoinAttempt {
  readonly generation: number;
  readonly origin: string;
  /** The link's own page on the host (`/kin/invite`, `/avalon/invite`, `/pair`). */
  readonly page: string;
  /** The host routes whose answer says whether this link signed the computer in. */
  readonly redeemRoutes: ReadonlyArray<string>;
  /** A pasted or handed-over link, or a recovery code typed on the host's own sign-in page. */
  readonly kind: "link" | "recovery";
  /** The team this computer stays on until the link works. */
  readonly previous: string | null;
  /** The window has shown the link's own page, so a redeeming request is this attempt's. */
  readonly committed: boolean;
}

/**
 * The one owner of which team the window is on. Every move (launch, join, switch, back, retry)
 * starts a new generation, so a result that arrives after a later move is dropped. The remembered
 * team only changes once a new link has verifiably signed this computer in.
 */
export function makeAvalonShellTransitions(remembered: string | null) {
  let generation = 0;
  let team = remembered;
  let attempt: AvalonJoinAttempt | null = null;
  const start = (
    origin: string,
    page: string,
    redeemRoutes: ReadonlyArray<string>,
    kind: AvalonJoinAttempt["kind"],
  ): AvalonJoinAttempt => {
    const next = { generation: ++generation, origin, page, redeemRoutes, kind, previous: team };
    attempt = { ...next, committed: false };
    return attempt;
  };

  return {
    remembered: () => team,
    downloadOrigin: () => (attempt === null ? team : null),
    attempt: () => attempt,
    /** The origin the window may show now: the link being redeemed, else the remembered team. */
    hostOrigin: () => attempt?.origin ?? team,
    generation: () => generation,
    isCurrent: (seen: number) => seen === generation,
    /** A move that is not a join: anything still pending from before is dropped. */
    begin: () => {
      attempt = null;
      return ++generation;
    },
    startJoin: (origin: string, page: string, redeemRoute: string): AvalonJoinAttempt =>
      start(origin, page, [redeemRoute], "link"),
    /** The code may sign in an owner or a teammate, so either one's sign-in route answers. */
    startRecovery: (origin: string, page: string, redeemRoutes: ReadonlyArray<string>) =>
      start(origin, page, redeemRoutes, "recovery"),
    /** The attempt a request to `url` answers for, once the window has shown its page. */
    redeems: (url: URL) =>
      attempt !== null &&
      attempt.committed &&
      url.origin === attempt.origin &&
      attempt.redeemRoutes.includes(url.pathname)
        ? attempt
        : null,
    committed: (seen: number, url: URL) => {
      if (attempt?.generation !== seen || url.origin !== attempt.origin) return;
      if (url.pathname === attempt.page) {
        attempt = { ...attempt, committed: true };
      } else if (
        attempt.committed &&
        attempt.origin === team &&
        /^\/(?:avalon|kin)$/.test(url.pathname)
      ) {
        // “Open chats” on an already signed-in invite never posts a redemption result.
        attempt = null;
        generation++;
      }
    },
    /** The link worked: it becomes the team, and the old team (if another) is to be cleared. */
    joined: (seen: number) => {
      if (attempt === null || attempt.generation !== seen) return null;
      const { origin, previous } = attempt;
      attempt = null;
      team = origin;
      return { origin, clear: previous !== null && previous !== origin ? previous : null };
    },
    /** The link didn't work: the window goes back to the team it was on, still signed in. */
    failed: (seen: number) => {
      if (attempt === null || attempt.generation !== seen) return null;
      const { origin, previous } = attempt;
      attempt = null;
      generation++;
      return { origin, previous };
    },
    /** The person signed out here: no team, and anything still pending is dropped. */
    forget: () => {
      const was = team;
      attempt = null;
      team = null;
      generation++;
      return was;
    },
    /** The host said this computer is signed out, at launch. */
    signedOut: (seen: number, origin: string) => {
      if (seen !== generation || team !== origin) return false;
      team = null;
      return true;
    },
  };
}

export type AvalonShellTransitions = ReturnType<typeof makeAvalonShellTransitions>;
