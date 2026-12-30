import type { AvalonConnectionPreset } from "@t3tools/contracts/avalonConnections";

/** The services whose own mark a connection row draws on web and phone. */
export type AvalonConnectionBrand = "google" | "microsoft" | "github";

const BRAND_BY_PRESET: Readonly<Record<string, AvalonConnectionBrand>> = {
  google: "google",
  microsoft: "microsoft",
  github: "github",
};

/** The mark for a connection's preset or service id; null draws the generic icon. */
export function avalonConnectionBrandKind(
  preset: AvalonConnectionPreset | AvalonConnectionBrand | string | null | undefined,
): AvalonConnectionBrand | null {
  return preset == null ? null : (BRAND_BY_PRESET[preset] ?? null);
}
