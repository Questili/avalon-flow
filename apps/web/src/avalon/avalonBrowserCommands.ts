import type { Page } from "playwright";

const routed = new WeakMap<
  Page,
  Map<
    string,
    {
      readonly url: string;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: string;
    }
  >
>();

const hits = new Map<string, number>();
// A 1×1 PNG, so a picture the page asks an invented host for really loads.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** Browser test commands for Avalon Flow's own tests, merged into the browser project's. */
export const avalonBrowserCommands = {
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
  // Answers these exact addresses as a server would, headers included; a later call replaces them.
  routeAnswers: async (
    { page }: { readonly page: Page },
    answers: ReadonlyArray<{
      readonly url: string;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: string;
    }>,
  ) => {
    const known = routed.get(page);
    const held = known ?? new Map<string, (typeof answers)[number]>();
    for (const answer of answers) held.set(answer.url, answer);
    if (known !== undefined) return;
    routed.set(page, held);
    await page.route(
      (url) => held.has(url.href),
      (route) => {
        const url = route.request().url();
        hits.set(url, (hits.get(url) ?? 0) + 1);
        const answer = held.get(url)!;
        return route.fulfill({ status: 200, headers: { ...answer.headers }, body: answer.body });
      },
    );
  },
  // Resolves once the newest frame at this address has loaded, its pictures included.
  frameLoaded: async ({ page }: { readonly page: Page }, url: string) => {
    // A frame per navigation at most; a test that never gets one fails here instead of hanging.
    for (let tries = 0; tries < 20; tries += 1) {
      const frame = page.frames().findLast((one) => one.url().split("#", 1)[0] === url);
      if (frame !== undefined) {
        await frame.waitForLoadState("load");
        if (await frame.evaluate(() => [...document.images].every((image) => image.complete)))
          return;
      }
      await page.waitForEvent("framenavigated", { timeout: 10_000 });
    }
    throw new Error(`No loaded frame at ${url}.`);
  },
  // How many times an address answered by routeAnswers was asked for.
  routedHits: async (_context: { readonly page: Page }, url: string) => hits.get(url) ?? 0,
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
