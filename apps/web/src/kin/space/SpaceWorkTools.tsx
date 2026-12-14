import { useKinSpacePageQuery } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import { useLayoutEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Kit } from "./kit";

export type WorkTools = Kit["listTools"];

export function SpaceWorkTools(props: {
  readonly tools: WorkTools;
  readonly title: string;
  readonly children: ReactNode;
}) {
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
  useKinSpacePageQuery(shared, text, (query) =>
    list.setFilter({ ...list.getState().filter, text: query }),
  );
}
