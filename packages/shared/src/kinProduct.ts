/**
 * Avalon Flow's name, for text Avalon Flow builds at run time. T3 Code's own source keeps its
 * name and is branded at build time (branding/rules.yaml).
 */
export const KIN_PRODUCT_NAME = "Avalon Flow";

/** Where Avalon Flow's hosted web app lives. */
export const KIN_HOSTED_APP_URL = "https://app.avalonflow.app";

// The names T3 Code's apps gave a device when it paired. Sessions keep them, so a device that
// paired before branding still has one; no migration rewrites stored labels.
const T3_CLIENT_LABEL = /^T3 Code (Web|Mobile|Desktop)\b/u;

/** A device's label as a person sees it: a stored T3 Code app name shows as Avalon Flow's. */
export const kinShownClientLabel = (label: string): string =>
  label.replace(T3_CLIENT_LABEL, `${KIN_PRODUCT_NAME} $1`);
