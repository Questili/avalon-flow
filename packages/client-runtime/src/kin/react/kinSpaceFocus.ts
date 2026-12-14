import type {
  KinSpaceFocus,
  KinSpaceField,
  KinSpaceLayout,
  KinSpaceListBlock,
  KinSpaceList,
  KinSpaceSource,
  KinSpaceWhere,
} from "@t3tools/contracts";
import { createContext, useContext, useEffect, useState } from "react";

import {
  kinSpaceReaderViews,
  kinSpaceSavedLayoutKey,
  kinSpaceShownLayout,
  type KinSpacePickedView,
} from "../kinSpaceBlocks.ts";

export function useKinSpacePageViews(revision?: number) {
  const [state, setState] = useState<{
    revision: number | undefined;
    picks: ReadonlyMap<string, KinSpacePickedView>;
  }>({ revision, picks: new Map() });
  if (state.revision !== revision) setState({ revision, picks: new Map() });
  return {
    shown(block: KinSpaceListBlock, fields: readonly KinSpaceField[]) {
      return kinSpaceShownLayout(
        state.revision === revision ? (state.picks.get(block.id) ?? null) : null,
        block,
        kinSpaceReaderViews(block, fields),
      );
    },
    pick(block: KinSpaceListBlock, next: KinSpaceLayout) {
      setState((previous) => ({
        revision,
        picks: new Map(previous.picks).set(block.id, {
          blockId: block.id,
          view: next,
          over: kinSpaceSavedLayoutKey(block),
        }),
      }));
    },
  };
}

export type SpaceFocus = {
  readonly pending?: boolean;
  readonly typed?: KinSpaceFocus | undefined;
  readonly focus: KinSpaceFocus | undefined;
  readonly searchOpen: boolean;
  readonly toggleSearch: () => void;
  readonly search: (list: KinSpaceList, text: string) => void;
  readonly mine: (list: KinSpaceList, onlyMine: boolean) => void;
  readonly filter: (list: KinSpaceList, where: readonly KinSpaceWhere[]) => void;
  readonly clear: () => void;
  readonly active: (source: KinSpaceSource) => boolean;
  readonly select: (source: KinSpaceSource) => void;
};

export const SpaceFocusContext = createContext<SpaceFocus | null>(null);
export function useSpaceFocus() {
  return useContext(SpaceFocusContext);
}

/**
 * Inside a Space a list's search text is the page's query, so clearing it leaves the list's other
 * narrowing (owner, view, client, project) as it was. Outside a Space the list keeps its own.
 */
export function useKinSpacePageQuery(
  inline: boolean | undefined,
  text: string,
  apply: (query: string) => void,
) {
  const query = useSpaceFocus()?.typed?.query ?? "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list reads from the host for its filter; the page's search lives outside it
  useEffect(() => {
    if (inline && text !== query) apply(query);
  }, [inline, text, query, apply]);
}

export function useKinSpaceFocus(): SpaceFocus {
  const [focus, setFocus] = useState<KinSpaceFocus>();
  const [searchOpen, setSearch] = useState(false);
  const patch = (list: KinSpaceList, update: Partial<KinSpaceFocus>) => {
    setFocus((previous) => {
      const same = previous?.list === list || update.query !== undefined;
      const values = { ...(same ? previous : { query: previous?.query }), ...update };
      return values.where?.length || values.mine || values.query
        ? {
            list: update.query !== undefined && previous ? previous.list : list,
            ...(values.where?.length ? { where: values.where } : {}),
            ...(values.mine ? { mine: true } : {}),
            ...(values.query ? { query: values.query, pageSearch: true as const } : {}),
          }
        : undefined;
    });
  };
  const active = (source: KinSpaceSource) =>
    focus?.list === source.list &&
    !!source.where?.length &&
    JSON.stringify(focus.where) === JSON.stringify(source.where);
  return {
    focus,
    typed: focus,
    searchOpen,
    toggleSearch: () => {
      if (searchOpen && focus) patch(focus.list, { query: "" });
      setSearch(!searchOpen);
    },
    search: (list, text) => patch(list, { query: text.slice(0, 256) }),
    mine: (list, mine) => patch(list, { mine }),
    filter: (list, where) => patch(list, { where }),
    clear: () => {
      setFocus(undefined);
      setSearch(false);
    },
    active,
    select: (source) => patch(source.list, { where: active(source) ? [] : (source.where ?? []) }),
  };
}
