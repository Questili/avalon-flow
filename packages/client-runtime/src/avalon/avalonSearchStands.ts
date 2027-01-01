/** The most of what is typed that one search sends, as over Spaces (`AVALON_ENGINE_SEARCH_MAX`). */
const AVALON_SEARCH_MAX = 200;

/** The words a search sends for what is typed. */
export const avalonSearchWords = (typed: string) => typed.trim().slice(0, AVALON_SEARCH_MAX);

/**
 * How a search stands for the words typed now. Only `answered` may say nothing matches: an empty
 * list is also what is held while the search is still `looking`, and after it `failed`.
 */
export type AvalonSearchStands =
  | { readonly _tag: "idle" }
  | { readonly _tag: "looking" }
  | { readonly _tag: "failed"; readonly cause: unknown }
  | { readonly _tag: "answered" };

export function avalonSearchStands(
  state: {
    readonly text: string;
    /** The words its hits answer. */
    readonly answered: string;
    readonly failed: { readonly cause: unknown } | null;
  },
  typed: string,
): AvalonSearchStands {
  const words = avalonSearchWords(typed);
  if (words === "") return { _tag: "idle" };
  // The box is ahead of its search for a moment: what failed for earlier words isn't theirs.
  if (state.failed !== null && avalonSearchWords(state.text) === words)
    return { _tag: "failed", cause: state.failed.cause };
  return { _tag: state.answered === words ? "answered" : "looking" };
}
