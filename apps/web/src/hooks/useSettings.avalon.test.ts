import {
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_UNIFIED_SETTINGS,
  type ClientSettings,
} from "@t3tools/contracts/settings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const persistenceMocks = vi.hoisted(() => ({
  getClientSettings: vi.fn<() => Promise<ClientSettings | null>>(),
  setClientSettings: vi.fn<(settings: ClientSettings) => Promise<void>>(),
}));

vi.mock("~/localApi", () => ({
  ensureLocalApi: () => ({ persistence: persistenceMocks }),
}));

import {
  __resetClientSettingsPersistenceForTests,
  ensureClientSettingsHydrated,
  getClientSettings,
  persistClientSettingsPatch,
} from "./useSettings";
import {
  avalonDefaultClientSettings,
  avalonDefaultUnifiedSettings,
} from "../avalon/avalonClientSettings";

function setAvalonDesktopWindow(enabled: boolean) {
  if (enabled) {
    vi.stubGlobal(
      "window",
      Object.assign(new EventTarget(), { avalonDesktopWindow: true as const }),
    );
  } else {
    vi.unstubAllGlobals();
  }
  __resetClientSettingsPersistenceForTests();
}

beforeEach(() => {
  persistenceMocks.getClientSettings.mockReset().mockResolvedValue(null);
  persistenceMocks.setClientSettings.mockReset().mockResolvedValue(undefined);
  setAvalonDesktopWindow(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  __resetClientSettingsPersistenceForTests();
  vi.restoreAllMocks();
});

describe("Avalon default notificationMode in client settings", () => {
  it("defaults to notifications-and-sound in the Avalon desktop window when never chosen, and keeps it across other edits", async () => {
    setAvalonDesktopWindow(true);

    expect(getClientSettings().notificationMode).toBe("notifications-and-sound");
    await ensureClientSettingsHydrated();
    expect(getClientSettings().notificationMode).toBe("notifications-and-sound");

    await persistClientSettingsPatch({ wordWrap: false });
    expect(getClientSettings().notificationMode).toBe("notifications-and-sound");
    expect(persistenceMocks.setClientSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({
        notificationMode: "notifications-and-sound",
        wordWrap: false,
      }),
    );
  });

  it("keeps any previously chosen notificationMode in Avalon, including off", async () => {
    setAvalonDesktopWindow(true);
    for (const chosen of ["off", "sound", "notifications", "notifications-and-sound"] as const) {
      __resetClientSettingsPersistenceForTests();
      persistenceMocks.getClientSettings.mockResolvedValueOnce({
        ...DEFAULT_CLIENT_SETTINGS,
        notificationMode: chosen,
      });

      await ensureClientSettingsHydrated();
      expect(getClientSettings().notificationMode).toBe(chosen);
    }
  });

  it("keeps T3 Code's off default outside Avalon and turns alerts on with sound for Avalon web", async () => {
    setAvalonDesktopWindow(false);

    expect(getClientSettings()).toBe(DEFAULT_CLIENT_SETTINGS);
    await ensureClientSettingsHydrated();
    expect(getClientSettings().notificationMode).toBe("off");

    expect(
      avalonDefaultClientSettings({ avalonWebOnly: true, inAvalonDesktopWindow: false })
        .notificationMode,
    ).toBe("notifications-and-sound");
    expect(
      avalonDefaultClientSettings({ avalonWebOnly: false, inAvalonDesktopWindow: false }),
    ).toBe(DEFAULT_CLIENT_SETTINGS);
    expect(
      avalonDefaultUnifiedSettings({ avalonWebOnly: true, inAvalonDesktopWindow: false })
        .notificationMode,
    ).toBe("notifications-and-sound");
    expect(
      avalonDefaultUnifiedSettings({ avalonWebOnly: false, inAvalonDesktopWindow: false }),
    ).toBe(DEFAULT_UNIFIED_SETTINGS);
  });
});
