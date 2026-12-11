import { describe, expect, it } from "vite-plus/test";

import { kinPickedPhotoName } from "./kinPickedName";

const name = (fileName: string | null, mimeType = "image/png", index = 0, video = false) =>
  kinPickedPhotoName({
    fileName,
    mimeType,
    video,
    index,
    now: new Date(2026, 11, 11, 9, 5, 7),
    words: { photo: (when) => `Photo ${when}`, video: (when) => `Video ${when}` },
  });

describe("a photo added to Files from the library", () => {
  it("keeps a real name as picked", () => {
    expect(name("IMG_0412.HEIC", "image/heic")).toBe("IMG_0412.HEIC");
    expect(name("2026 plan.png")).toBe("2026 plan.png");
  });

  it("names the Android picker's media id by when it was added", () => {
    expect(name("92.png")).toBe("Photo 2026-12-11 09.05.07.png");
    expect(name("92.png", "image/png", 1)).toBe("Photo 2026-12-11 09.05.07 (2).png");
    expect(name("1000000033", "image/jpeg")).toBe("Photo 2026-12-11 09.05.07.jpg");
    expect(name(null, "video/mp4", 0, true)).toBe("Video 2026-12-11 09.05.07.mp4");
    expect(name("  ", "application/octet-stream")).toBe("Photo 2026-12-11 09.05.07");
  });
});
