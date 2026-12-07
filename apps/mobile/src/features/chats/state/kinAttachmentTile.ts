import { kinAttachmentDisplayUrl } from "@t3tools/client-runtime/kin/kinAttachments";
import {
  KIN_ATTACHMENT_TILE_EDGE,
  type AssetResource,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useState } from "react";

import { assetImageSource } from "../../../lib/assetImageSource";

export function kinTileImageSource(
  environmentId: EnvironmentId,
  resource: AssetResource,
  uri: string,
  tile: boolean,
) {
  const source = assetImageSource(environmentId, resource, uri);
  return tile && source.cacheKey !== undefined
    ? { ...source, cacheKey: `${source.cacheKey}:kin-tile-${KIN_ATTACHMENT_TILE_EDGE}` }
    : source;
}

export function useKinImageTile(
  environmentId: EnvironmentId,
  resource: AssetResource | null,
  uri: string | null,
  mimeType: string,
  preferTile: boolean,
) {
  const [failedTile, setFailedTile] = useState<string | null>(null);
  if (resource === null || uri === null) return null;

  const display = kinAttachmentDisplayUrl(
    uri,
    mimeType,
    preferTile ? "tile" : "original",
    failedTile,
  );
  return {
    source: kinTileImageSource(environmentId, resource, display, display !== uri),
    fellBack: failedTile === uri,
    retryOriginal: () => {
      if (display === uri) return false;
      setFailedTile(uri);
      return true;
    },
  };
}
