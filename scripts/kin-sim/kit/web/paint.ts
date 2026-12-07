import type { Page } from "playwright-core";
import type { Screen } from "./dom.ts";

export async function paintOrder(page: Page, screen: Screen) {
  if (page.context().browser()?.browserType().name() !== "chromium") return null;
  const cdp = await page.context().newCDPSession(page);
  try {
    const { documents, strings } = await cdp.send("DOMSnapshot.captureSnapshot", {
      computedStyles: [],
      includePaintOrder: true,
    });
    const main = documents[0];
    if (!main) return null;
    const { nodes, layout } = main;
    const ordinal = new Map<number, number>();
    const skipped = new Set([
      ...(nodes.pseudoType?.index ?? []),
      ...(nodes.shadowRootType?.index ?? []),
    ]);
    for (const [i, kind] of (nodes.nodeType ?? []).entries()) {
      if (skipped.has(nodes.parentIndex?.[i] ?? -1)) skipped.add(i);
      if (kind !== 1 || skipped.has(i)) continue;
      const n = screen.nodes[ordinal.size];
      if (n?.tag.toLowerCase() !== strings[nodes.nodeName?.[i] ?? -1]?.toLowerCase()) return null;
      ordinal.set(i, ordinal.size);
    }
    if (ordinal.size !== screen.nodes.length) return null;
    const order = new Map<number, { readonly paint: number; readonly context: boolean }>();
    const contexts = new Set(layout.stackingContexts.index);
    for (const [i, element] of layout.nodeIndex.entries()) {
      const id = ordinal.get(element);
      const paint = layout.paintOrders?.[i];
      if (id !== undefined && paint !== undefined && !order.has(id))
        order.set(id, { paint, context: contexts.has(i) });
    }
    return order;
  } finally {
    await cdp.detach();
  }
}
