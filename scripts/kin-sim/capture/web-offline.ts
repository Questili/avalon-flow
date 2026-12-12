// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- probe the isolated host independently of the emulated device and name the browser binary.
import * as NodePath from "node:path";
import type { Page, Request } from "playwright-core";
import { chromePath } from "../../kin-verify/web.ts";
import { targetOf } from "./web-actions.ts";

export const chromiumErrorPage = "chrome-error://chromewebdata/";
const disconnected = "ERR_INTERNET_DISCONNECTED";

/**
 * Chrome Headless Shell renders an empty document for a failed navigation, so the browser's own
 * no-internet page can only be measured with full Chrome.
 */
export function networkErrorPageRefusal(path = chromePath()) {
  if (!NodePath.basename(path).includes("chrome-headless-shell")) return undefined;
  return "Measuring the browser's no-internet page needs full Chrome: Chrome Headless Shell renders it blank. Set KIN_VERIFY_CHROME to a Chrome or Chromium executable and KIN_VERIFY_HEADLESS=1.";
}

export async function takeDeviceOffline(page: Page, server: string) {
  await page.context().setOffline(true);
  const health = await fetch(new URL("/.well-known/t3/environment", server), {
    signal: AbortSignal.timeout(5000),
  });
  if (!health.ok) throw new Error("The host is not healthy; cannot distinguish device offline");
  await checkDeviceOffline(page);
}

export async function checkDeviceOffline(page: Page) {
  const isolated = await page.evaluate(async () => {
    if (navigator.onLine) return false;
    return fetch("/.well-known/t3/environment", { cache: "no-store" }).then(
      () => false,
      () => true,
    );
  });
  if (!isolated) throw new Error("Fault witness: Chromium was not isolated from a healthy host");
}

export async function focusOfflineReload(page: Page, url: URL, target: string) {
  if (page.url() !== url.href)
    throw new Error("Offline reload did not start on the expected route");
  const documents: Request[] = [];
  const record = (request: Request) => {
    if (
      request.resourceType() === "document" &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    )
      documents.push(request);
  };
  page.on("request", record);
  try {
    // Trigger the app's focus preload before the kit walks Tab order on the resulting document.
    const [frame] = await Promise.all([
      page.waitForEvent("framenavigated", (frame) => frame === page.mainFrame()),
      targetOf(page, target).filter({ visible: true }).first().focus(),
    ]);
    await page.waitForLoadState("domcontentloaded");
    const [request] = documents;
    if (
      frame.url() !== chromiumErrorPage ||
      documents.length !== 1 ||
      request?.url() !== url.href ||
      request.method() !== "GET" ||
      request.failure()?.errorText !== `net::${disconnected}`
    ) {
      throw new Error(
        "Unexpected offline navigation: expected a disconnected reload of the same route",
      );
    }
  } finally {
    page.off("request", record);
  }
}
