// Avalon's build step rewrites this literal (branding/rules.yaml), as the phone's avalonOnly.ts does.
const AVALON_DESKTOP_BUILD: string = "avalon-desktop:off";

/**
 * A desktop build that is Avalon and nothing else: a window on the team's own Avalon host, joined with
 * a link. No bundled server, no projects, no provider set-up. Fixed when the app is built.
 */
export const AVALON_DESKTOP_ONLY = AVALON_DESKTOP_BUILD === "avalon-desktop:on";
