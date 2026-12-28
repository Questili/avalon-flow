export interface AvalonTaskSteps {
  readonly done: number;
  readonly of: number;
}

/** More parts than this are too thin to count on a phone, so the words say it alone. */
const MOST_PARTS = 20;

/** The count a task's progress line itself gives ("Read 3 of 5 invoices"); null when it gives none. */
export function avalonTaskSteps(progress: string | null): AvalonTaskSteps | null {
  const said = progress?.match(/(?<![\d.,])(\d{1,2}) of (\d{1,2})(?![.,]?\d|%)/);
  if (said == null) return null;
  const [done, of] = [Number(said[1]), Number(said[2])];
  return of < 2 || of > MOST_PARTS || done > of ? null : { done, of };
}
