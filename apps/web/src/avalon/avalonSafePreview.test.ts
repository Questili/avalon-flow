import { describe, expect, it } from "vite-plus/test";

import { avalonSafePreview } from "./avalonSafePreview";

describe("avalonSafePreview", () => {
  it("types a file by the list, never by what the uploader claimed", () => {
    for (const mimeType of [";", ";\u0080", "", "text/html", "image/svg+xml"])
      expect(avalonSafePreview({ name: "invoice.pdf", mimeType })).toEqual({
        name: "invoice.pdf",
        mimeType: "application/pdf",
      });
    expect(avalonSafePreview({ name: "logo.png", mimeType: "text/html" }).mimeType).toBe(
      "image/png",
    );
    expect(avalonSafePreview({ name: "notes.md", mimeType: ";" }).mimeType).toBe("text/markdown");
  });

  it("shows HTML and other text as source, and the rest as nothing to preview", () => {
    for (const [name, mimeType] of [
      ["page.html", "text/html"],
      ["page.htm", ";"],
      ["feed.xml", "application/xml"],
      ["noextension", "text/html"],
    ] as const)
      expect(avalonSafePreview({ name, mimeType })).toEqual({
        name: `${name}.txt`,
        mimeType: "text/plain",
      });
    // Images as the outside-media route shows them: an SVG drawn as an image, never as a page.
    expect(avalonSafePreview({ name: "logo.svg", mimeType: "text/html" })).toEqual({
      name: "logo.svg",
      mimeType: "image/svg+xml",
    });
    expect(avalonSafePreview({ name: "drawing", mimeType: "image/svg+xml" }).mimeType).toBe(
      "image/svg+xml",
    );
    expect(avalonSafePreview({ name: "scan.tiff", mimeType: ";" }).mimeType).toBe("image/tiff");
    expect(avalonSafePreview({ name: "tool.exe", mimeType: ";\u0080" })).toEqual({
      name: "tool.exe.bin",
      mimeType: "application/octet-stream",
    });
  });
});
