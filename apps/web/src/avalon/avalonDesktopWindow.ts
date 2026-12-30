import type { DesktopBridge } from "@t3tools/contracts/ipc";

import { isElectron } from "../env";

const avalonWindow =
  typeof window === "undefined"
    ? undefined
    : (window as {
        readonly kinDesktopWindow?: true;
        readonly kinDesktopReveal?: () => Promise<void>;
      });

export const isInAvalonDesktopWindow = () =>
  typeof window !== "undefined" &&
  (window as { readonly kinDesktopWindow?: true }).kinDesktopWindow === true;

export const inAvalonDesktopWindow = isInAvalonDesktopWindow();

export const revealAvalonDesktopWindow = () => {
  if (avalonWindow?.kinDesktopReveal !== undefined) return avalonWindow.kinDesktopReveal();
  if (window.desktopBridge !== undefined) return window.desktopBridge.revealWindow();
  window.focus();
};

export const hasDesktopWindowChrome = isElectron || inAvalonDesktopWindow;

type WindowFullscreenSource = Pick<
  DesktopBridge,
  "getWindowFullscreenState" | "onWindowFullscreenStateChange"
>;

/** Avalon's window reports full screen the way T3 Code's bridge does, so the page drops the gap. */
export const avalonWindowFullscreen: WindowFullscreenSource | null = inAvalonDesktopWindow
  ? ((window as { readonly kinWindowFullscreen?: WindowFullscreenSource }).kinWindowFullscreen ??
    null)
  : null;
