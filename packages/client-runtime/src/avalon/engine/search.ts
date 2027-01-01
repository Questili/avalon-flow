import type {
  AvalonEngineQuickAddInput,
  AvalonEngineQuickAddOption,
  AvalonEngineSearchHit,
  AvalonEngineSearchInput,
  AvalonEngineSearchResult,
} from "@t3tools/contracts/avalonEngineSearch";
import { mSource } from "gt-i18n";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type { AtomCommandResult } from "../../state/runtime.ts";
import { createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonFailure } from "../avalonAnswers.ts";
import { AVALON_TYPING_PAUSE_MS } from "../avalonWork.ts";
import { AVALON_ENGINE_COPY } from "./copy.ts";
import { avalonLateness } from "./late.ts";
import type { AvalonLookContext } from "./lookTypes.ts";

const AVALON_ENGINE_SEARCH_LIMIT = 20;
export const AVALON_ENGINE_SEARCH_MAX = 200;

export interface AvalonEngineSearchState {
  readonly text: string;
  readonly hits: ReadonlyArray<AvalonEngineSearchHit> | null;
  readonly more: boolean;
  readonly answered: string;
  readonly loading: boolean;
  readonly failed: { readonly cause: unknown } | null;
}

export const AVALON_ENGINE_SEARCH_INITIAL: AvalonEngineSearchState = {
  text: "",
  hits: null,
  more: false,
  answered: "",
  loading: false,
  failed: null,
};

/** RPC commands for engine-wide search and quick-add options. */
export function makeAvalonEngineSearchClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  return {
    engineSearch: createAvalonRpcCommand<R, ER, "avalon.engine.search", AvalonEngineSearchInput>(
      runtime,
      {
        label: "avalon:engine:search",
        tag: "avalon.engine.search",
      },
    ),
    engineQuickAdd: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.quickAdd",
      AvalonEngineQuickAddInput
    >(runtime, {
      label: "avalon:engine:quickAdd",
      tag: "avalon.engine.quickAdd",
    }),
  };
}
export type AvalonEngineSearchClient = ReturnType<typeof makeAvalonEngineSearchClient>;

/**
 * Debounced, generation-guarded engine search controller. Refused responses clear stale hits so
 * records a viewer lost access to never remain visible under an error.
 */
export function createAvalonEngineSearch(options: {
  readonly read: (input: {
    readonly text: string;
    readonly limit: number;
  }) => Promise<AtomCommandResult<AvalonEngineSearchResult, unknown>>;
  readonly onChange: (state: AvalonEngineSearchState) => void;
  readonly schedule: (run: () => void, ms: number) => () => void;
  readonly limit?: number;
}) {
  const limit = options.limit ?? AVALON_ENGINE_SEARCH_LIMIT;
  let state = AVALON_ENGINE_SEARCH_INITIAL;
  let generation = 0;
  let cancel: (() => void) | null = null;
  const set = (patch: Partial<AvalonEngineSearchState>) => {
    state = { ...state, ...patch };
    options.onChange(state);
  };
  const ask = async () => {
    const mine = ++generation;
    const text = state.text.trim().slice(0, AVALON_ENGINE_SEARCH_MAX);
    const result = await options.read({ text, limit });
    if (mine !== generation) return;
    if (AsyncResult.isSuccess(result)) {
      set({
        hits: result.value.hits,
        more: result.value.more,
        answered: text,
        loading: false,
        failed: null,
      });
    } else if (!avalonFailure(result, "").retry) {
      set({ hits: null, more: false, answered: "", loading: false, failed: { cause: result } });
    } else {
      set({ loading: false, failed: { cause: result } });
    }
  };
  const stop = () => {
    cancel?.();
    cancel = null;
    generation += 1;
  };
  const queue = (ms: number) => {
    stop();
    if (state.text.trim() === "") {
      set({ hits: null, more: false, answered: "", loading: false, failed: null });
      return;
    }
    set({ loading: true, failed: null });
    cancel = options.schedule(() => {
      cancel = null;
      void ask();
    }, ms);
  };
  return {
    setText: (text: string) => {
      if (text === state.text) return;
      set({ text });
      queue(AVALON_TYPING_PAUSE_MS);
    },
    retry: () => queue(0),
    suspend: () => {
      stop();
      set({ hits: null, more: false, answered: "", loading: false, failed: null });
    },
    dispose: stop,
    resume: () => {
      if (state.loading) queue(0);
    },
  };
}

export interface AvalonEngineSearchGroup {
  /** Null holds the finished ones of every Space. */
  readonly space: string | null;
  readonly spaceName: string | null;
  readonly hits: ReadonlyArray<AvalonEngineSearchHit>;
}

/** Groups ranked hits by Space, the highest-ranked Space first and the finished ones last. */
export function avalonEngineSearchGroups(
  hits: ReadonlyArray<AvalonEngineSearchHit>,
): ReadonlyArray<AvalonEngineSearchGroup> {
  const bySpace = new Map<
    string,
    { readonly spaceName: string; hits: Array<AvalonEngineSearchHit> }
  >();
  // One asked for by its number leads though it is finished.
  const isPast = (hit: AvalonEngineSearchHit) =>
    hit.done === true && !(hit === hits[0] && hit.matchBy === "key");
  const past = hits.filter(isPast);
  for (const hit of hits) {
    if (isPast(hit)) continue;
    let group = bySpace.get(hit.space);
    if (group === undefined) {
      group = { spaceName: hit.spaceName, hits: [] };
      bySpace.set(hit.space, group);
    }
    group.hits.push(hit);
  }
  return [
    ...[...bySpace.entries()].map(([space, { spaceName, hits: items }]) => ({
      space,
      spaceName,
      hits: items,
    })),
    ...(past.length === 0 ? [] : [{ space: null, spaceName: null, hits: past }]),
  ];
}

/** What to say of a record found from a list of its Space: its kind only where it isn't that list's. */
export const avalonFoundLine = (hit: AvalonEngineSearchHit, kind: string): string =>
  [hit.kind === kind ? null : hit.kindLabel, hitNumber(hit), hit.snippet]
    .filter((part) => part !== null && part !== undefined && part !== "")
    .join(" · ");

/** Compact metadata shown beside a search hit without repeating a serial that is already the title. */
/** The number people know a record by; a record without one has only its id, which nobody reads. */
const hitNumber = (hit: AvalonEngineSearchHit) =>
  hit.key === hit.title || hit.key === hit.id ? null : hit.key;

/** How late a found record is, as its own row says it; an older host tells only that it is late. */
export function avalonEngineHitLate(
  hit: AvalonEngineSearchHit,
  context: AvalonLookContext,
): string | null {
  if (hit.late !== true || hit.done === true) return null;
  const since = hit.by === undefined ? null : avalonLateness(hit.by, context);
  return since?.late ?? (context.m ?? mSource)(AVALON_ENGINE_COPY.late);
}

export function avalonEngineHitMeta(hit: AvalonEngineSearchHit): string {
  return [hit.kindLabel, hitNumber(hit), hit.stage]
    .filter((part): part is string => part !== null && part !== undefined && part !== "")
    .join(" · ");
}

export function avalonEngineHitLabel(hit: AvalonEngineSearchHit, late: string | null): string {
  return [hit.title, late, hit.spaceName, hit.kindLabel, hitNumber(hit), hit.stage]
    .filter((part): part is string => part !== null && part !== undefined && part !== "")
    .join(", ");
}

export function avalonEngineQuickAddDescription(option: AvalonEngineQuickAddOption): string {
  return option.prefilled.length > 0
    ? `${option.spaceName} · ${option.prefilled.join(", ")}`
    : option.spaceName;
}

const ENGINE_PATH = /^\/avalon\/[^/]+\/[^/]+\/engine\/([a-z][a-z0-9_]{0,59})\/?$/;

/** Reads the Space and open record from a live engine URL so quick-add fills in context. */
export function avalonEnginePageContext(
  pathname: string,
  search = "",
): { readonly space?: string; readonly record?: string } {
  const match = ENGINE_PATH.exec(pathname);
  if (match === null) return {};
  const space = match[1]!;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const record = params.get("record")?.trim();
  return {
    space,
    ...(record && record.length <= 120 ? { record } : {}),
  };
}

/** Filters quick-add options by plain search words (used on phone search). */
export function avalonEngineQuickAddMatches(
  options: ReadonlyArray<AvalonEngineQuickAddOption>,
  text: string,
): ReadonlyArray<AvalonEngineQuickAddOption> {
  const words = text
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  if (words.length === 0) return [];
  return options.filter((option) => {
    const haystack =
      `add new create ${option.doable.label} ${option.one} ${option.many} ${option.spaceName}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
