const SCHEME = /^[a-z][a-z\d+.-]*:\/\//i;
const SPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f-\u009f]/;

export type KinRecoveryPairPage =
  | { readonly _tag: "Page"; readonly url: string; readonly origin: string }
  | { readonly _tag: "NotAnAddress" }
  | { readonly _tag: "Insecure" };

/**
 * The sign-in page of the Avalon Flow at an address a person typed, where they then type their
 * recovery code. Read as a host address is everywhere (`https://` when no scheme is given, path,
 * query and fragment dropped), but only https: the code is only ever typed on the host's own page.
 */
export function kinRecoveryPairPage(address: string): KinRecoveryPairPage {
  const typed = address.trim().replace(/^\/+/, "");
  if (typed === "" || SPACE_OR_CONTROL.test(typed)) return { _tag: "NotAnAddress" };
  const withScheme = SCHEME.test(typed) ? typed : `https://${typed}`;
  if (!URL.canParse(withScheme)) return { _tag: "NotAnAddress" };
  const url = new URL(withScheme);
  if (url.hostname === "" || url.username !== "" || url.password !== "") {
    return { _tag: "NotAnAddress" };
  }
  if (url.protocol !== "https:") return { _tag: "Insecure" };
  return { _tag: "Page", url: `${url.origin}/pair`, origin: url.origin };
}
