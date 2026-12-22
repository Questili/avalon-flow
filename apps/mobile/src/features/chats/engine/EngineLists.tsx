import type { makeKinEngineHooks } from "@t3tools/client-runtime/kin/engine/hooks";
import type { KinEngineListBlock, KinEnginePageView } from "@t3tools/contracts";
import type { ReactNode } from "react";

type Hooks = ReturnType<typeof makeKinEngineHooks>;
/** One list as its reader has narrowed it, and the ways to narrow it or read on. */
export type EngineListState = Pick<
  ReturnType<Hooks["useKinEngineList"]>,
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
export type UseEngineList = (block: KinEngineListBlock, seq: number) => EngineListState;

/** A list exactly as its page has it, for a draft: there is no host to ask for more. */
export const useFixedEngineList: UseEngineList = (block) => ({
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
  readonly useList: UseEngineList;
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

function NextList(
  props: Props & {
    readonly blocks: ReadonlyArray<KinEngineListBlock>;
    readonly held: EngineLists;
  },
) {
  const [block, ...rest] = props.blocks;
  if (block === undefined) return props.children(props.held);
  return <OneList key={block.id} {...props} block={block} blocks={rest} />;
}

function OneList(props: Parameters<typeof NextList>[0] & { readonly block: KinEngineListBlock }) {
  const { useList, block, held, ...rest } = props;
  const state = useList(block, props.page.seq);
  return <NextList {...rest} useList={useList} held={new Map([...held, [block.id, state]])} />;
}
