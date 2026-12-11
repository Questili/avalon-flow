/**
 * How a frame's scroll view clears the bar: it insets itself rather than taking UIKit's automatic
 * inset, because React Native clamps any scroll it makes, such as moving for the keyboard as it
 * opens or closes on any screen, to offset 0, which with the automatic inset hides the page's top.
 */
export const kinFrameUnderBar = (barOverlap: number) =>
  ({
    contentInsetAdjustmentBehavior: "never",
    scrollIndicatorInsets: { top: barOverlap },
  }) as const;
