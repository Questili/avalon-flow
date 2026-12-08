import type { Page } from "playwright";

/** Browser test commands for Avalon Flow's own tests, merged into the browser project's. */
export const kinBrowserCommands = {
  // Fails requests for these paths as a dropped connection would; [] brings them back.
  routeOffline: async ({ page }: { readonly page: Page }, paths: ReadonlyArray<string>) => {
    await page.unroute("**/*");
    if (paths.length > 0)
      await page.route("**/*", (route) =>
        paths.some((path) => new URL(route.request().url()).pathname.endsWith(path))
          ? route.abort("internetdisconnected")
          : route.fallback(),
      );
  },
};
