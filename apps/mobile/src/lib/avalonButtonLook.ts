import type { MobileThemeVariables } from "./mobileTheme";

/** How Android's button differs from T3's: Material's outlined button, and a real compact size. */
export function avalonButtonLook(
  // Not ButtonProps: on Android that import leads back to the button that calls this.
  props: {
    readonly tone?: string;
    readonly size?: string;
    readonly disabled?: boolean;
    readonly loading?: boolean;
  },
  colors: MobileThemeVariables,
) {
  const tone = props.tone ?? "secondary";
  const compact = props.size === "compact";
  const outlined = tone === "secondary" || tone === "outline";
  // The grey fill is nearly the page's own colour, so an edge shows where the button is. Compose
  // keeps 48dp around a 40dp compact pill, so an edge around that would miss it.
  const edged =
    !outlined && tone !== "text" && !compact && Boolean(props.disabled || props.loading);
  return {
    outlined,
    edged,
    minHeight: compact ? 0 : 48,
    contentPadding: compact && tone !== "text" ? { start: 16, end: 16 } : undefined,
    colors: {
      ...(tone === "outline" ? { containerColor: "#00000000" } : {}),
      // Without that edge, a greyed button needs the stronger grey to show.
      ...(edged || tone === "text"
        ? {}
        : { disabledContainerColor: colors["--color-secondary-border"] }),
    },
  };
}
