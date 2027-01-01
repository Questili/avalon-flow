/**
 * An Undo nobody answered, and why: the same one can be run again, and the host takes it once. Any
 * other way an Undo ends is its answer.
 */
export interface AvalonUndoUnanswered {
  readonly again: string;
}

export const avalonUndoIsUnanswered = (how: unknown): how is AvalonUndoUnanswered =>
  typeof how === "object" && how !== null && "again" in how;

/** Why an Undo wasn't done: words alone once the host said no, which trying again won't change. */
export const avalonUndoFailed = (failed: {
  readonly problem: string;
  readonly retry?: boolean | undefined;
}): string | AvalonUndoUnanswered =>
  failed.retry === true ? { again: failed.problem } : failed.problem;
