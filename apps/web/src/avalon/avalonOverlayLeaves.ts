/** Overlays that left the page in this change, each with how to put it back to close. */
let leaving: Array<() => void> = [];

/**
 * A ref for a mark inside a dialog's or a sheet's popup. One that is taken off the page while it
 * is still open, by a page change or a parent that no longer draws it, never gets to close. It
 * goes back for as long as its own closing motion takes, out of reach of the pointer, the
 * keyboard and screen readers.
 */
export function avalonOverlayLeaves(mark: HTMLElement | null) {
  const popup = mark?.parentElement;
  const portal = mark?.closest<HTMLElement>("[data-base-ui-portal]");
  const parent = portal?.parentElement;
  if (popup == null || portal == null || parent == null) return;
  // Read now: by the time this one is told, the page has begun taking it apart.
  const before = portal.previousElementSibling;
  const parts = [...portal.children];
  const scrolled = new Map<Element, ScrollToOptions>();
  const onScroll = ({ target }: Event) => {
    if (target instanceof Element)
      scrolled.set(target, { top: target.scrollTop, left: target.scrollLeft, behavior: "instant" });
  };
  portal.addEventListener("scroll", onScroll, { capture: true, passive: true });
  return () => {
    portal.removeEventListener("scroll", onScroll, { capture: true });
    if (!popup.hasAttribute("data-open")) return;
    // Taking a frame or a film off the page and back would load it again, and a key typed here is
    // not to stay on the page.
    if (popup.querySelector("iframe, video, audio, webview, [type=password]") !== null) return;
    if (leaving.length === 0) queueMicrotask(close);
    leaving.push(() => {
      if (portal.isConnected || !parent.isConnected) return;
      portal.replaceChildren(...parts);
      portal.inert = true;
      portal.ariaHidden = "true";
      // Where it stood, so what opened in the same step is in front of it.
      if (before?.parentElement === parent) before.after(portal);
      else parent.prepend(portal);
      for (const [one, to] of scrolled) one.scrollTo(to);
      // Its open look has to be there first for the closing one to move from it.
      popup.getBoundingClientRect();
      const moving = [popup, ...parts.filter((one) => one.matches("[data-slot$=-backdrop]"))];
      for (const one of moving) {
        one.removeAttribute("data-open");
        one.setAttribute("data-closed", "");
        one.setAttribute("data-ending-style", "");
      }
      const moves = moving.flatMap((one) => one.getAnimations());
      void Promise.allSettled(moves.map((one) => one.finished)).then(() => portal.remove());
    });
  };
}

/** Runs once React has made the change and before it is painted. */
function close() {
  // One opened from another is told first, and goes back into it.
  const all = leaving.reverse();
  leaving = [];
  for (const putBack of all) putBack();
}
