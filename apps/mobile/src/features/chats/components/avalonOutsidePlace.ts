import type { AvalonOutsideMediaPlace } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createContext } from "react";

/**
 * Where the markdown below is shown, and on which server. Every outside picture, video and site
 * icon loads from that server's own address, and only in a message, which says per address whether
 * it loads now or waits for a tap. Elsewhere it shows as a link.
 */
export const AvalonOutsideMediaPlaceContext = createContext<{
  readonly place: AvalonOutsideMediaPlace;
  readonly environmentId: EnvironmentId | null;
}>({ place: { _tag: "none" }, environmentId: null });
