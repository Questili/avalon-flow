/** Imperative first words an agent's option or tool starts with, as the "-ing" form says them. */
export const AVALON_DOING: Readonly<Record<string, string>> = {
  accept: "Accepting",
  add: "Adding",
  approve: "Approving",
  book: "Booking",
  cancel: "Cancelling",
  change: "Changing",
  continue: "Continuing",
  decline: "Declining",
  delete: "Deleting",
  do: "Doing",
  draft: "Drafting",
  file: "Filing",
  finish: "Finishing",
  go: "Going",
  hold: "Holding",
  keep: "Keeping",
  make: "Making",
  merge: "Merging",
  move: "Moving",
  pause: "Pausing",
  pay: "Paying",
  post: "Posting",
  proceed: "Proceeding",
  publish: "Publishing",
  push: "Pushing",
  reject: "Rejecting",
  remind: "Reminding",
  retry: "Retrying",
  run: "Running",
  schedule: "Scheduling",
  send: "Sending",
  ship: "Shipping",
  skip: "Skipping",
  start: "Starting",
  stop: "Stopping",
  try: "Trying",
  use: "Using",
  wait: "Waiting",
};

// Verbs whose last consonant doubles, past the short ones the rule below already catches.
const DOUBLED = new Set(["plan", "scan", "skim", "swap", "trim", "chat", "grab", "step", "drop"]);
// Words a label or a request may start with that aren't verbs to put in "-ing".
const NOT_VERBS = new Set(
  "a an the all my your our new next this that it i we you is are was can could will would should may might must please what how why when where who".split(
    " ",
  ),
);

/**
 * "check" → "Checking", "update" → "Updating", "run" → "Running"; a word already in "-ing"
 * keeps its form. Null for a word that isn't a plain verb, so the caller keeps the label as is.
 */
export function avalonGerund(word: string): string | null {
  const lower = word.toLowerCase();
  if (!/^[a-z]{2,}$/u.test(lower) || NOT_VERBS.has(lower)) return null;
  const known = AVALON_DOING[lower];
  if (known !== undefined) return known;
  const stem = lower.endsWith("ing")
    ? lower
    : lower.endsWith("ie")
      ? `${lower.slice(0, -2)}ying`
      : lower.endsWith("e") && !/(ee|ye|oe)$/u.test(lower)
        ? `${lower.slice(0, -1)}ing`
        : DOUBLED.has(lower) || /^[^aeiou][aeiou][bdgmnprt]$/u.test(lower)
          ? `${lower}${lower.at(-1)}ing`
          : `${lower}ing`;
  return `${stem.charAt(0).toUpperCase()}${stem.slice(1)}`;
}
