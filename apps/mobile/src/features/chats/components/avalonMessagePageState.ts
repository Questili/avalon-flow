import {
  avalonBriefFold,
  avalonPageCut,
  avalonPageView,
} from "@t3tools/client-runtime/avalon/avalonMessagePage";

export interface AvalonRegularPageViewState {
  readonly collapsible: boolean;
  readonly folded: boolean;
  readonly shown: string | undefined;
  readonly foldFrom: number;
  readonly toggle: null | {
    readonly action: "readMore" | "showLess";
    readonly expanded: boolean;
    readonly nextExpanded: boolean;
    readonly notifyCollapse: boolean;
  };
}

/**
 * Resolves fold/expand state for a regular (non-brief) message page so clipped long pages expose
 * both Read more and Show less (with collapse scroll-back), matching brief cards.
 */
export function resolveAvalonRegularPageState(
  body: string,
  expanded: boolean,
): AvalonRegularPageViewState {
  const initialCut = avalonPageCut(body);
  const fold = initialCut?.clip === true ? avalonBriefFold(body, false) : null;
  const collapsible = fold !== null && fold.hidden > 0;
  const folded = collapsible && !expanded;
  const cut = expanded ? null : initialCut;
  const sections = avalonPageView(body).sections.length;
  return {
    collapsible,
    folded,
    shown: folded ? fold.preview : undefined,
    foldFrom: cut?.shown ?? sections,
    toggle: !collapsible
      ? null
      : {
          action: folded ? "readMore" : "showLess",
          expanded: !folded,
          nextExpanded: folded,
          notifyCollapse: !folded,
        },
  };
}
