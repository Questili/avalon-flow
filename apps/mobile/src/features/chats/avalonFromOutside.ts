import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { avalonLoadsFromOutside } from "@t3tools/shared/avalonOutsideAddress";

/**
 * Whether a picture or video at this address comes from outside the app, so it loads only through
 * our own server: it isn't the app's own, nor a pull request's own media that the host fetches.
 */
export function avalonFromOutside(address: string, viaHost: boolean) {
  return (
    avalonLoadsFromOutside(address, null) &&
    !(viaHost && sourceControlClients.mediaUrl(address) !== null)
  );
}

/**
 * A tool's logo, or `null` for the plain tool glyph when it is from outside: no message holds that
 * address for our server to check it against. The app's own icons pass through as they are.
 */
export function avalonOutsideIcon(src: string, own: boolean): string | null {
  return !own && avalonFromOutside(src, false) ? null : src;
}
