import { useAvalonSpacePageQuery } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Kit } from "./kit";

export type WorkTools = Kit["listTools"];

export function SpaceWorkTools(props: {
  readonly tools: WorkTools;
  readonly title: string;
  /** What the list is narrowed to past where its page started it; null when nothing is. */
  readonly narrowed: string | null;
  readonly onReset: (text: string) => void;
  readonly children: ReactNode;
}) {
  const reset = useRef(props.onReset);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page's Clear runs the list's latest reset, not the one it was marked with
  useLayoutEffect(() => {
    reset.current = props.onReset;
  });
  const native = props.tools?.native;
  const { narrowed } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page's header marks and clears this list's own narrowing while its controls sit in a closed popup
  useLayoutEffect(() => {
    if (!native || narrowed === null) return;
    const filter = { label: narrowed, reset: (text: string) => reset.current(text) };
    native((held) => [...held, filter]);
    return () => native((held) => held.filter((item) => item !== filter));
  }, [native, narrowed]);
  if (!props.tools) return props.children;
  return props.tools.host
    ? createPortal(
        <div className="flex min-w-0 flex-col gap-2">
          <span className="truncate text-sm font-medium">{props.title}</span>
          {props.children}
        </div>,
        props.tools.host,
      )
    : null;
}

export function useSpaceWorkQuery<Filter extends { readonly text: string }>(
  tools: WorkTools,
  list: { getState(): { filter: Filter }; setFilter(filter: Filter): void },
  text: string,
) {
  const shared = !!tools;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore the kept Work list's own query before its reader detaches
  useLayoutEffect(() => {
    if (!shared) return;
    const original = list.getState().filter.text;
    return () => {
      const filter = list.getState().filter;
      if (filter.text !== original) list.setFilter({ ...filter, text: original });
    };
  }, [list, shared]);
  useAvalonSpacePageQuery(shared, text, (query) =>
    list.setFilter({ ...list.getState().filter, text: query }),
  );
}
