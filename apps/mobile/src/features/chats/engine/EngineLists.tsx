import type { AvalonEngineListBlock, AvalonEnginePageView } from "@t3tools/contracts/avalonEngine";
import type { ReactNode } from "react";

import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { useAvalonEngineViews } from "./useAvalonEngine";

/** One list as its reader looks at it, and the ways to narrow it, group it or read on. */
export type EngineListState = ReturnType<typeof useAvalonEngineViews>;
export type EngineLists = ReadonlyMap<string, EngineListState>;
/** The page whose lists are read. */
export interface EnginePlace {
  readonly record?: string | undefined;
}

interface Props {
  readonly page: AvalonEnginePageView;
  readonly target: AvalonWorkTarget;
  /** Whose saved views these are. */
  readonly me: string;
  /** Null for a draft: its lists can be looked at, and there is no host to ask for more. */
  readonly place: EnginePlace | null;
  /** The lists of the number pressed on it. */
  readonly behind: ReadonlyArray<AvalonEngineListBlock>;
  readonly children: (lists: EngineLists) => ReactNode;
}

/**
 * Every list's state, handed to one page that draws them as a single scrolling list. Each list
 * keeps its state in a component of its own, so a page may have any number of them.
 */
export function EngineListStates(props: Props) {
  const { behind, children, page } = props;
  const blocks = page.blocks.filter((block) => block._tag === "list");
  // Room for a number's lists is there before one is pressed: the page inside stays the same one.
  const most = Math.max(
    0,
    ...page.blocks.flatMap((block) =>
      (block._tag === "figures" ? block.items : block._tag === "bars" ? block.series : []).map(
        (one) => one.behind?.length ?? 0,
      ),
    ),
  );
  return (
    <NextList {...props} blocks={blocks} held={NO_LISTS}>
      {(lists) => (
        <NextBehind {...props} left={most} blocks={behind} held={NO_LISTS}>
          {(found) => children(found.size > 0 ? found : lists)}
        </NextBehind>
      )}
    </NextList>
  );
}
const NO_LISTS: EngineLists = new Map();

type Step = Props & {
  readonly blocks: ReadonlyArray<AvalonEngineListBlock>;
  readonly held: EngineLists;
};

function NextList(props: Step) {
  const { blocks, children, held } = props;
  const [block, ...rest] = blocks;
  if (block === undefined) return children(held);
  return (
    <OneList key={block.id} {...props} block={block}>
      {(state) => (
        <NextList {...props} blocks={rest} held={new Map([...held, [block.id, state]])} />
      )}
    </OneList>
  );
}

/** Each of these holds one number's list after another's. */
function NextBehind(props: Step & { readonly left: number }) {
  const { blocks, children, held, left } = props;
  const [block, ...rest] = blocks;
  if (left === 0) return children(held);
  return (
    <OneList {...props} block={block ?? NO_LIST} place={block === undefined ? null : props.place}>
      {(state) => (
        <NextBehind
          {...props}
          left={left - 1}
          blocks={rest}
          held={block === undefined ? held : new Map([...held, [block.id, state]])}
        />
      )}
    </OneList>
  );
}
const NO_LIST: AvalonEngineListBlock = {
  _tag: "list",
  id: "none",
  label: "",
  kind: "none",
  views: ["rows"],
  columns: [],
  can: [],
  rows: [],
  count: 0,
  empty: "",
};

function OneList(
  props: Omit<Props, "children"> & {
    readonly block: AvalonEngineListBlock;
    readonly children: (state: EngineListState) => ReactNode;
  },
) {
  const { page, place } = props;
  return props.children(
    useAvalonEngineViews({
      target: props.target,
      viewer: props.me,
      place:
        place === null
          ? undefined
          : {
              space: page.space.space,
              screen: page.screen.id,
              ...(place.record === undefined ? {} : { record: place.record }),
            },
      base: props.block,
      seq: page.seq,
      saves: 0,
      // The page opens those it shows: the others stand behind their tabs.
      shown: false,
    }),
  );
}
