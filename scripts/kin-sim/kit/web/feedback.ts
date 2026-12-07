/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import type { Page } from "playwright-core";
import type { Feedback, Response, ReviewElement } from "./review.ts";
import type { ScreenNode } from "./geometry.ts";

export async function webFeedback(
  page: Page,
  controls: ReadonlyArray<{ readonly node: ScreenNode; readonly element: ReviewElement }>,
): Promise<Feedback[]> {
  if (controls.length === 0) return [];
  const cdp = await page.context().newCDPSession(page);
  const probes = await page.evaluateHandle(() => {
    const motion = [
      "opacity",
      "transform",
      "scale",
      "translate",
      "rotate",
      "filter",
      "clip-path",
      "animation-name",
    ];
    const paint = [
      "color",
      "background-color",
      "background-image",
      "border-top-color",
      "border-bottom-color",
      "box-shadow",
      "fill",
      "stroke",
      "text-decoration-line",
      "outline",
      "visibility",
      "content",
    ];
    return (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const signature = (node: Element, pseudo?: string) => {
        const css = getComputedStyle(node, pseudo);
        if (pseudo && ["none", "normal"].includes(css.content)) return null;
        return [
          motion.map((property) => css.getPropertyValue(property)).join("|"),
          paint.map((property) => css.getPropertyValue(property)).join("|"),
        ];
      };
      const signatureNodes = [el, ...Array.from(el.querySelectorAll("*")).slice(0, 24)].flatMap(
        (node) => [signature(node), signature(node, "::before"), signature(node, "::after")],
      );
      const r = el.getBoundingClientRect();
      return {
        motion: JSON.stringify([r.width, r.height, ...signatureNodes.map((s) => s?.[0])]),
        paint: JSON.stringify(signatureNodes.map((s) => s?.[1])),
      };
    };
  });
  const noTransitions = await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important; }",
  });
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    const result: Feedback[] = [];
    for (const { node, element } of controls) {
      const { nodeId } = await cdp.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: node.selector,
      });
      const read = () => probes.evaluate((read, selector) => read(selector), node.selector);
      const base = nodeId ? await read() : null;
      const classify = async (forcedPseudoClasses: string[]): Promise<Response> => {
        if (!base) return "unknown";
        await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses });
        const next = await read();
        if (!next) return "unknown";
        if (base.motion !== next.motion) return "scale or motion";
        if (base.paint !== next.paint) return "colour only";
        return "none";
      };
      let pressed: Response, hover: Response, focusVisible: Response;
      try {
        hover = await classify(["hover"]);
        pressed = await classify(["active"]);
        focusVisible = node.focusable
          ? await classify(["focus", "focus-visible"])
          : "not applicable";
      } finally {
        if (nodeId) await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
      }
      const evidence = node.eventFeedback
        ? "Chromium forced CSS states; scripted effects not exercised"
        : "Chromium forced :hover, :active and :focus-visible";
      result.push({
        element,
        pressed: pressed === "none" && node.eventFeedback ? "unknown" : pressed,
        hover,
        focusVisible,
        longPress: node.longPress
          ? pressed === "none" && node.eventFeedback
            ? "unknown"
            : pressed
          : null,
        evidence: node.contextMenu
          ? evidence + "; context-menu handler present (long press not inferred)"
          : evidence,
      });
    }
    return result;
  } finally {
    await noTransitions.evaluate((el) => el.parentNode?.removeChild(el));
    await probes.dispose();
    await cdp.detach();
  }
}
