/** A teammate's page in Settings → Team, or one of the three it opens. */
export type AvalonTeammatePart = "access" | "messages" | "devices";

/** In the order their page lists them. */
export const AVALON_TEAMMATE_PARTS: ReadonlyArray<AvalonTeammatePart> = [
  "access",
  "messages",
  "devices",
];

/** The address, as `&open=` names it, of a teammate's page or one of its three. */
export const avalonTeammateAddress = (key: string, part?: AvalonTeammatePart): string =>
  part === undefined ? key : `${key}/${part}`;

/** The teammate an address names, and which of their pages. */
export function avalonTeammateAddressed(address: string): {
  readonly key: string | null;
  readonly part: AvalonTeammatePart | null;
} {
  if (address === "") return { key: null, part: null };
  const part = AVALON_TEAMMATE_PARTS.find((one) => address.endsWith(`/${one}`)) ?? null;
  return { key: part === null ? address : address.slice(0, -(part.length + 1)), part };
}
