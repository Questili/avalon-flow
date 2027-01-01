import { describe, expect, it } from "vite-plus/test";

import { avalonAttachmentFailure } from "./avalonAttachmentFailure";

describe("avalonAttachmentFailure", () => {
  it("says what happened in plain words, never the cause's own text", () => {
    const stalled = new Error("All fibers interrupted without error");
    expect(avalonAttachmentFailure(stalled, ["image"])).toEqual({
      title: "Couldn't send the photo",
      message:
        "Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection. It's still in the message box.",
    });
    expect(
      avalonAttachmentFailure(new Error("Upload failed for 'a.pdf' (500)."), ["file", "image"]),
    ).toMatchObject({ title: "Couldn't send the files" });
    expect(avalonAttachmentFailure(stalled, ["file"], "on this card").message).toContain(
      "It's still on this card.",
    );
    expect(avalonAttachmentFailure("timeout", ["image", "image"]).title).toBe(
      "Couldn't send the photos",
    );
  });

  it("keeps the one cause that asks for something else: attaching a lost file again", () => {
    const lost = new Error("'IMG_1.heic' is no longer available. Attach the image again.");
    expect(avalonAttachmentFailure(lost, ["image"]).message).toBe(lost.message);
  });
});
