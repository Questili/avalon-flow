import { KIN_INVITE_BROWSER_ACCEPT_ROUTE } from "@t3tools/contracts";
import type { Browser, BrowserContext, Page } from "playwright-core";
import type { Host } from "../capture/host.ts";
import { webUrl } from "../capture/web-route.ts";
import { deviceInvite } from "../../kin-verify/actors.ts";
import { mintPairing } from "../../kin-verify/instance.ts";
import { webPoseDevice } from "../kit/web/pose.ts";
import { checkAnchor, targetOf } from "../capture/web-actions.ts";
import type { Actor, Witness } from "./types.ts";
import { trackWire } from "./wire.ts";

const role = {
  owner: "owner",
  meera: "co-owner",
  dev: "lead",
  zoya: "teammate",
  arjun: "teammate",
} as const;

export async function newView(
  browser: Browser,
  host: Host,
  actor: Actor,
  width: number,
  height: number,
) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: "light",
    reducedMotion: "reduce",
    ...webPoseDevice(width),
  });
  try {
    context.setDefaultTimeout(12_000);
    const owner = actor.person === "owner";
    // Use the real browser-session endpoints without navigating. The first document can now
    // start with zero HTTP/app cache, a different host-issued cookie for each device.
    const endpoint = owner ? "/api/auth/browser-session" : KIN_INVITE_BROWSER_ACCEPT_ROUTE;
    const data = owner
      ? { credential: mintPairing(host.instance, "Ambermill browser test").token }
      : {
          secret: await deviceInvite(host.instance, actor.person),
          label: "Ambermill browser test",
        };
    const response = await context.request.post(new URL(endpoint, host.sim.web).href, {
      data,
      maxRedirects: 0,
    });
    if (!response.ok())
      throw new Error(`Browser session for ${actor.person} refused (HTTP ${response.status()})`);
    const page = await context.newPage();
    const wire = await trackWire(page, actor.gate === true);
    const go = async (
      route: string,
      waitUntil: "commit" | "domcontentloaded" = "domcontentloaded",
    ) => {
      if (route.startsWith("chat:") && actor.person === "arjun")
        throw new Error("Resolve Arjun's chat ID in the recipe, not through the teammate alias");
      const url = await webUrl(host, role[actor.person], route, {});
      await page.goto(url.href, { waitUntil });
    };
    return { page, context, wire, go };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function closeView(context: BrowserContext, web: string) {
  try {
    await context.request.post(new URL("/api/auth/sign-out", web).href, { timeout: 4_000 });
  } finally {
    await context.close();
  }
}

function candidates(page: Page, anchor: Witness) {
  const root = anchor.within ? targetOf(page, anchor.within) : page;
  const loc = targetOf(root, anchor.target, anchor.value === undefined ? "wait" : "type").filter({
    visible: true,
  });
  return anchor.disabled === undefined
    ? loc
    : loc.and(
        page.locator(
          anchor.disabled
            ? ':disabled,[aria-disabled="true"]'
            : ':not(:disabled,[aria-disabled="true"])',
        ),
      );
}

export async function observe(page: Page, anchor: Witness) {
  for (const loc of await candidates(page, anchor).all()) {
    if (
      anchor.value === undefined ||
      (await loc.inputValue({ timeout: 1000 }).catch(() => undefined)) === anchor.value
    )
      return true;
  }
  return false;
}

export async function verifyWitness(page: Page, anchor: Witness) {
  if (anchor.value === undefined) return checkAnchor(page, anchor);
  const loc = candidates(page, anchor).first();
  await loc.waitFor();
  if (anchor.scroll) await loc.scrollIntoViewIfNeeded();
  if (!(await observe(page, anchor)))
    throw new Error(`Witness value not present: ${anchor.target}`);
  await checkAnchor(page, anchor);
}
