import { avalonFoldStart, type AvalonFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { useGT } from "gt-react";
import { useLayoutEffect, useState, type ReactNode } from "react";

import { observeResize } from "../lib/observeResize";
import { AvalonCardPresses } from "./AvalonCardPresses";

/**
 * Long text shown by its start, the whole of it a Show more away, as a workflow's summary folds:
 * a long message, a card's detail. Short text shows whole with no button. With `drawn`, the start
 * is also clipped to that many drawn lines, however the width wraps it.
 */
export function AvalonFoldText(props: {
  readonly text: string;
  /** Null shows it whole, as a card still waiting for its answer does. */
  readonly fold: AvalonFold | null;
  readonly children: (shown: string) => ReactNode;
}) {
  const gt = useGT();
  const [whole, setWhole] = useState(false);
  const [over, setOver] = useState(false);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const start = props.fold === null ? null : avalonFoldStart(props.text, props.fold);
  const drawn = props.fold?.drawn;
  const clipped = drawn !== undefined && !whole;
  const shown = whole || start === null ? props.text : `${start}…`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- how tall the text draws is the browser's layout: measured before paint, again as the width changes
  useLayoutEffect(() => {
    if (box === null || content === null) return;
    const measure = () =>
      setOver(content.getBoundingClientRect().height > box.getBoundingClientRect().height + 1);
    measure();
    // The box changes height when it unfolds or folds again; the text, when the width wraps it.
    return observeResize([content, box], measure);
  }, [box, content]);
  if (drawn === undefined && start === null) return props.children(props.text);
  const folds = start !== null || (clipped && over) || (whole && drawn !== undefined);
  return (
    <>
      {drawn === undefined ? (
        props.children(shown)
      ) : (
        <div
          ref={setBox}
          className="min-w-0 overflow-hidden"
          style={clipped ? { maxHeight: `${drawn}lh` } : undefined}
        >
          <div ref={setContent}>{props.children(shown)}</div>
        </div>
      )}
      {!folds ? null : (
        // Folding slides what is below up to the finger, such as a card's Send.
        <AvalonCardPresses row={whole ? "whole" : "start"} className="contents">
          <button
            type="button"
            aria-expanded={whole}
            className="mt-1 self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
            onClick={() => setWhole((current) => !current)}
          >
            {whole ? gt`Show less` : gt`Show more`}
          </button>
        </AvalonCardPresses>
      )}
    </>
  );
}
