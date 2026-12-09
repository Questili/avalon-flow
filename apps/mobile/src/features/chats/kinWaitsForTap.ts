import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { kinLoadsFromOutside } from "@t3tools/shared/kinOutsideAddress";

/**
 * Whether a picture or video at this address waits for a tap: it loads from outside the app, and
 * isn't a pull request's own media that the host fetches.
 */
export function kinWaitsForTap(address: string, viaHost: boolean) {
  return (
    kinLoadsFromOutside(address, null) &&
    !(viaHost && sourceControlClients.mediaUrl(address) !== null)
  );
}
