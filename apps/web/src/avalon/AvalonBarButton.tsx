import { useState, type ComponentProps, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { observeResize } from "../lib/observeResize";
import { cn } from "~/lib/utils";

/** A bar's button that is only its icon until the bar has room for its words; then pointing at it says them. */
export function AvalonBarButton({
  label,
  words,
  children,
  ...rest
}: {
  readonly label: string;
  /** From which width of the bar its words show, such as `@3xl:inline`. */
  readonly words: string;
  /** Its icon. */
  readonly children: ReactNode;
} & Omit<ComponentProps<typeof Button>, "children" | "aria-label" | "render" | "ref" | "size">) {
  const [iconOnly, setIconOnly] = useState(false);
  return (
    <SharedTooltipTrigger
      label={label}
      disabled={!iconOnly || rest.disabled}
      render={
        <Button
          size="sm"
          aria-label={label}
          {...rest}
          ref={(button: HTMLElement | null) => {
            if (button === null) return;
            // The button, not its words: an inline span has no size to watch.
            return observeResize(button, () =>
              setIconOnly(
                button.querySelector(":scope > span:last-child")?.checkVisibility() === false,
              ),
            );
          }}
        />
      }
    >
      {children}
      <span className={cn("hidden", words)}>{label}</span>
    </SharedTooltipTrigger>
  );
}
