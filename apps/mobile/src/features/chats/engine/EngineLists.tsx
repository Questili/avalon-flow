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
  readonly children: (lists: EngineLists) => ReactNode;
}

/**
 * Every list's state, handed to one page that draws them as a single scrolling list. Each list
 * keeps its state in a component of its own, so a page may have any number of them.
 */
export function EngineListStates(props: Props) {
  const blocks = props.page.blocks.filter((block) => block._tag === "list");
  return <NextList {...props} blocks={blocks} held={NO_LISTS} />;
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
