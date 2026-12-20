import type { KinConnectionPreset } from "@t3tools/contracts";

import { GitHubIcon, GoogleIcon } from "../components/Icons";

export type KinConnectionBrand = "google" | "microsoft" | "github";

const BRAND_BY_PRESET: Readonly<Record<string, KinConnectionBrand>> = {
  google: "google",
  microsoft: "microsoft",
  github: "github",
};

export function kinConnectionBrandKind(
  preset: KinConnectionPreset | KinConnectionBrand | string | null | undefined,
): KinConnectionBrand | null {
  return preset == null ? null : (BRAND_BY_PRESET[preset] ?? null);
}

/** Crisp brand SVGs for third-party connection rows and menus on web. */
export function KinConnectionIcon(props: {
  readonly service: KinConnectionBrand;
  readonly className?: string;
}) {
  const className = props.className ?? "size-4 shrink-0 opacity-100";
  if (props.service === "google") {
    return <GoogleIcon aria-hidden="true" className={className} />;
  }
  if (props.service === "microsoft") {
    return (
      // oxlint-disable shadcn/no-raw-colors -- official Microsoft four-square brand colors
      <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
        <rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" />
        <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" />
        <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" />
        <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" />
      </svg>
      // oxlint-enable shadcn/no-raw-colors
    );
  }
  return <GitHubIcon aria-hidden="true" className={`${className} text-foreground`} />;
}
