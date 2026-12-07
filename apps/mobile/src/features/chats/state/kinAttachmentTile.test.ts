import { EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { kinTileImageSource } from "./kinAttachmentTile";

it("keeps Kin tiles out of the original attachment cache across signed URLs", () => {
  const environmentId = EnvironmentId.make("environment");
  const attachment = { _tag: "attachment", attachmentId: "kin-photo" } as const;
  const original = "https://host.example/api/assets/one.signature/photo.png";
  const renewed = "https://host.example/api/assets/two.signature/photo.png";
  const firstTile = kinTileImageSource(environmentId, attachment, original + "?kinTile=256", true);
  const nextTile = kinTileImageSource(environmentId, attachment, renewed + "?kinTile=256", true);
  const full = kinTileImageSource(environmentId, attachment, original, false);

  expect(firstTile.cacheKey).toBeDefined();
  expect(full.cacheKey).toBeDefined();
  expect(firstTile.cacheKey).toBe(nextTile.cacheKey);
  expect(firstTile.cacheKey).not.toBe(full.cacheKey);
});
