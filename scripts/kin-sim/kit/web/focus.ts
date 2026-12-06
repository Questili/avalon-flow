import { PNG } from "pngjs";
import type { Frame, JSHandle, Page } from "playwright-core";
import type { browserReader } from "./dom.ts";
import { bottom, right } from "./space.ts";
import type { Finding, Rect } from "../../types.ts";

const still = {
  caret: "hide",
  scale: "css",
  style:
    "*, *::before, *::after { transition: none !important; animation-play-state: paused !important; }",
} as const;

// Playwright's error when the document that held a handle has gone; a bug inside the walk is not one.
const lostDocument = (error: unknown) =>
  error instanceof Error &&
  /Execution context was destroyed|because of a navigation|Cannot find context|Target page, context or browser has been closed/.test(
    error.message,
  );

function differentPixels(on: Buffer, off: Buffer, box: Rect) {
  const a = PNG.sync.read(on);
  const b = PNG.sync.read(off);
  if (a.width !== b.width || a.height !== b.height) return null;
  const radius = 8;
  let different = 0;
  for (
    let y = Math.max(0, Math.floor(box.y) - radius);
    y < Math.min(a.height, Math.ceil(bottom(box)) + radius);
    y++
  ) {
    for (
      let x = Math.max(0, Math.floor(box.x) - radius);
      x < Math.min(a.width, Math.ceil(right(box)) + radius);
      x++
    ) {
      const i = (y * a.width + x) * 4;
      if ([0, 1, 2].some((c) => Math.abs(a.data[i + c]! - b.data[i + c]!) >= 24)) different++;
    }
  }
  return different;
}

export async function focusMeasures(
  page: Page,
  reader: JSHandle<ReturnType<typeof browserReader>>,
  findings: Array<Finding>,
) {
  const limit = 32;
  const pixelSampleLimit = 6;
  let pixelSamples = 0;
  const initial = await page.evaluateHandle(
    (r) => ({
      active: r.active(),
      scroll: [...document.querySelectorAll("*")].flatMap((el) =>
        el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth
          ? [{ el, x: el.scrollLeft, y: el.scrollTop }]
          : [],
      ),
      x: window.scrollX,
      y: window.scrollY,
    }),
    reader,
  );
  const order = [];
  const visited = new Set<string>();
  let end: "wrapped" | "document-boundary" | "limit" | "navigated" = "limit";
  // A document that leaves while Tab walks it (a reload, a redirect) ends the walk: the stops
  // after it belong to another page. The caller decides whether that page is the state under test.
  const navigatedTo: string[] = [];
  const onNavigated = (frame: Frame) => {
    if (frame === page.mainFrame()) navigatedTo.push(frame.url());
  };
  page.on("framenavigated", onNavigated);
  const start = await page.evaluateHandle(() => {
    const marker = document.createElement("span");
    marker.tabIndex = 1;
    marker.style.cssText = "position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none";
    const modal = document.activeElement?.closest(':modal, [role="dialog"][aria-modal="true"]');
    (modal ?? document.body).prepend(marker);
    marker.focus({ preventScroll: true });
    return marker;
  });
  let lastStop: Finding["elements"][number] | null = null;
  let restoreError: unknown;
  try {
    for (let i = 0; i < limit; i++) {
      await page.keyboard.press("Tab");
      if (navigatedTo.length) {
        end = "navigated";
        break;
      }
      if (i === 0) await start.evaluate((marker) => marker.remove());
      const stop = await page.evaluate((r) => r.focusStop(), reader);
      if (stop === null) {
        end = "document-boundary";
        break;
      }
      if (visited.has(stop.element.selector) && !stop.inShadow) {
        end = "wrapped";
        break;
      }
      visited.add(stop.element.selector);
      lastStop = stop.element;

      let pixels: number | null = null;
      const sampled = !stop.invisible && !stop.offscreen && pixelSamples < pixelSampleLimit;
      if (sampled) {
        pixelSamples++;
        const target = await page.evaluateHandle((r) => r.active(), reader);
        try {
          const focused = await page.screenshot(still);
          const blurred = await page.evaluate((el) => {
            if (!(el instanceof HTMLElement || el instanceof SVGElement)) return null;
            const before = el.getBoundingClientRect();
            el.blur();
            let active = document.activeElement;
            while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
            const after = el.getBoundingClientRect();
            const moved =
              Math.abs(before.x - after.x) +
              Math.abs(before.y - after.y) +
              Math.abs(before.width - after.width) +
              Math.abs(before.height - after.height);
            return active !== el && el.isConnected && moved <= 1 ? true : null;
          }, target);
          if (blurred)
            pixels = differentPixels(focused, await page.screenshot(still), stop.element.rect);
        } finally {
          await page.evaluate((el) => {
            if (el instanceof HTMLElement || el instanceof SVGElement)
              el.focus({ preventScroll: true });
          }, target);
          await target.dispose();
        }
      }
      const visibleIndicator = pixels === null ? null : pixels >= 4;
      order.push({ order: i + 1, ...stop, changedPixels: pixels, visibleIndicator });
      if (stop.invisible)
        findings.push({
          code: "invisible-focus-stop",
          elements: [stop.element],
          detail: "Reached by Tab, but the element is hidden, clipped, or covered",
        });
      if (stop.offscreen || stop.partiallyOffscreen)
        findings.push({
          code: "offscreen-focus-stop",
          elements: [stop.element],
          detail: stop.offscreen
            ? "Focus remained outside the viewport after Tab"
            : "Only part of the focused element is in the viewport",
        });
      if (visibleIndicator === false)
        findings.push({
          code: "no-focus-indicator",
          elements: [stop.element],
          detail: pixels + " locally changed pixels between focused and unfocused states",
        });
      if (visibleIndicator === null && sampled)
        findings.push({
          code: "focus-indicator-unmeasured",
          elements: [stop.element],
          detail: "Could not blur this stop without moving it or losing it",
        });
    }
  } catch (error) {
    if (!navigatedTo.length) {
      if (!lostDocument(error)) throw error;
      // Chromium reports the lost context before it emits the navigation; wait for that emission.
      await page.waitForEvent("framenavigated", { timeout: 2000 }).catch(() => undefined);
      if (!navigatedTo.length) throw error;
    }
    end = "navigated";
  } finally {
    page.off("framenavigated", onNavigated);
    // A navigated document has no handles to restore or dispose; the old ones die with it.
    try {
      await start.evaluate((marker) => marker.remove());
      await page.evaluate(({ active, scroll, x, y }) => {
        if (active instanceof HTMLElement || active instanceof SVGElement)
          active.focus({ preventScroll: true });
        else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        for (const entry of scroll)
          if (entry.el.isConnected)
            entry.el.scrollTo({ left: entry.x, top: entry.y, behavior: "instant" });
        window.scrollTo({ left: x, top: y, behavior: "instant" });
      }, initial);
    } catch (error) {
      restoreError = error;
    }
    await start.dispose().catch(() => undefined);
    await initial.dispose().catch(() => undefined);
  }
  if (restoreError !== undefined && !navigatedTo.length) throw restoreError;
  if (navigatedTo.length)
    findings.push({
      code: "focus-navigated",
      elements: lastStop === null ? [] : [lastStop],
      detail: `The page navigated to ${navigatedTo.at(-1)} while Tab walked it, so the order stops there`,
    });
  return {
    order,
    end,
    limit,
    pixelSamples,
    pixelSampleLimit,
    ...(navigatedTo.length ? { navigatedTo: navigatedTo.at(-1) } : {}),
  };
}
