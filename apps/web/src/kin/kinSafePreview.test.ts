import { describe, expect, it } from "vite-plus/test";

import { kinSafePreview } from "./kinSafePreview";

describe("kinSafePreview", () => {
  it("types a file by the list, never by what the uploader claimed", () => {
    for (const mimeType of [";", ";\u0080", "", "text/html", "image/svg+xml"])
      expect(kinSafePreview({ name: "invoice.pdf", mimeType })).toEqual({
        name: "invoice.pdf",
        mimeType: "application/pdf",
      });
    expect(kinSafePreview({ name: "logo.png", mimeType: "text/html" }).mimeType).toBe("image/png");
    expect(kinSafePreview({ name: "notes.md", mimeType: ";" }).mimeType).toBe("text/markdown");
  });

  it("shows HTML, SVG and other text as source, and the rest as nothing to preview", () => {
    for (const [name, mimeType] of [
      ["page.html", "text/html"],
      ["page.htm", ";"],
      ["logo.svg", "image/svg+xml"],
      ["feed.xml", "application/xml"],
      ["noextension", "text/html"],
      ["drawing", "image/svg+xml"],
    ] as const)
      expect(kinSafePreview({ name, mimeType })).toEqual({
        name: `${name}.txt`,
        mimeType: "text/plain",
      });
    expect(kinSafePreview({ name: "tool.exe", mimeType: ";\u0080" })).toEqual({
      name: "tool.exe.bin",
      mimeType: "application/octet-stream",
    });
  });
});
