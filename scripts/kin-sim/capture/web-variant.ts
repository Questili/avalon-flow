// @effect-diagnostics nodeBuiltinImport:off -- reads the branding of the disposable checkout.
import * as NodeFSP from "node:fs/promises";
import type { Page } from "playwright-core";
import type { SimScenario } from "../types.ts";

export type WebBrand = "avalon-flow" | "t3-code";
export type WebVariant = "hosted" | "full";
export type WitnessKind = "state-specific" | "settle-text";

const codingSettings = new Set([
  "/settings/chat",
  "/settings/diffs",
  "/settings/voice",
  "/settings/snap-shot",
  "/settings/threads",
  "/settings/browser",
  "/settings/devices",
  "/settings/scheduled-tasks",
  "/settings/projects",
  "/settings/source-control",
  "/settings/worktrees",
  "/settings/archived",
  "/settings/labs",
]);

export function fullOnlyReason(scenario: SimScenario) {
  if (scenario.covers.some((id) => id.endsWith(".variant-task-unknownenvironment")))
    return "The hosted web app hides the task's coding thread and its unpaired-host notice.";
  const pathname = scenario.open.web?.split(/[?#]/, 1)[0]?.replace(/\/$/, "");
  if (
    pathname &&
    (codingSettings.has(pathname) || /^\/(?:threads|draft|projects)(?:\/|$)/.test(pathname))
  )
    return `The hosted web app redirects ${pathname}.`;
  const proof = scenario.webProof;
  if (proof && "fullOnly" in proof && typeof proof.fullOnly === "string") return proof.fullOnly;
  return undefined;
}

const installManifest = new URL("../../../apps/web/public/manifest.webmanifest", import.meta.url);

export async function webBrandAtCheckout(): Promise<WebBrand> {
  const { name } = JSON.parse(await NodeFSP.readFile(installManifest, "utf8")) as { name?: string };
  if (name === "Avalon Flow") return "avalon-flow";
  if (name === "T3 Code") return "t3-code";
  throw new Error("Could not identify the checkout's web branding");
}

export async function visibleT3(page: Page) {
  return page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found = new Set<string>();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      const parent = node.parentElement;
      if (
        !parent ||
        !/\bT3(?:\s+Code)?\b/i.test(text) ||
        !parent.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
          contentVisibilityAuto: true,
        })
      )
        continue;
      const range = document.createRange();
      for (const match of text.matchAll(/\bT3(?:\s+Code)?\b/gi)) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        for (const rect of range.getClientRects()) {
          const left = Math.max(0, rect.left);
          const top = Math.max(0, rect.top);
          const right = Math.min(innerWidth, rect.right);
          const bottom = Math.min(innerHeight, rect.bottom);
          if (left >= right || top >= bottom) continue;
          const front = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
          if (front && parent.contains(front))
            found.add(text.trim().replaceAll(/\s+/g, " ").slice(0, 160));
        }
      }
    }
    return [...found];
  });
}

export async function verifyWebVariant(page: Page, variant: WebVariant, brand: WebBrand) {
  const hosted = await page.evaluate(async (url) => {
    const client: { readonly KIN_WEB_ONLY?: boolean } = await import(url);
    return client.KIN_WEB_ONLY;
  }, "/src/kin/kinWebOnly.ts");
  if (hosted !== (variant === "hosted"))
    throw new Error(`Web client build does not match the selected ${variant} variant`);
  const response = await page.request.get(new URL("/manifest.webmanifest", page.url()).href);
  const served = response.ok() ? ((await response.json()) as { name?: string }).name : undefined;
  if (served !== (brand === "avalon-flow" ? "Avalon Flow" : "T3 Code"))
    throw new Error(`Web client install manifest does not match the selected ${brand} branding`);
}
