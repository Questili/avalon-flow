import { expect, it } from "vite-plus/test";

import { kinFrameUnderBar } from "./kinFrameUnderBar";

it("a page clears the bar by its own inset, so a keyboard closing elsewhere can't hide its top", () => {
  // UIKit's automatic inset puts the top at offset -barOverlap; React Native's keyboard move clamps
  // to 0, which then hides the page's name under the bar.
  expect(kinFrameUnderBar(96)).toEqual({
    contentInsetAdjustmentBehavior: "never",
    scrollIndicatorInsets: { top: 96 },
  });
});
