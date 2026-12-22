import { describe, expect, it } from "vite-plus/test";

import { avalonPickedPhotoName } from "./avalonPickedName";

const name = (
  fileName: string | null,
  mimeType = "image/png",
  index = 0,
  video = false,
  android = true,
) =>
  avalonPickedPhotoName({
    fileName,
    mimeType,
    video,
    android,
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

  it("keeps an all-digit name picked on iOS, whose picker reports the file's own name", () => {
    expect(name("92.png", "image/png", 0, false, false)).toBe("92.png");
    expect(name(null, "image/png", 0, false, false)).toBe("Photo 2026-12-11 09.05.07.png");
  });
});
