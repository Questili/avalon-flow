// oxlint-disable effecttsgo/global-date -- The clock Avalon's view helpers read in render, outside an Effect runtime.

let devOffsetMs = 0;

/** Dev web only: how far a play-test (`kv clock`) moved its server's clock. Never set in a build. */
export function setAvalonDevClockOffset(offsetMs: number): void {
  devOffsetMs = Number.isFinite(offsetMs) ? offsetMs : 0;
}

export const avalonClockOffsetMs = (): number => devOffsetMs;

/** Now as Avalon's screens read it: the device's clock, plus a play-test's offset in dev. */
export const avalonNowMs = (): number => Date.now() + devOffsetMs;
export const avalonNow = (): Date => new Date(avalonNowMs());
