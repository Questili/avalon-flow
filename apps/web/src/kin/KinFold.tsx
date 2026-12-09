import { kinFoldStart, type KinFold } from "@t3tools/client-runtime/kin/kinFold";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";

/**
 * Long text shown by its start, the whole of it a Show more away, as a workflow's summary folds:
 * a long message, a card's detail. Short text shows whole with no button.
 */
export function KinFoldText(props: {
  readonly text: string;
  /** Null shows it whole, as a card still waiting for its answer does. */
  readonly fold: KinFold | null;
  readonly children: (shown: string) => ReactNode;
}) {
  const gt = useGT();
  const [whole, setWhole] = useState(false);
  const start = props.fold === null ? null : kinFoldStart(props.text, props.fold);
  if (start === null) return props.children(props.text);
  return (
    <>
      {props.children(whole ? props.text : `${start}…`)}
      <button
        type="button"
        aria-expanded={whole}
        className="mt-1 self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        onClick={() => setWhole((current) => !current)}
      >
        {whole ? gt`Show less` : gt`Show more`}
      </button>
    </>
  );
}
