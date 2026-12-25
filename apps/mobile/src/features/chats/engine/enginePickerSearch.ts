/** Stamped picker search state so stale responses and old-query matches are never selectable. */
export type PickerSearchState<T> =
  | { readonly _tag: "reading"; readonly query: string; readonly generation: number }
  | { readonly _tag: "failed"; readonly query: string; readonly generation: number }
  | {
      readonly _tag: "ready";
      readonly query: string;
      readonly generation: number;
      readonly data: T;
    };

export type PickerSearchView<T> =
  | { readonly _tag: "reading" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "ready"; readonly data: T };

export const initialPickerSearch = <T>(query = ""): PickerSearchState<T> => ({
  _tag: "reading",
  query: query.trim(),
  generation: 0,
});

export const beginPickerSearch = <T>(query: string, generation: number): PickerSearchState<T> => ({
  _tag: "reading",
  query: query.trim(),
  generation,
});

/**
 * Applies a finished read only when its `(query, generation)` still matches the latest issued
 * search; stale responses from earlier queries, closed pickers, or superseded retries are dropped.
 */
export function settlePickerSearch<T>(
  state: PickerSearchState<T>,
  result: {
    readonly query: string;
    readonly generation: number;
    readonly data: T | null;
  },
): PickerSearchState<T> {
  const query = result.query.trim();
  if (result.generation !== state.generation || query !== state.query) return state;
  return result.data === null
    ? { _tag: "failed", query, generation: result.generation }
    : { _tag: "ready", query, generation: result.generation, data: result.data };
}

/**
 * What the picker renders for `currentText`: any time the typed query differs from the stamped
 * state (including during debounce and in-flight fetch), previous matches are hidden behind
 * `reading` so stale rows cannot be tapped.
 */
export function pickerSearchView<T>(
  state: PickerSearchState<T>,
  currentText: string,
): PickerSearchView<T> {
  const query = currentText.trim();
  if (state.query !== query) return { _tag: "reading" };
  if (state._tag === "ready") return { _tag: "ready", data: state.data };
  if (state._tag === "failed") return { _tag: "failed" };
  return { _tag: "reading" };
}
