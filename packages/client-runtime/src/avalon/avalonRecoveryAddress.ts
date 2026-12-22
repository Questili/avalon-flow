const SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;
// `https:/host`, `http:\\host`, `javascript:/…`: a scheme with no `//`, but not `host:8443`.
const SCHEME_WITHOUT_SLASHES = /^[a-z][a-z\d+.-]*:(?!\d{1,5}(?:[/?#]|$))/i;
// Spaces, controls, backslashes, and the invisible format characters a paste can carry.
const NEVER_IN_AN_ADDRESS =
  /[\s\\\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
const LONGEST_HOST_NAME = 253;

export type AvalonRecoveryPairPage =
  | { readonly _tag: "Page"; readonly url: string; readonly origin: string }
  | { readonly _tag: "NotAnAddress" }
  | { readonly _tag: "Insecure" };

/**
 * The sign-in page of the Avalon Flow at an address a person typed, where they then type their
 * recovery code. Read as a host address is everywhere (`https://` when no scheme is given, path,
 * query and fragment dropped), but only https: the code is only ever typed on the host's own page.
 * A mistyped scheme is refused, never read as a host named after it.
 */
export function avalonRecoveryPairPage(address: string): AvalonRecoveryPairPage {
  const typed = address.trim().replace(/^\/+/, "");
  if (typed === "" || NEVER_IN_AN_ADDRESS.test(typed)) return { _tag: "NotAnAddress" };
  const hasScheme = SCHEME.test(typed);
  if (!hasScheme && SCHEME_WITHOUT_SLASHES.test(typed)) {
    return /^http:/i.test(typed) ? { _tag: "Insecure" } : { _tag: "NotAnAddress" };
  }
  const withScheme = hasScheme ? typed : `https://${typed}`;
  const hostPart = withScheme.replace(SCHEME, "").split(/[/?#]/, 1)[0] ?? "";
  if (hostPart.includes("@") || !URL.canParse(withScheme)) return { _tag: "NotAnAddress" };
  const url = new URL(withScheme);
  if (url.hostname === "" || url.hostname.length > LONGEST_HOST_NAME) {
    return { _tag: "NotAnAddress" };
  }
  if (url.protocol !== "https:") return { _tag: "Insecure" };
  return { _tag: "Page", url: `${url.origin}/pair`, origin: url.origin };
}
