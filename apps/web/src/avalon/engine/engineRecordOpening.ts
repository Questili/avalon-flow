import type { AvalonListLook } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import type {
  AvalonEngineFacts,
  AvalonEngineListBlock,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { createContext, useContext, useEffect, useRef } from "react";

import type { EngineHost } from "./engineHost";

export interface EngineRowSeed {
  readonly row: AvalonEngineRow;
  readonly columns: AvalonEngineListBlock["columns"];
  /** What heads a numbered record, so its page opens under the name its row had. */
  readonly headed?: AvalonEngineFacts["headed"] | undefined;
}

export const EngineSeedContext = createContext<((seed: EngineRowSeed) => void) | null>(null);

export function useEngineOpenRow(host: EngineHost, look: AvalonListLook) {
  const seed = useContext(EngineSeedContext);
  return (row: AvalonEngineRow) => {
    const headed = look.block.facts?.headed;
    const columns = look.block.columns.filter(
      ({ name }) =>
        name !== "stage" &&
        row.cells[name] !== undefined &&
        !([look.titleColumn?.name, headed?.number].includes(name) && row.cells[name] === row.title),
    );
    seed?.({ row, columns, headed });
    host.open(row);
  };
}

/** A list grants no record actions, even when the row has its own buttons. */
export function engineRowPage(
  home: AvalonEnginePageView,
  { row, columns, headed }: EngineRowSeed,
): AvalonEnginePageView {
  const stage = row.stage ?? row.cells.stage;
  return {
    space: home.space,
    seq: home.seq,
    screen: { id: home.screen.id, title: row.title },
    about: {
      row,
      can: [],
      ...(typeof stage === "string" ? { stage } : {}),
      ...(headed === undefined ? {} : { facts: { headed } }),
    },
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
  const enter = (event: React.MouseEvent | React.FocusEvent) => {
    const row = rowAt(event.target);
    if (row === rowAt(event.relatedTarget)) return;
    cancel.current?.();
    const id = row?.dataset.avalonRow;
    if (id !== undefined)
      cancel.current = scheduleAvalonBounded({ delayMs: 120, maxRuns: 1 }, () => prefetch(id));
  };
  const leave = (event: React.MouseEvent | React.FocusEvent) => {
    if (rowAt(event.target) !== rowAt(event.relatedTarget)) cancel.current?.();
  };
  return { onMouseOver: enter, onMouseOut: leave, onFocus: enter, onBlur: leave };
}
