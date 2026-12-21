import type { KinConnectionPreset } from "@t3tools/contracts";

/** The services whose own mark a connection row draws on web and phone. */
export type KinConnectionBrand = "google" | "microsoft" | "github";

const BRAND_BY_PRESET: Readonly<Record<string, KinConnectionBrand>> = {
  google: "google",
  microsoft: "microsoft",
  github: "github",
};

/** The mark for a connection's preset or service id; null draws the generic icon. */
export function kinConnectionBrandKind(
  preset: KinConnectionPreset | KinConnectionBrand | string | null | undefined,
): KinConnectionBrand | null {
  return preset == null ? null : (BRAND_BY_PRESET[preset] ?? null);
}
