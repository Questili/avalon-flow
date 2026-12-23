// The Avalon build's branding step rewrites this literal (branding/rules.yaml); app.config.ts reads it here.
const AVALON_ONLY_BUILD: string = "avalon-only:off";

/** Whether a build is Avalon-only: the Avalon build itself, or `devFlag` 1 (`EXPO_PUBLIC_AVALON_ONLY`). */
export const isAvalonOnlyBuild = (devFlag: string | undefined) =>
  AVALON_ONLY_BUILD === "avalon-only:on" || devFlag === "1";

/**
 * A build that is Avalon and nothing else: no coding threads, tabs or settings. Fixed when the app
 * is built, so it never changes under a running app. `EXPO_PUBLIC_AVALON_ONLY=1` turns it on for dev.
 */
export const AVALON_ONLY = isAvalonOnlyBuild(process.env.EXPO_PUBLIC_AVALON_ONLY);

export const avalonOnlyThemeIds = (ids: ReadonlyArray<string>) =>
  AVALON_ONLY ? ids.filter((id) => id !== "t3-chat") : ids;
export const avalonOnlyThemeOptions = <T extends { id: string; label: string }>(themes: T[]) =>
  AVALON_ONLY
    ? themes
        .filter((theme) => theme.id !== "t3-chat")
        .map((theme) => ({ ...theme, label: theme.id === "t3-code" ? "Avalon Flow" : theme.label }))
    : themes;
