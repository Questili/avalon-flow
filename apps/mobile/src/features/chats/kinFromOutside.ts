import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { kinLoadsFromOutside } from "@t3tools/shared/kinOutsideAddress";

/**
 * Whether a picture or video at this address comes from outside the app, so it loads only through
 * our own server: it isn't the app's own, nor a pull request's own media that the host fetches.
 */
export function kinFromOutside(address: string, viaHost: boolean) {
  return (
    kinLoadsFromOutside(address, null) &&
    !(viaHost && sourceControlClients.mediaUrl(address) !== null)
  );
}
