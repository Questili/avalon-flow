import {
  useAvalonSeenBy,
  useAvalonTypingText,
  type AvalonGroupLive,
} from "@t3tools/client-runtime/avalon/react/avalonGroupLiveHooks";
import { useMessages } from "gt-react";

import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { cn } from "../lib/utils";

/** Who else is typing, one static line where the agents' working lines sit. */
export function AvalonTypingLine(props: { readonly live: AvalonGroupLive }) {
  const text = useAvalonTypingText(props.live, useMessages());
  if (text === "") return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className="mx-auto flex h-7 w-full max-w-4xl items-center truncate px-5 text-muted-foreground text-xs"
    >
      {text}
    </p>
  );
}

/** Under the viewer's own latest message: one or two names, else a count with the names a tap away. */
export function AvalonSeenByLine(props: { readonly live: AvalonGroupLive; readonly seq: number }) {
  const { text, names } = useAvalonSeenBy(props.live, props.seq, useMessages());
  if (text === "") return null;
  const line = "px-1 text-xs text-muted-foreground";
  if (names === null) return <p className={line}>{text}</p>;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={150}
        render={
          <button
            type="button"
            className={cn(
              line,
              "rounded-md outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset",
            )}
          />
        }
      >
        {text}
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" padding="compact" touchBackdrop>
        <p className="max-h-60 max-w-72 overflow-y-auto text-sm">{names}</p>
      </PopoverPopup>
    </Popover>
  );
}
