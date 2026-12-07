export type BrandProfile = "web" | "desktop" | "phone";

export interface SimBrand {
  readonly variant: "avalon-flow" | "unbranded";
  readonly profile: BrandProfile;
  readonly sourceCommit: string;
  readonly brandingDigest?: string;
  readonly scopes: ReadonlyArray<string>;
  readonly switches: Readonly<Record<string, string>>;
}

export function brandState(
  sourceCommit: string,
  profile: BrandProfile,
  brandingDigest?: string,
): SimBrand {
  const branded = brandingDigest !== undefined;
  return {
    variant: branded ? "avalon-flow" : "unbranded",
    profile,
    sourceCommit,
    ...(branded ? { brandingDigest } : {}),
    scopes: branded ? (profile === "web" ? ["web", "host"] : ["full"]) : [],
    switches:
      profile === "web"
        ? { VITE_KIN_WEB_ONLY: branded ? "1" : "0" }
        : profile === "phone"
          ? { EXPO_PUBLIC_KIN_ONLY: branded ? "1" : "0" }
          : {},
  };
}

export function sameBrand(a: SimBrand | undefined, b: SimBrand | undefined) {
  return (
    a !== undefined &&
    b !== undefined &&
    a.variant === b.variant &&
    a.profile === b.profile &&
    a.sourceCommit === b.sourceCommit &&
    a.brandingDigest === b.brandingDigest &&
    a.scopes.join(",") === b.scopes.join(",") &&
    JSON.stringify(a.switches) === JSON.stringify(b.switches)
  );
}
