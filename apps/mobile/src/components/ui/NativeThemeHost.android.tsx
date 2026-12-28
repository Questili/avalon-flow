import { Host, type MaterialColors } from "@expo/ui/jetpack-compose";
import { type ComponentProps } from "react";
import { flattenThemeColor } from "../../lib/mobileTheme";
import { createNativeThemeColors } from "../../lib/nativeTheme";
import { useControlTheme } from "./useControlTheme";

export function NativeThemeHost({
  outline,
  ...props
}: Omit<ComponentProps<typeof Host>, "colorScheme" | "seedColor" | "colorOverrides"> & {
  /** An outlined control's edge; the theme's own, its separator, is too faint to show one. */
  readonly outline?: string;
}) {
  const { colors, colorScheme, systemColorsActive } = useControlTheme();
  const themeColors = systemColorsActive ? undefined : createNativeThemeColors(colors);
  const colorOverrides =
    themeColors && outline
      ? {
          ...themeColors,
          outlineVariant: flattenThemeColor(
            outline,
            colors["--color-screen"],
          ) as MaterialColors["outlineVariant"],
        }
      : themeColors;
  return <Host {...props} colorScheme={colorScheme} colorOverrides={colorOverrides} />;
}
