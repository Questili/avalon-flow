import { avalonAttachmentDisplayUrl } from "@t3tools/client-runtime/avalon/avalonAttachments";
import {
  AVALON_ATTACHMENT_TILE_EDGE,
  type AssetResource,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useState } from "react";

import { assetImageSource } from "../../../lib/assetImageSource";

export function avalonTileImageSource(
  environmentId: EnvironmentId,
  resource: AssetResource,
  uri: string,
  tile: boolean,
) {
  const source = assetImageSource(environmentId, resource, uri);
  return tile && source.cacheKey !== undefined
    ? { ...source, cacheKey: `${source.cacheKey}:avalon-tile-${AVALON_ATTACHMENT_TILE_EDGE}` }
    : source;
}

export function useAvalonImageTile(
  environmentId: EnvironmentId,
  resource: AssetResource | null,
  uri: string | null,
  mimeType: string,
  preferTile: boolean,
) {
  const [failedTile, setFailedTile] = useState<string | null>(null);
  if (resource === null || uri === null) return null;

  const display = avalonAttachmentDisplayUrl(
    uri,
    mimeType,
    preferTile ? "tile" : "original",
    failedTile,
  );
  return {
    source: avalonTileImageSource(environmentId, resource, display, display !== uri),
    retryOriginal: () => {
      if (display === uri) return false;
      setFailedTile(uri);
      return true;
    },
  };
}
