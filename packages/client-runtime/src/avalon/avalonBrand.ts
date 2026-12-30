import type { AssetResource } from "@t3tools/contracts/assets";
import type { AvalonAttachment, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_LOGO_MAX_BYTES,
  AVALON_RECIPE_FONTS,
  type AvalonCompanyBrand,
  type AvalonCompanyLogo,
  type AvalonCompanyProfile,
  type AvalonCompanyProfileSetInput,
} from "@t3tools/contracts/avalonFinance";
import { mSource, msg, type M } from "gt-i18n";

export const AVALON_BRAND = {
  title: "Brand",
  detail: "How the company's invoices, receipts and pictures look.",
  logo: "Logo",
  noLogo: "No logo yet.",
  removeLogo: "Remove logo",
  removeTitle: "Remove the logo?",
  removeDetail: "New invoices and receipts are made without it. You can add a logo again later.",
  primary: "Main colour",
  secondary: "Second colour",
  colorPlaceholder: "#RRGGBB",
  font: "Font",
  defaultFont: "Default",
  footer: "Footer line",
  sample: "Sample",
  edit: "Edit brand",
  save: "Save",
  cancel: "Cancel",
  saved: "Saved. New documents use it.",
  badColor: "Use a colour like #1F4E79.",
};

/** Web Settings: the brand as rows, each opening one form. */
export const AVALON_BRAND_SETTINGS = {
  colours: "Colours",
  /** "#1F4E79 and #0F766E"; "Default" where none is set. */
  coloursLine: (main: string | null, second: string | null) =>
    main === null && second === null
      ? AVALON_BRAND.defaultFont
      : [main, second].map((one) => one ?? "default").join(" and "),
  none: "None",
  save: "Save brand",
};

export const AVALON_BRAND_FONTS: ReadonlyArray<AvalonCompanyBrand["font"] & string> =
  AVALON_RECIPE_FONTS;

/** `#abc`, `abc` or `#AABBCC` as `#AABBCC`; `null` when empty; `undefined` when it isn't a colour. */
export function avalonHexColor(text: string): string | null | undefined {
  const typed = text.trim().replace(/^#/, "");
  if (typed === "") return null;
  if (/^[0-9a-f]{3}$/i.test(typed))
    return `#${[...typed].map((digit) => digit + digit).join("")}`.toUpperCase();
  return /^[0-9a-f]{6}$/i.test(typed) ? `#${typed}`.toUpperCase() : undefined;
}

const channel = (hex: string, at: number) => {
  const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/** WCAG contrast of the colour against white paper, 1 to 21. */
function avalonContrastOnWhite(hex: string): number {
  const luminance = 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
  return 1.05 / (luminance + 0.05);
}

/** A line under a colour field: whether text in it reads on white paper. */
export function avalonContrastHint(
  text: string,
): { readonly ok: boolean; readonly text: string } | null {
  const hex = avalonHexColor(text);
  if (hex === null) return null;
  if (hex === undefined) return { ok: false, text: AVALON_BRAND.badColor };
  const ratio = avalonContrastOnWhite(hex);
  const shown = `${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`;
  return ratio >= 4.5
    ? { ok: true, text: `Reads well on white (${shown}).` }
    : { ok: false, text: `Hard to read on white (${shown}). Fine for lines and fills, not text.` };
}

export interface AvalonBrandDraft {
  readonly primaryColor: string;
  readonly secondaryColor: string;
  readonly font: AvalonCompanyBrand["font"];
  readonly footer: string;
}

export const avalonBrandDraftOf = (brand: AvalonCompanyBrand): AvalonBrandDraft => ({
  primaryColor: brand.primaryColor ?? "",
  secondaryColor: brand.secondaryColor ?? "",
  font: brand.font,
  footer: brand.footer ?? "",
});

export const AVALON_BRAND_LABELS: Readonly<Record<keyof AvalonBrandDraft, string>> = {
  primaryColor: AVALON_BRAND.primary,
  secondaryColor: AVALON_BRAND.secondary,
  font: AVALON_BRAND.font,
  footer: AVALON_BRAND.footer,
};

export type AvalonBrandField = "primaryColor" | "secondaryColor" | "footer";

/** What Save sends: only what changed, `null` when nothing did, or why it can't be saved. */
export function avalonBrandInput(
  orgId: AvalonOrgId,
  profile: Pick<AvalonCompanyProfile, "rev" | "brand">,
  draft: AvalonBrandDraft,
):
  | { readonly ok: true; readonly input: AvalonCompanyProfileSetInput | null }
  | { readonly ok: false; readonly problems: Partial<Record<AvalonBrandField, string>> } {
  const current = avalonBrandDraftOf(profile.brand);
  const primaryColor =
    draft.primaryColor === current.primaryColor
      ? profile.brand.primaryColor
      : avalonHexColor(draft.primaryColor);
  const secondaryColor =
    draft.secondaryColor === current.secondaryColor
      ? profile.brand.secondaryColor
      : avalonHexColor(draft.secondaryColor);
  const footer =
    draft.footer === current.footer
      ? profile.brand.footer
      : draft.footer.trim().replace(/\s+/g, " ") || null;
  const problems: Partial<Record<AvalonBrandField, string>> = {
    ...(primaryColor === undefined ? { primaryColor: AVALON_BRAND.badColor } : {}),
    ...(secondaryColor === undefined ? { secondaryColor: AVALON_BRAND.badColor } : {}),
    ...(draft.footer !== current.footer && (footer?.length ?? 0) > 300
      ? { footer: "Keep the footer to 300 characters." }
      : {}),
  };
  if (primaryColor === undefined || secondaryColor === undefined || problems.footer !== undefined)
    return { ok: false, problems };
  const next: AvalonCompanyBrand = { primaryColor, secondaryColor, font: draft.font, footer };
  const brand = Object.fromEntries(
    (Object.keys(next) as Array<keyof AvalonCompanyBrand>)
      .filter((key) => next[key] !== profile.brand[key])
      .map((key) => [key, next[key]]),
  );
  return Object.keys(brand).length === 0
    ? { ok: true, input: null }
    : { ok: true, input: { orgId, rev: profile.rev, brand } };
}

export const avalonLogoRemoveInput = (
  orgId: AvalonOrgId,
  profile: Pick<AvalonCompanyProfile, "rev">,
): AvalonCompanyProfileSetInput => ({ orgId, rev: profile.rev, logo: null });

/** What a logo picker offers: the image types the host keeps as a logo, never re-encoded. */
export const AVALON_LOGO_ACCEPT = "image/png,image/jpeg,image/svg+xml,.png,.jpg,.jpeg,.svg";

/**
 * How a picked file uploads: PNG and JPEG as images, SVG as a file, as the upload path takes
 * them; `undefined` with the reason when the host would refuse it anyway, before any upload.
 */
export function avalonLogoFile(
  file: { readonly name: string; readonly type: string; readonly size: number },
  resolve: M = mSource,
):
  | {
      readonly ok: true;
      readonly type: AvalonAttachment["type"];
      readonly mimeType: AvalonCompanyLogo["mimeType"];
    }
  | { readonly ok: false; readonly problem: string } {
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  const mimeType =
    file.type === "image/png" || (file.type === "" && extension === "png")
      ? "image/png"
      : file.type === "image/jpeg" ||
          (file.type === "" && (extension === "jpg" || extension === "jpeg"))
        ? "image/jpeg"
        : file.type === "image/svg+xml" || extension === "svg"
          ? "image/svg+xml"
          : undefined;
  if (mimeType === undefined)
    return { ok: false, problem: resolve(msg("A logo is a PNG, JPEG or SVG image.")) };
  if (file.size > AVALON_LOGO_MAX_BYTES) {
    const megabytes = Math.floor(AVALON_LOGO_MAX_BYTES / 1048576);
    return {
      ok: false,
      problem: resolve(msg`That file is over ${{ megabytes }} MB. Choose a smaller logo.`),
    };
  }
  if (file.size === 0) return { ok: false, problem: resolve(msg("That file is empty.")) };
  return { ok: true, type: mimeType === "image/svg+xml" ? "file" : "image", mimeType };
}

/** Save with a freshly uploaded logo: the host checks it and keeps its own copy. */
export const avalonLogoSetInput = (
  orgId: AvalonOrgId,
  profile: Pick<AvalonCompanyProfile, "rev">,
  logo: AvalonAttachment,
): AvalonCompanyProfileSetInput => ({ orgId, rev: profile.rev, logo });

/** Avalon's copy of the logo, as the asset the client reads to show it. */
// Inline: served as a download, an SVG logo doesn't draw in an <img>. The host checked the
// file is a PNG, JPEG or script-free SVG before keeping it.
export const avalonLogoResource = (logo: AvalonCompanyLogo): AssetResource => ({
  _tag: "attachment",
  attachmentId: logo.attachmentId,
  fileName: logo.name,
  mimeType: logo.mimeType,
  disposition: "inline",
});

/** The sample header's look: what a template with no brand of its own falls back to. */
export function avalonBrandSample(draft: AvalonBrandDraft) {
  const primary = avalonHexColor(draft.primaryColor);
  const secondary = avalonHexColor(draft.secondaryColor);
  return {
    primary: typeof primary === "string" ? primary : "#1F2937",
    secondary: typeof secondary === "string" ? secondary : "#6B7280",
    font: draft.font,
    footer: draft.footer.trim() === "" ? null : draft.footer.trim(),
  };
}
