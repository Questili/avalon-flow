import { avalonOfflineLine } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonDeviceOffline } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { T, useMessages } from "gt-react";
import type { ComponentProps } from "react";

import { cn } from "../lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";

/** Marks the chat composer, where focus lands when a keyboard press clears a page line. */
export const AVALON_COMPOSER_ATTRIBUTE = "data-avalon-composer";

/**
 * After a keyboard press on `pressed` makes its page line go away: the composer if one is on
 * screen, else the page's main region. Leaves focus alone if it has already moved elsewhere.
 */
export function focusAfterPageLine(pressed: HTMLElement) {
  const at = document.activeElement;
  if (at !== null && at !== document.body && at !== pressed) return;
  const composer = document.querySelector<HTMLElement>(`[${AVALON_COMPOSER_ATTRIBUTE}]`);
  if (composer !== null) return composer.focus();
  const main = document.querySelector<HTMLElement>('main[data-slot="sidebar-inset"]');
  if (main === null) return;
  // Focusable for this one move only, so clicks on the page never focus it.
  main.setAttribute("tabindex", "-1");
  main.addEventListener("blur", () => main.removeAttribute("tabindex"), { once: true });
  main.focus();
}

/** One quiet line across the top of the Avalon page, read out politely and never focused. */
export function AvalonPageLine(props: Omit<ComponentProps<"p">, "className" | "role">) {
  return (
    <p
      role="status"
      // Clears the floating sidebar toggle wherever the page header below makes room for it.
      className={cn(
        "shrink-0 border-b border-border px-4 py-1.5 text-center text-xs text-muted-foreground",
        COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
      )}
      {...props}
    />
  );
}

/** Over a list that is still up after the connection went: which side it is, and what to do. */
export function AvalonOfflineLine(props: { readonly className?: string }) {
  const m = useMessages();
  const deviceOffline = useAvalonDeviceOffline();
  return (
    <p role="status" className={cn("text-xs text-muted-foreground", props.className)}>
      {avalonOfflineLine({ deviceOffline, time: null, reconnect: "none" }, m)}
    </p>
  );
}

/** What a part that loads on first open shows until its code arrives. */
export function AvalonLoadingLine() {
  return (
    <AvalonPageLine>
      <T>Loading…</T>
    </AvalonPageLine>
  );
}
