import type { DesktopBridge } from "@t3tools/contracts";

import { isElectron } from "../env";

const avalonWindow =
  typeof window === "undefined"
    ? undefined
    : (window as {
        readonly avalonDesktopWindow?: true;
        readonly avalonDesktopReveal?: () => Promise<void>;
      });

export const isInAvalonDesktopWindow = () =>
  typeof window !== "undefined" &&
  (window as { readonly avalonDesktopWindow?: true }).avalonDesktopWindow === true;

export const inAvalonDesktopWindow = isInAvalonDesktopWindow();

export const revealAvalonDesktopWindow = () => {
  if (avalonWindow?.avalonDesktopReveal !== undefined) return avalonWindow.avalonDesktopReveal();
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
  ? ((window as { readonly avalonWindowFullscreen?: WindowFullscreenSource })
      .avalonWindowFullscreen ?? null)
  : null;
