import type { Page } from "playwright-core";
import type { SimScenario } from "../types.ts";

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

export async function verifyWebVariant(page: Page, variant: WebVariant) {
  const hosted = await page.evaluate(async (url) => {
    const client: { readonly KIN_WEB_ONLY?: boolean } = await import(url);
    return client.KIN_WEB_ONLY;
  }, "/src/kin/kinWebOnly.ts");
  if (hosted !== (variant === "hosted"))
    throw new Error(`Web client build does not match the selected ${variant} variant`);
}
