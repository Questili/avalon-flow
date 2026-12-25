/** What dictation is missing on this phone, where Voice settings can put it right. */
export type AvalonDictationMissing = "phone" | "offline" | "model" | "unsupported" | "key";

/** Null while dictation is ready, still being checked, or turned off by the person. */
export function avalonDictationMissing(input: {
  readonly enabled: boolean;
  readonly ready: boolean;
  /** What the person chose to turn speech into text; null for the phone itself. */
  readonly destination: "environment" | "cloud" | null;
  /** Whether this phone does it by itself; null until that is known. */
  readonly phoneCan: boolean | null;
  /** The computer the chosen way goes through can be reached. */
  readonly reachable: boolean;
  /** That computer can do it, given a speech model. */
  readonly supported: boolean;
}): AvalonDictationMissing | null {
  if (!input.enabled || input.ready) return null;
  if (input.destination === null) return input.phoneCan === false ? "phone" : null;
  if (!input.reachable) return "offline";
  if (input.destination === "cloud") return "key";
  return input.supported ? "model" : "unsupported";
}
