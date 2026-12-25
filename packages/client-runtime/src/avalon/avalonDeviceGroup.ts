// Pure sign-out group helpers with no runtime imports so TLA-ts models can import them directly.

/** A computer This phone lists, as its Sign out sees it. */
export interface AvalonExitCandidate<Id extends string = string> {
  readonly environmentId: Id;
  readonly label: string;
  /** The team it answered with, live or last saved; null when it never said. */
  readonly team: string | null;
  readonly connected: boolean;
}

/** Every computer the phone `held` is in `left`: the phone has no team now and starts over at Welcome. */
export const avalonLeftEverything = <Id extends string>(
  held: ReadonlyArray<Id>,
  left: ReadonlyArray<Id>,
) => held.every((id) => left.includes(id));

/**
 * What one "Sign out of <team>" leaves: every computer this phone holds for that team, the pressed
 * one first. Leaving only that one would hand its Sign out to the next copy of the team.
 */
export function avalonSignOutGroup<Id extends string>(
  computers: ReadonlyArray<AvalonExitCandidate<Id>>,
  exitId: Id,
): ReadonlyArray<Id> {
  const exit = computers.find((one) => one.environmentId === exitId);
  if (exit === undefined) return [];
  const teamOf = (one: AvalonExitCandidate<Id>) => one.team ?? one.label;
  return [
    exitId,
    ...computers
      .filter((one) => one.environmentId !== exitId && teamOf(one) === teamOf(exit))
      .map((one) => one.environmentId),
  ];
}
