import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { avalonTileImageSource } from "./avalonAttachmentTile";

it("keeps Avalon tiles out of the original attachment cache across signed URLs", () => {
  const environmentId = EnvironmentId.make("environment");
  const attachment = { _tag: "attachment", attachmentId: "avalon-photo" } as const;
  const original = "https://host.example/api/assets/one.signature/photo.png";
  const renewed = "https://host.example/api/assets/two.signature/photo.png";
  const firstTile = avalonTileImageSource(
    environmentId,
    attachment,
    original + "?avalonTile=256",
    true,
  );
  const nextTile = avalonTileImageSource(
    environmentId,
    attachment,
    renewed + "?avalonTile=256",
    true,
  );
  const full = avalonTileImageSource(environmentId, attachment, original, false);

  expect(firstTile.cacheKey).toBeDefined();
  expect(full.cacheKey).toBeDefined();
  expect(firstTile.cacheKey).toBe(nextTile.cacheKey);
  expect(firstTile.cacheKey).not.toBe(full.cacheKey);
});
