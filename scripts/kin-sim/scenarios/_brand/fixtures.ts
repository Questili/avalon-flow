// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- faults are confined to the disposable simulator and browser context.
import type { Page } from "playwright-core";
import type { Host } from "../../capture/host.ts";
import { controlRequest } from "../../core/instance.ts";
import * as NodeURL from "node:url";
import { BRAND_CACHE, brandCacheKey } from "../../brand/copy.ts";
import * as NodePath from "node:path";
import {
  DEFAULT_SERVER_SETTINGS,
  defaultInstanceIdForDriver,
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
  resolveProjectProviderInstanceEnabled,
  ServerConfig,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

type Setup = (page: Page, host: Host) => Promise<(() => Promise<void>) | void>;
const mainJs = /\/assets\/main-[^/]+\.js$/;
const bootHeading = (page: Page) => page.getByRole("heading", { name: "T3 Code failed to start" });
const faultCounts = new WeakMap<Page, { hits: number; navigations: number }>();

export const bootFault = {
  async setup(page, host) {
    // Keep the bootstrap script itself healthy: it is the code that paints the error page.
    await page.goto(host.sim.web);
    await page.locator("#boot-shell").waitFor({ state: "hidden" });
    if (await bootHeading(page).count())
      throw new Error("Boot failure witness passed on a healthy load");
    const counts = { hits: 0, navigations: 0 };
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) counts.navigations++;
    });
    await page.route(mainJs, async (request) => {
      if (new URL(request.request().url()).origin !== new URL(host.sim.web).origin)
        return request.abort();
      counts.hits++;
      await request.fulfill({
        status: 500,
        contentType: "text/plain",
        body: "Fixture: entry chunk unavailable",
      });
    });
    faultCounts.set(page, counts);
  },
  async act(page) {
    await bootHeading(page)
      .waitFor()
      .catch(() => {
        throw new Error(
          `Boot error heading not painted after ${faultCounts.get(page)?.hits ?? 0} HTTP fault hits`,
        );
      });
    const counts = faultCounts.get(page);
    if (!counts || counts.hits < 2 || counts.navigations < 2)
      throw new Error("Expected the built app to retry the failed entry chunk on reload");
    const issueLink = page.locator('#boot-error a[href*="issues/new"]').first();
    const href = await issueLink.getAttribute("href");
    if (!href || new URL(href, page.url()).searchParams.get("title") !== "T3 Code failed to start")
      throw new Error("Boot error report URL did not carry the upstream issue title");
    return [
      `Static JS HTTP 500 served ${counts.hits} times over ${counts.navigations} navigations; bootstrap rendered the failure after reload.`,
      "Wrong-state control: a healthy load completed without the error heading.",
      "The issue title in the report link is T3 Code failed to start (not opened).",
    ];
  },
} satisfies { setup: Setup; act: (page: Page) => Promise<ReadonlyArray<string>> };

const remoteOrigin = "https://ambermill-remote.invalid";
const remoteLabel = "Ambermill demo remote";
const descriptor = "/.well-known/t3/environment";
const faultPath = "/api/brand-sweep/peer-descriptor";
const connectionId = "brand-audit-remote";
const target = { environmentId: connectionId, connectionId, label: remoteLabel };
const unreachable = "brand-connection-http-503";

export const connectionFault = {
  async setup(page, host) {
    const origin = new URL(host.sim.web).origin;
    const putRule = (rules: unknown) =>
      controlRequest(host.sim.control, "http-rules", "PUT", rules);
    // Write browser-local catalog data only, before the app starts; no second host or credentials.
    await page.route(`${origin}/__brand/catalog`, (r) =>
      r.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Catalog fixture</title>",
      }),
    );
    await page.goto(`${origin}/settings/connections`);
    await page.getByRole("button", { name: "Add environment", exact: true }).waitFor();
    if (await page.getByText(`T3 Code on ${remoteLabel} did not answer`, { exact: true }).count())
      throw new Error("Connection fault witness passed without the saved peer/HTTP fault");
    await page.goto(`${origin}/__brand/catalog`);
    await page.evaluate(
      async ({ target, remoteOrigin }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("t3code:connection-runtime");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
          request.onupgradeneeded = () => request.transaction?.abort();
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction("catalog", "readwrite");
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
            tx.objectStore("catalog").put(
              JSON.stringify({
                schemaVersion: 1,
                targets: [{ _tag: "BearerConnectionTarget", ...target }],
                profiles: [
                  {
                    _tag: "BearerConnectionProfile",
                    ...target,
                    httpBaseUrl: remoteOrigin,
                    wsBaseUrl: remoteOrigin.replace("https:", "wss:"),
                  },
                ],
                credentials: [
                  {
                    connectionId: target.connectionId,
                    credential: {
                      _tag: "BearerConnectionCredential",
                      token: "invented-no-authority",
                    },
                  },
                ],
                remoteDpopTokens: [],
                disabledEnvironmentIds: [],
              }),
              "document",
            );
          });
        } finally {
          db.close();
        }
      },
      { target, remoteOrigin },
    );

    // Proxy only the synthetic peer's discovery to the sim HTTP rule. Its primary app socket stays live.
    await page.route(`${remoteOrigin}/**`, async (route) => {
      if (new URL(route.request().url()).pathname !== descriptor) return route.abort();
      const result = await fetch(new URL(faultPath, host.sim.server));
      await route.fulfill({
        status: result.status,
        contentType: "text/plain",
        headers: { "access-control-allow-origin": origin },
        body: await result.text(),
      });
    });
    await putRule([
      {
        id: unreachable,
        match: { method: "GET", path: faultPath },
        action: { status: 503 },
        times: 25,
      },
    ]);
    return async () => {
      await putRule([]);
    };
  },
  async act(page, host) {
    await page.getByText(remoteLabel, { exact: true }).first().waitFor();
    await page
      .getByRole("button", { name: "Details", exact: true })
      .filter({ visible: true })
      .first()
      .click();
    const clipboard = await page.evaluateHandle(() => {
      const result = { text: "" };
      Object.defineProperty(navigator.clipboard, "writeText", {
        value: async (text: string) => {
          result.text = text;
        },
      });
      return result;
    });
    try {
      await page.getByRole("button", { name: "Copy diagnostics", exact: true }).click();
      await page.waitForFunction(
        (state) => state.receipt.text.startsWith(`T3 Code connection to ${state.label}:`),
        { receipt: clipboard, label: remoteLabel },
      );
    } finally {
      await clipboard.dispose();
    }
    const state = await controlRequest<{ httpRules: ReadonlyArray<{ id: string; hits: number }> }>(
      host.sim.control,
      "state",
    );
    if (!state.httpRules.some(({ id, hits }) => id === unreachable && hits > 0))
      throw new Error("Connection witness did not hit the simulator HTTP fault");
    return [
      "A browser-only saved peer exercised the sim's real 503 HTTP fault.",
      "Wrong-state control: the healthy Environments page did not show the error.",
      "The copied diagnostics begin “T3 Code connection to Ambermill demo remote:” (clipboard, not pixels).",
    ];
  },
} satisfies { setup: Setup; act: (page: Page, host: Host) => Promise<ReadonlyArray<string>> };

export const pairingReply: Setup = async (page, host) => {
  await page.route(new URL("/api/auth/pairing-token", host.sim.web).href, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({
      response,
      json: { ...((await response.json()) as object), credential: "invented-no-authority" },
    });
  });
};

const configCodec = Schema.toCodecJson(ServerConfig);
type WireConfig = typeof ServerConfig.Encoded;

function configFixture(id: string, change: (config: WireConfig) => WireConfig): Setup {
  return async (_page, host) => {
    const raw = await host.sim.rpc("owner", "server.getConfig");
    // The RPC response is already wire JSON. Keep fields the client can decode but not re-encode.
    Schema.decodeUnknownSync(configCodec)(raw);
    await host.sim.setRules([
      {
        id,
        match: { method: "subscribeServerConfig" },
        action: {
          kind: "replace",
          value: { version: 1, type: "snapshot", config: change(raw as WireConfig) },
        },
      },
    ]);
    return async () => {
      await host.sim.setRules([]);
    };
  };
}
type ProviderPose = "disabled" | "welcome" | "multiple" | "managed";
function fixtureDriver(pose: ProviderPose) {
  const primary = ProviderDriverKind.make(
    DEFAULT_SERVER_SETTINGS.textGenerationModelSelection.instanceId,
  );
  if (pose === "managed" || pose === "welcome") return primary;
  const alternatives = Object.keys(PROVIDER_DISPLAY_NAMES)
    .map((driver) => ProviderDriverKind.make(driver))
    .filter(
      (driver) =>
        driver !== primary &&
        resolveProjectProviderInstanceEnabled(
          DEFAULT_SERVER_SETTINGS,
          null,
          defaultInstanceIdForDriver(driver),
        ),
    );
  const [alternate] = alternatives;
  if (alternatives.length !== 1 || alternate === undefined)
    throw new Error("Provider brand fixtures expect exactly one other built-in default");
  return alternate;
}

export function providerFixtureLabel(pose: ProviderPose) {
  const label = PROVIDER_DISPLAY_NAMES[fixtureDriver(pose)];
  if (!label) throw new Error(`No display label for provider fixture ${pose}`);
  return label;
}

export function providerConfig(pose: ProviderPose): Setup {
  return configFixture(`brand-provider-${pose}`, (config) => {
    const driver = fixtureDriver(pose);
    const provider = config.providers.find(
      (one) => one.instanceId === defaultInstanceIdForDriver(driver),
    );
    if (!provider)
      throw new Error(`The isolated host has no default ${driver} provider descriptor`);
    const { message: _message, ...base } = provider;
    const settings =
      pose === "managed"
        ? {
            ...config.settings,
            providerInstances: {
              ...config.settings.providerInstances,
              [provider.instanceId]: { enabled: true, driver, config: { setupMode: "managed" } },
            },
          }
        : config.settings;
    const next: WireConfig["providers"][number] = {
      ...base,
      enabled: pose !== "disabled",
      installed: true,
      status: pose === "disabled" ? "disabled" : "ready",
      auth:
        pose === "managed"
          ? { status: "unauthenticated" }
          : { status: "authenticated", subscriptionSharing: pose === "welcome" },
    };
    return {
      ...config,
      settings,
      providers: config.providers.map((one) => (one === provider ? next : one)),
    };
  });
}

export const diskPressure = configFixture("brand-disk-pressure", (config) => ({
  ...config,
  hostPressure: {
    memory: "none",
    cpu: "none",
    io: "none",
    disk: "severe",
    diskFreeBytes: 250_000_000,
    heaviestAgents: [],
  },
}));

export const providerCallback: Setup = async (page, host) => {
  if (host.brand?.variant !== "avalon-flow") throw new Error("Expected the scoped server renderer");
  const source = NodePath.join(
    BRAND_CACHE,
    brandCacheKey(host.brand),
    "apps/server/src/provider/CodexAuthCallbackPage.ts",
  );
  const { codexAuthCallbackPage } = (await import(NodeURL.pathToFileURL(source).href)) as {
    codexAuthCallbackPage: (
      success: boolean,
      returnUrl: string | undefined,
      nonce: string,
    ) => string;
  };
  await page.route(new URL("/auth/callback", host.sim.web).href, (r) =>
    r.fulfill({
      contentType: "text/html",
      body: codexAuthCallbackPage(false, undefined, "brand-fixture"),
    }),
  );
};

export const storedDeviceLabels: Setup = async (_page, host) => {
  await host.sim.setRules([
    {
      id: "brand-stored-devices",
      match: { method: "kin.people.listDevices" },
      action: {
        kind: "replace",
        value: {
          devices: [
            { sessionId: "brand-web", label: "T3 Code Web", deviceType: "browser" },
            { sessionId: "brand-phone", label: "T3 Code Mobile", deviceType: "mobile" },
          ].map((device) => ({
            ...device,
            boundAt: "2026-12-01T10:00:00.000Z",
            expiresAt: "2029-01-06T10:00:00.000Z",
            revokedAt: null,
          })),
        },
      },
    },
  ]);
  return async () => {
    await host.sim.setRules([]);
  };
};
