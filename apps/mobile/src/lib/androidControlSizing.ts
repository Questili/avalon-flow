import { DEFAULT_BASE_FONT_SIZE, normalizeBaseFontSize } from "./appearancePreferences";

export function resolveAndroidControlSizing(baseFontSize: number) {
  const scale = normalizeBaseFontSize(baseFontSize) / DEFAULT_BASE_FONT_SIZE;
  const iconSize = Math.round(24 * scale);
  const buttonSize = Math.max(48, Math.round(48 * scale));
  const fabSize = Math.max(48, Math.round(56 * scale));

  return {
    scale,
    iconSize,
    smallIconSize: Math.round(16 * scale),
    mediumIconSize: Math.round(18 * scale),
    buttonSize,
    fabSize,
    largeFabSize: Math.round(96 * scale),
    menuWidth: Math.round(250 * scale),
    menuItemHeight: Math.max(48, Math.round(48 * scale)),
    fabClearance: fabSize * 2 + 36,
  };
}

/** iOS tab bars keep their labels fixed; Android's stop at its old largest text size. */
export const TAB_LABEL_MAX_FONT_SCALE = 1.3;

/**
 * A bottom bar's label scale and height: past 1.3× system text the label stops growing (Compose
 * sizes it in sp, which the system scales again), and the bar grows by the label's extra line.
 */
export function androidTabBarSizing(appScale: number, fontScale: number) {
  const system = Math.max(fontScale, 0.5);
  const shown = Math.min(system, TAB_LABEL_MAX_FONT_SCALE);
  return {
    textScale: (appScale * shown) / system,
    height: Math.ceil(80 * Math.max(1, appScale) + 16 * appScale * Math.max(0, shown - 1)),
  };
}

/** Larger system text widens a menu so its items keep whole lines; placement caps it at the screen. */
export const androidMenuWidth = (menuWidth: number, fontScale: number) =>
  Math.round(menuWidth * Math.max(1, fontScale));
