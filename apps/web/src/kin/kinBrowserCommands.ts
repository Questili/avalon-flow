import type { Page } from "playwright";

// A 1×1 PNG, so a picture the page asks an invented host for really loads.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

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
  // Answers every request to an invented origin with a picture, as that server would; `false`
  // stops answering.
  servePictures: async ({ page }: { readonly page: Page }, origin: string, serve: boolean) => {
    await page.unroute(`${origin}/**`);
    if (serve)
      await page.route(`${origin}/**`, (route) =>
        route.fulfill({ status: 200, contentType: "image/png", body: PIXEL }),
      );
  },
};
