import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import { ConnectionBlockedError } from "../connection/model.ts";
import { connectionRouteId, credentialConnectionId, usableRoutes } from "../connection/routes.ts";

/**
 * Whether a refused session leaves no other way in: the desktop's own host signs itself in
 * again, and a route holding another credential, such as T3 Connect, may still work.
 */
function avalonRefusalStrands(entry: ConnectionCatalogEntry): boolean {
  if (entry.target._tag === "PrimaryConnectionTarget") return false;
  const credentials = new Set(
    usableRoutes(entry).map(({ target }) =>
      target._tag === "BearerConnectionTarget"
        ? credentialConnectionId(target.connectionId)
        : connectionRouteId(target),
    ),
  );
  return credentials.size <= 1;
}

/** A refusal that leaves another way in is that route's failure, not a signed-out device. */
export function avalonRefusal(
  error: ConnectionBlockedError,
  entry: ConnectionCatalogEntry,
): ConnectionBlockedError {
  if (error.sessionCredentialRejected !== true || avalonRefusalStrands(entry)) return error;
  const { sessionCredentialRejected: _, ...rest } = error;
  return new ConnectionBlockedError(rest);
}
