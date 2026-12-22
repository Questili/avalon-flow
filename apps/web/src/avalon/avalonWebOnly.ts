// The Avalon build's branding step rewrites this literal (branding/rules.yaml, scope web).
const AVALON_WEB_BUILD: string = "avalon-web:off";

/**
 * The Avalon web app, which has no coding threads: T3 Code's thread, draft, project and pull request
 * screens are never shown, whatever a link or a reload asks for. Fixed when the app is built.
 * `VITE_AVALON_WEB_ONLY=1` turns it on for dev.
 */
export const AVALON_WEB_ONLY =
  AVALON_WEB_BUILD === "avalon-web:on" || import.meta.env.VITE_AVALON_WEB_ONLY === "1";

// The full client has no remote teammate mode; only the coding-free browser build can save one.
export function avalonWebAcceptsPastedJoinLinks(): boolean {
  return AVALON_WEB_ONLY && window.desktopBridge === undefined;
}
