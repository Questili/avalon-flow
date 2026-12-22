import type {
  KinEngineQuickAddInput,
  KinEngineQuickAddOption,
  KinEngineResolveKeyInput,
  KinEngineSearchHit,
  KinEngineSearchInput,
  KinEngineSearchResult,
} from "@t3tools/contracts";
import { AsyncResult, type Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type { AtomCommandResult } from "../../state/runtime.ts";
import { createKinRpcCommand } from "../kinAccess.ts";
import { kinFailure } from "../kinAnswers.ts";
import { KIN_TYPING_PAUSE_MS } from "../kinWork.ts";

export const KIN_ENGINE_SEARCH_LIMIT = 20;
export const KIN_ENGINE_SEARCH_MAX = 200;

export interface KinEngineSearchState {
  readonly text: string;
  readonly includeDone: boolean;
  readonly hits: ReadonlyArray<KinEngineSearchHit> | null;
  readonly more: boolean;
  readonly answered: string;
  readonly loading: boolean;
  readonly failed: { readonly cause: unknown } | null;
}

export const KIN_ENGINE_SEARCH_INITIAL: KinEngineSearchState = {
  text: "",
  includeDone: false,
  hits: null,
  more: false,
  answered: "",
  loading: false,
  failed: null,
};

/** RPC commands for engine-wide search, quick-add options, and short-key resolution. */
export function makeKinEngineSearchClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  return {
    engineSearch: createKinRpcCommand<R, ER, "kin.engine.search", KinEngineSearchInput>(runtime, {
      label: "kin:engine:search",
      tag: "kin.engine.search",
    }),
    engineQuickAdd: createKinRpcCommand<R, ER, "kin.engine.quickAdd", KinEngineQuickAddInput>(
      runtime,
      {
        label: "kin:engine:quickAdd",
        tag: "kin.engine.quickAdd",
      },
    ),
    engineResolveKey: createKinRpcCommand<R, ER, "kin.engine.resolveKey", KinEngineResolveKeyInput>(
      runtime,
      {
        label: "kin:engine:resolveKey",
        tag: "kin.engine.resolveKey",
      },
    ),
  };
}
export type KinEngineSearchClient = ReturnType<typeof makeKinEngineSearchClient>;

/**
 * Debounced, generation-guarded engine search controller. Refused responses clear stale hits so
 * records a viewer lost access to never remain visible under an error.
 */
export function createKinEngineSearch(options: {
  readonly read: (input: {
    readonly text: string;
    readonly includeDone: boolean;
    readonly limit: number;
  }) => Promise<AtomCommandResult<KinEngineSearchResult, unknown>>;
  readonly onChange: (state: KinEngineSearchState) => void;
  readonly schedule: (run: () => void, ms: number) => () => void;
  readonly initialIncludeDone?: boolean;
  readonly limit?: number;
}) {
  const limit = options.limit ?? KIN_ENGINE_SEARCH_LIMIT;
  let state: KinEngineSearchState = {
    ...KIN_ENGINE_SEARCH_INITIAL,
    includeDone: options.initialIncludeDone ?? false,
  };
  let generation = 0;
  let cancel: (() => void) | null = null;
  const set = (patch: Partial<KinEngineSearchState>) => {
    state = { ...state, ...patch };
    options.onChange(state);
  };
  const ask = async () => {
    const mine = ++generation;
    const text = state.text.trim().slice(0, KIN_ENGINE_SEARCH_MAX);
    const result = await options.read({ text, includeDone: state.includeDone, limit });
    if (mine !== generation) return;
    if (AsyncResult.isSuccess(result)) {
      set({
        hits: result.value.hits,
        more: result.value.more,
        answered: text,
        loading: false,
        failed: null,
      });
    } else if (kinFailure(result, "").kind === "refused") {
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
      queue(KIN_TYPING_PAUSE_MS);
    },
    setIncludeDone: (includeDone: boolean) => {
      if (includeDone === state.includeDone) return;
      set({ includeDone });
      queue(0);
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

export interface KinEngineSearchGroup {
  readonly space: string;
  readonly spaceName: string;
  readonly hits: ReadonlyArray<KinEngineSearchHit>;
}

/** Groups ranked hits by Space while keeping the highest-ranked Space first. */
export function kinEngineSearchGroups(
  hits: ReadonlyArray<KinEngineSearchHit>,
): ReadonlyArray<KinEngineSearchGroup> {
  const bySpace = new Map<
    string,
    { readonly spaceName: string; hits: Array<KinEngineSearchHit> }
  >();
  for (const hit of hits) {
    let group = bySpace.get(hit.space);
    if (group === undefined) {
      group = { spaceName: hit.spaceName, hits: [] };
      bySpace.set(hit.space, group);
    }
    group.hits.push(hit);
  }
  return [...bySpace.entries()].map(([space, { spaceName, hits: items }]) => ({
    space,
    spaceName,
    hits: items,
  }));
}

/** Compact metadata shown beside a search hit without repeating a serial that is already the title. */
/** The number people know a record by; a record without one has only its id, which nobody reads. */
const hitNumber = (hit: KinEngineSearchHit) =>
  hit.key === hit.title || hit.key === hit.id ? null : hit.key;

export function kinEngineHitMeta(hit: KinEngineSearchHit): string {
  return [hit.kindLabel, hitNumber(hit), hit.stage]
    .filter((part): part is string => part !== null && part !== undefined && part !== "")
    .join(" · ");
}

export function kinEngineHitLabel(hit: KinEngineSearchHit): string {
  return [hit.title, hit.spaceName, hit.kindLabel, hitNumber(hit), hit.stage]
    .filter((part): part is string => part !== null && part !== undefined && part !== "")
    .join(", ");
}

export function kinEngineQuickAddDescription(option: KinEngineQuickAddOption): string {
  return option.prefilled.length > 0
    ? `${option.spaceName} · ${option.prefilled.join(", ")}`
    : option.spaceName;
}

const ENGINE_PATH = /^\/kin\/[^/]+\/[^/]+\/engine\/([a-z][a-z0-9_]{0,59})\/?$/;

/** Reads the Space and open record from a live engine URL so quick-add fills in context. */
export function kinEnginePageContext(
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
export function kinEngineQuickAddMatches(
  options: ReadonlyArray<KinEngineQuickAddOption>,
  text: string,
): ReadonlyArray<KinEngineQuickAddOption> {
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
