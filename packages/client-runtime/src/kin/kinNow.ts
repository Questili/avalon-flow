// oxlint-disable effecttsgo/global-date -- The clock Kin's view helpers read in render, outside an Effect runtime.

let devOffsetMs = 0;

/** Dev web only: how far a play-test (`kv clock`) moved its server's clock. Never set in a build. */
export function setKinDevClockOffset(offsetMs: number): void {
  devOffsetMs = Number.isFinite(offsetMs) ? offsetMs : 0;
}

export const kinClockOffsetMs = (): number => devOffsetMs;

/** Now as Kin's screens read it: the device's clock, plus a play-test's offset in dev. */
export const kinNowMs = (): number => Date.now() + devOffsetMs;
export const kinNow = (): Date => new Date(kinNowMs());

/** The host's clock as a read carries it: a Space's `dayEndsAt`, or Work's `asOf`. */
export interface KinHostClock {
  readonly dayEndsAt?: number | undefined;
  readonly asOf?: string | null | undefined;
}

/**
 * Now for words beside the host's figures, so "3 days late" and "today" count the host's day as
 * its late flags and Space do. A Space keeps its day until company midnight; Work's `asOf` wins
 * only once it is past the device's clock (a slow phone, or `kv clock`). A later device clock
 * can't be told from a stale `asOf`, so it stays.
 */
export function kinHostNowMs(localNowMs: number, host: KinHostClock | null | undefined): number {
  if (host?.dayEndsAt !== undefined) return host.dayEndsAt - 1;
  const at = host?.asOf == null ? Number.NaN : Date.parse(host.asOf);
  return at > localNowMs ? at : localNowMs;
}
