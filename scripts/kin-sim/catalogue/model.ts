import type { CatalogueEntry, Role } from "../types.ts";

export const roles = ["owner", "co-owner", "lead", "teammate"] as const satisfies readonly Role[];
export const builds = ["web-kin-only", "web-full", "desktop", "phone-kin-only"] as const;
export type Build = (typeof builds)[number];

export interface InventoryEntry extends CatalogueEntry {
  readonly builds: readonly Build[];
  readonly product: "avalon-flow" | "t3-coding";
  readonly label: string;
  readonly roleEvidence: string;
  readonly platform?: "ios" | "android" | "macos";
  readonly prerequisite?: string;
}

export type LegacyResolution = { readonly id: string } | { readonly excluded: string };
export type Aliases = Readonly<Record<string, LegacyResolution>>;
