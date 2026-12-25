import type { AvalonListLook } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import type {
  AvalonEngineListBlock,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { createContext, useContext, useEffect, useRef } from "react";

import type { EngineHost } from "./engineHost";

export interface EngineRowSeed {
  readonly row: AvalonEngineRow;
  readonly columns: AvalonEngineListBlock["columns"];
}

export const EngineSeedContext = createContext<((seed: EngineRowSeed) => void) | null>(null);

export function useEngineOpenRow(host: EngineHost, look: AvalonListLook) {
  const seed = useContext(EngineSeedContext);
  return (row: AvalonEngineRow) => {
    const columns = look.block.columns.filter(
      ({ name }) =>
        name !== "stage" &&
        row.cells[name] !== undefined &&
        !(name === look.titleColumn?.name && row.cells[name] === row.title),
    );
    seed?.({ row, columns });
    host.open(row);
  };
}

/** A list grants no record actions, even when the row has its own buttons. */
export function engineRowPage(
  home: AvalonEnginePageView,
  { row, columns }: EngineRowSeed,
): AvalonEnginePageView {
  const stage = row.stage ?? row.cells.stage;
  return {
    space: home.space,
    seq: home.seq,
    screen: { id: home.screen.id, title: row.title },
    about: { row, can: [], ...(typeof stage === "string" ? { stage } : {}) },
    blocks: [{ _tag: "record", id: row.id, row, columns }],
  };
}

const rowAt = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>("[data-avalon-row]") : null;

/** Rows, tables, boards and calendars all mark their openers with the same record id. */
export function useEnginePrefetch(prefetch: ((record: string) => void) | undefined) {
  const cancel = useRef<() => void>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel the pending hover when leaving the Space
  useEffect(() => () => cancel.current?.(), []);
  if (prefetch === undefined) return {};
  return {
    onMouseOver(event: React.MouseEvent) {
      const row = rowAt(event.target);
      if (row === rowAt(event.relatedTarget)) return;
      cancel.current?.();
      const id = row?.dataset.avalonRow;
      if (id !== undefined)
        cancel.current = scheduleAvalonBounded({ delayMs: 120, maxRuns: 1 }, () => prefetch(id));
    },
    onMouseOut(event: React.MouseEvent) {
      if (rowAt(event.target) !== rowAt(event.relatedTarget)) cancel.current?.();
    },
    onFocus(event: React.FocusEvent) {
      cancel.current?.();
      const id = rowAt(event.target)?.dataset.avalonRow;
      if (id !== undefined) prefetch(id);
    },
  };
}
