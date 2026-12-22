import {
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_UNIFIED_SETTINGS,
  type ClientSettings,
  type UnifiedSettings,
} from "@t3tools/contracts/settings";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const restoreMocks = vi.hoisted(() => ({
  settings: null as unknown as UnifiedSettings,
  updateSettings: vi.fn<(patch: Partial<UnifiedSettings>) => void>(),
  confirm: vi.fn<() => Promise<boolean>>(),
}));

vi.mock(import("gt-react"), async (importOriginal) => {
  const actual = await importOriginal();
  // GT's testing entry renders the English source with no provider and no React.
  const sourceGT = await (await import("gt-react/testing")).getGT();
  return {
    ...actual,
    useGT: () => sourceGT as unknown as ReturnType<typeof actual.useGT>,
    useMessages: () => actual.mSource as unknown as ReturnType<typeof actual.useMessages>,
  };
});

vi.mock("../components/settings/useScopedSettings", () => ({
  useScopedSettings: () => restoreMocks.settings,
  useUpdateScopedSettings: () => restoreMocks.updateSettings,
}));

vi.mock("../hooks/useTheme", () => ({
  useTheme: () => ({
    theme: "system" as const,
    setTheme: vi.fn(() => true),
    followSystem: true,
    setFollowSystem: vi.fn(() => true),
    setThemeHalf: vi.fn(() => true),
    clearThemeHalves: vi.fn(() => true),
    themeHalves: null,
  }),
  readThemePreference: () => "system" as const,
  readThemeHalves: () => null,
  readAppearanceModePreference: () => "system" as const,
}));

vi.mock("../localApi", () => ({
  readLocalApi: () => ({ dialogs: { confirm: restoreMocks.confirm } }),
  ensureLocalApi: () => ({ dialogs: { confirm: restoreMocks.confirm } }),
}));

import { useSettingsRestore } from "../components/settings/SettingsPanels";
import { avalonDefaultClientSettings } from "./avalonClientSettings";

const avalonOverrides = (
  Object.keys(DEFAULT_CLIENT_SETTINGS) as Array<keyof ClientSettings>
).flatMap((key) => {
  const avalonValue = avalonDefaultClientSettings({
    avalonWebOnly: true,
    inAvalonDesktopWindow: false,
  })[key];
  const t3Value = DEFAULT_CLIENT_SETTINGS[key];
  return avalonValue === t3Value ? [] : [{ key, avalonValue, t3Value }];
});

function Probe({
  onRead,
}: {
  readonly onRead: (value: ReturnType<typeof useSettingsRestore>) => void;
}) {
  onRead(useSettingsRestore());
  return null;
}

function readRestore() {
  let result!: ReturnType<typeof useSettingsRestore>;
  renderToStaticMarkup(
    <Probe
      onRead={(value) => {
        result = value;
      }}
    />,
  );
  return result;
}

function setAvalonDesktopWindow(enabled: boolean) {
  if (enabled) {
    vi.stubGlobal(
      "window",
      Object.assign(new EventTarget(), { avalonDesktopWindow: true as const }),
    );
  } else {
    vi.unstubAllGlobals();
  }
}

beforeEach(() => {
  restoreMocks.settings = { ...DEFAULT_UNIFIED_SETTINGS };
  restoreMocks.updateSettings.mockReset();
  restoreMocks.confirm.mockReset().mockResolvedValue(true);
  setAvalonDesktopWindow(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useSettingsRestore in Avalon", () => {
  it("lists at least one Avalon starting override", () => {
    expect(avalonOverrides.length).toBeGreaterThan(0);
  });

  it.each(avalonOverrides)(
    "treats Avalon's starting $key as clean and restores it to $avalonValue",
    async ({ key, avalonValue, t3Value }) => {
      setAvalonDesktopWindow(true);
      const avalonDefaults: UnifiedSettings = {
        ...DEFAULT_UNIFIED_SETTINGS,
        ...avalonDefaultClientSettings({ avalonWebOnly: false, inAvalonDesktopWindow: true }),
      };

      // At Avalon's starting values, nothing is marked changed.
      restoreMocks.settings = avalonDefaults;
      expect(readRestore().changedSettingLabels).toEqual([]);

      // After moving the setting to T3's default, Restore brings back Avalon's starting value.
      restoreMocks.settings = { ...avalonDefaults, [key]: t3Value };
      const dirty = readRestore();
      expect(dirty.changedSettingLabels.length).toBeGreaterThan(0);
      await dirty.restoreDefaults();
      expect(restoreMocks.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ [key]: avalonValue }),
      );
    },
  );

  it.each(avalonOverrides)(
    "keeps T3's default $t3Value for $key outside Avalon",
    async ({ key, avalonValue, t3Value }) => {
      setAvalonDesktopWindow(false);
      restoreMocks.settings = { ...DEFAULT_UNIFIED_SETTINGS };
      expect(readRestore().changedSettingLabels).toEqual([]);

      restoreMocks.settings = { ...DEFAULT_UNIFIED_SETTINGS, [key]: avalonValue };
      const dirty = readRestore();
      expect(dirty.changedSettingLabels.length).toBeGreaterThan(0);
      await dirty.restoreDefaults();
      expect(restoreMocks.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ [key]: t3Value }),
      );
    },
  );
});
