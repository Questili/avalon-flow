import type { KinEngineListBlock, KinEnginePageView } from "@t3tools/contracts";
import type { ReactNode } from "react";

import type { KinWorkTarget } from "../state/useKinWork";
import { useKinEngineList } from "./useKinEngine";

/** One list as its reader has narrowed it, and the ways to narrow it or read on. */
export type EngineListState = Pick<
  ReturnType<typeof useKinEngineList>,
  | "block"
  | "fresh"
  | "query"
  | "setQuery"
  | "loading"
  | "failed"
  | "retry"
  | "more"
  | "hold"
  | "showNew"
>;
export type EngineLists = ReadonlyMap<string, EngineListState>;
/** The page whose lists are read. */
export interface EnginePlace {
  readonly target: KinWorkTarget;
  readonly record?: string | undefined;
}

/** A list exactly as its page has it, for a draft: there is no host to ask for more. */
const fixedList = (block: KinEngineListBlock): EngineListState => ({
  block,
  fresh: 0,
  query: {},
  setQuery: () => {},
  loading: false,
  failed: null,
  retry: () => {},
  more: null,
  hold: () => {},
  showNew: () => {},
});

interface Props {
  readonly page: KinEnginePageView;
  /** Null for a page whose lists stay as they are. */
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
  readonly blocks: ReadonlyArray<KinEngineListBlock>;
  readonly held: EngineLists;
};

function NextList(props: Step) {
  const { blocks, children, held, page, place } = props;
  const [block, ...rest] = blocks;
  if (block === undefined) return children(held);
  const next = (state: EngineListState) => (
    <NextList {...props} blocks={rest} held={new Map([...held, [block.id, state]])} />
  );
  return place === null ? (
    next(fixedList(block))
  ) : (
    <LiveList key={block.id} page={page} place={place} block={block}>
      {next}
    </LiveList>
  );
}

function LiveList(props: {
  readonly page: KinEnginePageView;
  readonly place: EnginePlace;
  readonly block: KinEngineListBlock;
  readonly children: (state: EngineListState) => ReactNode;
}) {
  const { page, place } = props;
  return props.children(
    useKinEngineList(
      place.target,
      {
        space: page.space.space,
        screen: page.screen.id,
        ...(place.record === undefined ? {} : { record: place.record }),
      },
      props.block,
      page.seq,
    ),
  );
}
