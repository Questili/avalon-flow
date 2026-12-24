/**
 * Avalon Flow's name, for text Avalon Flow builds at run time. T3 Code's own source keeps its
 * name and is branded at build time (branding/rules.yaml).
 */
export const AVALON_PRODUCT_NAME = "Avalon Flow";

/** A company nobody has named yet goes by the app's name, which is no answer to "which company?". */
export const avalonCompanySaid = (company: string): string =>
  company === AVALON_PRODUCT_NAME || company === "Avalon" ? "your company" : company;

// The names T3 Code's apps gave a device when it paired. Sessions keep them, so a device that
// paired before branding still has one; no migration rewrites stored labels.
const T3_CLIENT_LABEL = /^T3 Code (Web|Mobile|Desktop)\b/u;

/** A device's label as a person sees it: a stored T3 Code app name shows as Avalon Flow's. */
export const avalonShownClientLabel = (label: string): string =>
  label.replace(T3_CLIENT_LABEL, `${AVALON_PRODUCT_NAME} $1`);
