export const AVALON_SHELL_STATE_CHANNEL = "avalon-shell:state";
export const AVALON_SHELL_JOIN_CHANNEL = "avalon-shell:join";
export const AVALON_SHELL_RECOVER_CHANNEL = "avalon-shell:recover";
export const AVALON_SHELL_RETRY_CHANNEL = "avalon-shell:retry";
export const AVALON_SHELL_USE_DIFFERENT_LINK_CHANNEL = "avalon-shell:use-different-link";
export const AVALON_SHELL_REVEAL_CHANNEL = "avalon-shell:reveal";
export const AVALON_SHELL_BACK_CHANNEL = "avalon-shell:back";
/** Main to the team's page only: whether full screen has hidden the window buttons. */
export const AVALON_SHELL_FULLSCREEN_CHANNEL = "avalon-shell:window-fullscreen";

/**
 * T3 Code's sign-in (`@clerk/electron`) answers any window's main frame, whatever page it shows.
 * Avalon's build never creates it (AvalonOsLinks.ts); the shell still removes these before it shows
 * anything, in case a library registers them some other way.
 */
export const CLERK_CHANNELS = [
  "clerk:token-cache:get",
  "clerk:token-cache:save",
  "clerk:token-cache:clear",
  "clerk:oauth-transport:get-redirect-url",
  "clerk:oauth-transport:open",
  "clerk:passkeys:create",
  "clerk:passkeys:get",
  "clerk:passkeys:capabilities",
] as const;

/** electron-store's renderer hook, which Clerk's storage installs; it answers with the data folder. */
export const ELECTRON_STORE_CHANNEL = "electron-store-get-data";
