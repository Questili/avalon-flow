import type { KinAttachment } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import {
  createKinLocalPreviews,
  kinAttachmentDisplayUrl,
  kinAttachmentTileUrl,
  kinLocalImageUrls,
} from "./kinAttachments.ts";

const attachment = (type: "image" | "file", id: string): KinAttachment => ({
  type,
  id,
  name: `${id}.${type === "image" ? "png" : "txt"}`,
  mimeType: type === "image" ? "image/png" : "text/plain",
  sizeBytes: 3,
});

it("pairs a message's images with this device's copies in order, under either id", () => {
  const copies = ["blob:a", "blob:b"];
  const sending = [attachment("image", "pending-1"), attachment("file", "pending-2")];
  const posted = [
    attachment("file", "claimed-2"),
    attachment("image", "claimed-1"),
    attachment("image", "claimed-3"),
  ];
  expect([...kinLocalImageUrls(sending, copies)]).toEqual([["pending-1", "blob:a"]]);
  expect([...kinLocalImageUrls(posted, copies)]).toEqual([
    ["claimed-1", "blob:a"],
    ["claimed-3", "blob:b"],
  ]);
  expect(kinLocalImageUrls(posted, undefined).size).toBe(0);
});

it("frees each copy once, when its message no longer needs it", () => {
  const release = vi.fn<(url: string) => void>();
  const previews = createKinLocalPreviews(release);
  const changed = vi.fn();
  const unsubscribe = previews.subscribe(changed);
  previews.remember("sent", ["blob:a", "blob:b"]);
  expect(previews.get("sent")).toEqual(["blob:a", "blob:b"]);
  previews.remember("sent", ["blob:b"]);
  expect(release.mock.calls).toEqual([["blob:a"]]);
  previews.forget("sent");
  previews.forget("sent");
  expect(release.mock.calls).toEqual([["blob:a"], ["blob:b"]]);
  expect(previews.get("sent")).toBeUndefined();
  expect(changed).toHaveBeenCalledTimes(3);
  unsubscribe();
  previews.remember("other", ["blob:c"]);
  expect(changed).toHaveBeenCalledTimes(3);
});

it("adds a tile request without replacing the signed path or its query", () => {
  const signed = "https://host.example/api/assets/payload.signature/My%20photo.png?connection=test";
  expect(kinAttachmentTileUrl(signed)).toBe(signed + "&kinTile=256");
});

it("chooses small URLs only for eligible tiles and keeps the signed original for every other use", () => {
  const original = "https://host.example/api/assets/payload.signature/photo.png?connection=test";
  expect(kinAttachmentDisplayUrl(original, "image/png", "tile")).toBe(original + "&kinTile=256");
  expect(kinAttachmentDisplayUrl(original, "IMAGE/JPEG", "tile")).toBe(original + "&kinTile=256");
  expect(kinAttachmentDisplayUrl(original, "image/gif", "tile")).toBe(original);
  expect(kinAttachmentDisplayUrl(original, "image/png", "original")).toBe(original);
});

it("holds the original after a tile error and lets a newly signed URL try the tile", () => {
  const original = "https://host.example/api/assets/first.signature/photo.png";
  const refreshed = "https://host.example/api/assets/next.signature/photo.png";
  expect(kinAttachmentDisplayUrl(original, "image/png", "tile", original)).toBe(original);
  expect(kinAttachmentDisplayUrl(original, "image/png", "tile", original)).toBe(original);
  expect(kinAttachmentDisplayUrl(refreshed, "image/png", "tile", original)).toBe(
    refreshed + "?kinTile=256",
  );
});
