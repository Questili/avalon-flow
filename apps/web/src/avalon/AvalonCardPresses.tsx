import { useAvalonPressGuard } from "@t3tools/client-runtime/avalon/react/avalonPressGuard";
import { type KeyboardEvent, type ReactNode, type SyntheticEvent, useRef } from "react";

/**
 * A row of card buttons that takes no press until they have stood a moment (`avalonCardPress.ts`).
 * The buttons look and keep focus as ever. A screen reader's or a switch's press has no place under
 * a finger, so it always counts; a key counts once, however long it is held.
 */
export function AvalonCardPresses(props: {
  /** Names the buttons in the row; another name is another row. */
  readonly row: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const guard = useAvalonPressGuard(props.row);
  const began = useRef<number | null>(null);
  /** When Space went down: its button acts only as it is let go. */
  const space = useRef<number | null>(null);
  const drop = (event: SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div
      className={props.className}
      onPointerDownCapture={(event) => {
        began.current = event.timeStamp;
      }}
      onClickCapture={(event) => {
        // No count of clicks means no finger or mouse: a key (below), a screen reader or a switch.
        const at = event.detail === 0 ? space.current : (began.current ?? event.timeStamp);
        began.current = null;
        space.current = null;
        if (at !== null && !guard.takes(at)) drop(event);
      }}
      onKeyDownCapture={(event: KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        if (event.repeat || !guard.takes(event.timeStamp)) drop(event);
        else space.current = event.key === " " ? event.timeStamp : null;
      }}
    >
      {props.children}
    </div>
  );
}
