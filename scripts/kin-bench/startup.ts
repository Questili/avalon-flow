#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off globalTimers:off globalFetch:off - a dev benchmark CLI.
/**
 * A company member opens Chats or Tasks on a phone over slow 4G with CPU slowed 4x: cold, then warm.
 * Serves a checkout's production build with its own `t3 serve` on a seeded kin-verify instance.
 * `node scripts/kin-bench/startup.ts --checkout <dir> --label <name> [--runs 5] [--screens chats,tasks]`
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from "playwright-core";

import { deviceInvite, personIdOf, rpcAs } from "../kin-verify/actors.ts";
import {
  instanceOf,
  isAlive,
  mintPairing,
  ORG,
  readSeed,
  readState,
  stopTree,
  writeState,
  type Instance,
} from "../kin-verify/instance.ts";
import { chromePath } from "../kin-verify/web.ts";

const argv = process.argv.slice(2);
const arg = (name: string, fallback?: string) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : fallback;
};
const flag = (name: string) => argv.includes(`--${name}`);

const checkout = NodePath.resolve(arg("checkout", process.cwd())!);
const label = arg("label", "run")!;
const runs = Number(arg("runs", "5"));
const screens = arg("screens", "chats,tasks")!.split(",");
const person = arg("person", "zoya")!;
const instance = instanceOf(arg("instance", "perfb")!);
const out = NodePath.resolve(
  arg("out", NodePath.join(process.env.TMPDIR ?? "/tmp", "perfb", "runs"))!,
  label,
);
const throttle = !flag("no-throttle");
const quietMs = Number(arg("quiet", "5000"));
NodeFS.mkdirSync(out, { recursive: true });

// Lighthouse's mobileSlow4G, with its DevTools-throttling adjustments (latency x3.75, throughput x0.9).
const SLOW_4G = {
  offline: false,
  latency: 150 * 3.75,
  downloadThroughput: ((1.6 * 1024 * 1024) / 8) * 0.9,
  uploadThroughput: ((750 * 1024) / 8) * 0.9,
};
const CPU_SLOWDOWN = 4;

// What "the list is visible" means on each screen: these texts rendered with a non-empty box.
const READY: Record<string, { path: string; texts: ReadonlyArray<string> }> = {
  chats: { path: "/kin", texts: ["Studio floor", "Chief of staff"] },
  tasks: {
    path: "/kin/{env}/{org}/tasks",
    texts: ["Waiting on you", "re:^[A-Z][a-z]+ the .+ \\(\\d+\\)$"],
  },
};

// With --tap: after the list settles, tap this row and wait until what it opens is drawn.
const TAP: Record<string, { text: string; opened: string }> = {
  chats: {
    text: "Studio floor",
    opened: `/\\/kin\\/[^/]+\\/[^/]+\\/[^/]+$/.test(location.pathname) && document.querySelector('textarea, [contenteditable="true"]') !== null`,
  },
  tasks: {
    text: "Update the onboarding screens (181)",
    opened: `location.search.includes("task=") && [...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent.includes("Update the onboarding screens (181)"))`,
  },
};
const tap = flag("tap");

const log = (line: string) => console.log(`[startup ${label}] ${line}`);

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as NodeNet.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

async function startServer(home: Instance): Promise<{ pid: number; origin: string }> {
  const previous = readState(home);
  if (previous !== undefined && isAlive(previous.pid)) await stopTree(previous.pid);
  const port = await freePort();
  const logFile = NodeFS.openSync(NodePath.join(out, "server.log"), "a");
  const child = NodeChildProcess.spawn(
    process.execPath,
    ["src/bin.ts", "serve", "--base-dir", home.home, "--port", String(port), "--host", "127.0.0.1"],
    {
      cwd: NodePath.join(checkout, "apps", "server"),
      env: {
        ...process.env,
        KIN_ENABLED: "true",
        KIN_VERIFY_DIR: home.meta,
        T3CODE_TELEMETRY_ENABLED: "false",
        T3CODE_HOME: undefined,
        VITE_HTTP_URL: undefined,
        VITE_WS_URL: undefined,
      },
      detached: true,
      stdio: ["ignore", logFile, logFile],
    },
  );
  child.unref();
  const origin = `http://127.0.0.1:${port}`;
  writeState(home, {
    pid: child.pid!,
    commit: "startup-bench",
    startedAt: Date.now(),
    serverPort: port,
    webPort: port,
    origin,
    web: origin,
  });
  for (let waited = 0; waited < 180_000; waited += 250) {
    if (!isAlive(child.pid)) throw new Error(`server exited; see ${out}/server.log`);
    const ok = await fetch(`${origin}/`).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) return { pid: child.pid!, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("server not ready in 180 s");
}

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

const PHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
};

/** Signs the member in the way their phone would: an invite link opened in the browser. */
async function signIn(browser: Browser, origin: string) {
  const context = await browser.newContext(PHONE);
  const page = await context.newPage();
  // A person may hold 10 devices; each run signs in a new one, so earlier runs' go first.
  const owner = await rpcAs(instance, "owner");
  try {
    const personId = personIdOf(instance, person);
    const { devices } = (await owner.call("kin.people.listDevices", { orgId: ORG, personId })) as {
      devices: Array<{ sessionId: string; label: string | null; revokedAt: string | null }>;
    };
    for (const device of devices)
      if (device.revokedAt === null && !device.label?.startsWith("kin-verify"))
        await owner.call("kin.people.revokeDevice", {
          orgId: ORG,
          personId,
          sessionId: device.sessionId,
        });
  } finally {
    owner.close();
  }
  const secret = await deviceInvite(instance, person);
  await page.goto(`${origin}/kin/invite#${secret}`);
  await page
    .getByRole("button", { name: "Continue in the browser" })
    .click({ timeout: 60_000 })
    .catch(() => undefined);
  for (let waited = 0; waited < 90_000; waited += 250) {
    if (!new URL(page.url()).pathname.startsWith("/kin/invite")) break;
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(3000);
  const state = await context.storageState();
  if (state.cookies.length === 0) {
    await page.screenshot({ path: NodePath.join(out, "sign-in-failed.png") });
    const text = (
      await page
        .locator("body")
        .innerText()
        .catch(() => "")
    ).slice(0, 300);
    await context.close();
    throw new Error(`sign-in left no session cookie at ${page.url()}: ${text}`);
  }
  await context.close();
  // Cold keeps only what signing in leaves: the session cookie and storage, no HTTP cache.
  return state;
}

const INIT = String.raw`
(() => {
  const texts = __TEXTS__;
  const marks = (window.__bench = { visibleAt: null, longTasks: [], fcp: null });
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) marks.longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: "longtask", buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (entry.name === "first-contentful-paint") marks.fcp = entry.startTime;
    }).observe({ type: "paint", buffered: true });
  } catch {}
  const visible = (text) => {
    const pattern = text.startsWith("re:") ? new RegExp(text.slice(3)) : null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.nodeValue && node.nodeValue.trim();
      if (value && (pattern ? pattern.test(value) : value === text)) {
        const rect = node.parentElement && node.parentElement.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight) return true;
      }
    }
    return false;
  };
  let scheduled = false;
  const check = () => {
    scheduled = false;
    if (marks.visibleAt !== null || !document.body) return;
    if (texts.every(visible)) {
      // The frame that shows it: the next animation frame after the DOM holds it.
      requestAnimationFrame(() => { marks.visibleAt = performance.now(); observer.disconnect(); });
    }
  };
  const observer = new MutationObserver(() => {
    if (!scheduled) { scheduled = true; requestAnimationFrame(check); }
  });
  const start = () => observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  if (document.documentElement) start(); else document.addEventListener("readystatechange", start, { once: true });
})();
`;

interface Sample {
  readonly screen: string;
  readonly mode: "cold" | "warm";
  readonly fcpMs: number | null;
  readonly visibleMs: number;
  readonly responsiveMs: number;
  readonly scriptEncodedB: number;
  readonly scriptTransferB: number;
  readonly scriptRequests: number;
  readonly allEncodedB: number;
  readonly allTransferB: number;
  readonly documentTransferB: number;
  readonly wsPayloadB: number;
  readonly wsDeflatedB: number;
  readonly wsFrames: number;
  readonly wsPayloadToResponsiveB: number;
  readonly heapMB: number;
  readonly longTaskMs: number;
  /** --tap: from the tap to the chat or task being drawn, and script bytes over the network meanwhile. */
  readonly tapOpenMs?: number;
  readonly tapScriptTransferB?: number;
}

async function measure(
  context: BrowserContext,
  url: string,
  screen: string,
  mode: "cold" | "warm",
  shot: string | undefined,
): Promise<Sample> {
  const page = await context.newPage();
  const cdp: CDPSession = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Performance.enable");
  if (throttle) {
    await cdp.send("Network.emulateNetworkConditions", SLOW_4G);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
  }
  // Wall-clock of each received frame, in the page's performance.now() timeline (set after load).
  const frames: Array<{ at: number; bytes: number; payload: string }> = [];
  let navWall = 0;
  cdp.on("Network.webSocketFrameReceived", (event) =>
    frames.push({
      at: event.timestamp * 1000,
      bytes: Buffer.byteLength(event.response.payloadData),
      payload: event.response.payloadData,
    }),
  );
  cdp.on("Network.webSocketFrameSent", (event) =>
    frames.push({
      at: event.timestamp * 1000,
      bytes: Buffer.byteLength(event.response.payloadData),
      payload: event.response.payloadData,
    }),
  );
  let navMonotonic: number | undefined;
  cdp.on("Network.requestWillBeSent", (event) => {
    if (navMonotonic === undefined && event.type === "Document")
      navMonotonic = event.timestamp * 1000;
  });
  await page.addInitScript(INIT.replace("__TEXTS__", JSON.stringify(READY[screen]!.texts)));
  navWall = Date.now();
  await page.goto(url, { waitUntil: "commit", timeout: 300_000 });
  const deadline = Date.now() + 300_000;
  let visibleMs: number | null = null;
  let responsiveMs: number | null = null;
  while (Date.now() < deadline) {
    await page.waitForTimeout(500);
    const state = (await page
      .evaluate(() => {
        const bench = (
          window as unknown as {
            __bench?: { visibleAt: number | null; longTasks: Array<[number, number]> };
          }
        ).__bench;
        return {
          now: performance.now(),
          visibleAt: bench?.visibleAt ?? null,
          longTasks: bench?.longTasks ?? [],
        };
      })
      .catch(() => undefined)) as
      | { now: number; visibleAt: number | null; longTasks: Array<[number, number]> }
      | undefined;
    if (state === undefined || state.visibleAt === null) continue;
    visibleMs = state.visibleAt;
    const lastEnd = state.longTasks.reduce(
      (max, [start, duration]) => Math.max(max, start + duration),
      0,
    );
    const settledFrom = Math.max(state.visibleAt, lastEnd);
    if (state.now - settledFrom >= quietMs) {
      responsiveMs = settledFrom;
      break;
    }
  }
  if (visibleMs === null || responsiveMs === null) {
    await page
      .screenshot({ path: NodePath.join(out, `${screen}-${mode}-timeout.png`) })
      .catch(() => undefined);
    throw new Error(`${screen} ${mode}: list not visible and settled within 300 s`);
  }
  const resources = (await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    return {
      document: { transfer: nav.transferSize, encoded: nav.encodedBodySize },
      entries: (performance.getEntriesByType("resource") as Array<PerformanceResourceTiming>).map(
        (entry) => ({
          name: entry.name,
          type: entry.initiatorType,
          end: entry.responseEnd,
          encoded: entry.encodedBodySize,
          transfer: entry.transferSize,
        }),
      ),
      fcp: (
        window as unknown as { __bench: { fcp: number | null; longTasks: Array<[number, number]> } }
      ).__bench.fcp,
      longTasks: (window as unknown as { __bench: { longTasks: Array<[number, number]> } }).__bench
        .longTasks,
      timeOrigin: performance.timeOrigin,
    };
  })) as {
    document: { transfer: number; encoded: number };
    entries: Array<{ name: string; type: string; end: number; encoded: number; transfer: number }>;
    fcp: number | null;
    longTasks: Array<[number, number]>;
    timeOrigin: number;
  };
  const before = resources.entries.filter((entry) => entry.end <= responsiveMs!);
  const scripts = before.filter((entry) => /\.m?js(\?|$)/.test(new URL(entry.name).pathname));
  const sum = (
    list: ReadonlyArray<{ encoded: number; transfer: number }>,
    key: "encoded" | "transfer",
  ) => list.reduce((total, entry) => total + entry[key], 0);
  // CDP timestamps are monotonic seconds; align the navigation request with performance.now() 0.
  const origin = navMonotonic ?? 0;
  const toPage = (at: number) => at - origin;
  const untilVisible = frames.filter((frame) => toPage(frame.at) <= visibleMs!);
  const untilResponsive = frames.filter((frame) => toPage(frame.at) <= responsiveMs!);
  const wsDeflated = NodeZlib.deflateRawSync(
    Buffer.from(untilVisible.map((frame) => frame.payload).join("")),
  ).byteLength;
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.collectGarbage");
  const heap = (await cdp.send("Runtime.getHeapUsage")) as { usedSize: number };
  if (shot !== undefined) await page.screenshot({ path: shot });
  NodeFS.writeFileSync(
    NodePath.join(out, `${screen}-${mode}-resources.json`),
    JSON.stringify(
      {
        visibleMs,
        responsiveMs,
        resources,
        frames: frames.map((frame) => ({
          at: toPage(frame.at),
          bytes: frame.bytes,
          head: frame.payload.slice(0, 160),
          ...(mode === "cold" && flag("full-frames") ? { payload: frame.payload } : {}),
        })),
      },
      null,
      1,
    ),
  );
  void navWall;
  const sample: Sample = {
    screen,
    mode,
    fcpMs: resources.fcp,
    visibleMs,
    responsiveMs,
    scriptEncodedB: sum(scripts, "encoded"),
    scriptTransferB: sum(scripts, "transfer"),
    scriptRequests: scripts.length,
    allEncodedB: sum(before, "encoded") + resources.document.encoded,
    allTransferB: sum(before, "transfer") + resources.document.transfer,
    documentTransferB: resources.document.transfer,
    wsPayloadB: untilVisible.reduce((total, frame) => total + frame.bytes, 0),
    wsDeflatedB: wsDeflated,
    wsFrames: untilVisible.length,
    wsPayloadToResponsiveB: untilResponsive.reduce((total, frame) => total + frame.bytes, 0),
    heapMB: heap.usedSize / 1024 / 1024,
    longTaskMs: resources.longTasks.reduce((total, [, duration]) => total + duration, 0),
  };
  if (tap) {
    const target = TAP[screen]!;
    const tapAt = await page.evaluate(() => performance.now());
    await page.getByText(target.text, { exact: true }).first().click({ timeout: 30_000 });
    await page.waitForFunction(target.opened, undefined, { timeout: 300_000, polling: 100 });
    const openAt = await page.evaluate(() => performance.now());
    const after = (await page.evaluate(
      (from) =>
        (performance.getEntriesByType("resource") as Array<PerformanceResourceTiming>)
          .filter((entry) => entry.responseEnd > from && /\.m?js(\?|$)/.test(entry.name))
          .reduce((total, entry) => total + entry.transferSize, 0),
      tapAt,
    )) as number;
    Object.assign(sample, { tapOpenMs: openAt - tapAt, tapScriptTransferB: after });
    if (shot !== undefined) await page.screenshot({ path: shot.replace(/\.png$/, "-tapped.png") });
  }
  await cdp.detach().catch(() => undefined);
  await page.close();
  return sample;
}

/**
 * `--checks`: what must still work, unthrottled, each with a screenshot. Prints one line per check
 * and fails the run when any fails.
 */
async function checks(
  browser: Browser,
  origin: string,
  storage: StorageState,
  environmentId: string,
) {
  const results: Array<{ check: string; ok: boolean; note: string }> = [];
  const shotOf = (name: string) => NodePath.join(out, `check-${name}.png`);
  const run = async (
    check: string,
    path: string,
    body: (page: Page, context: BrowserContext) => Promise<string>,
    signedIn: StorageState | undefined = storage,
  ) => {
    const context = await browser.newContext({ ...PHONE, storageState: signedIn });
    const page = await context.newPage();
    try {
      await page.goto(`${origin}${path}`);
      const note = await body(page, context);
      results.push({ check, ok: true, note });
    } catch (error) {
      results.push({ check, ok: false, note: String(error).slice(0, 300) });
    } finally {
      await page.screenshot({ path: shotOf(check) }).catch(() => undefined);
      await context.close();
    }
    log(`check ${check}: ${results.at(-1)!.ok ? "ok" : "FAILED"} ${results.at(-1)!.note}`);
  };
  const lite = (page: Page) => page.locator(".kf").count();
  const tasksPath = `/kin/${environmentId}/${ORG}/tasks`;
  await run("chats-open-chat", "/kin", async (page) => {
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    const before = await lite(page);
    await page.getByText("Studio floor", { exact: true }).first().click();
    await page.waitForFunction(TAP.chats!.opened, undefined, { timeout: 120_000 });
    return `first screen ${before === 1 ? "lite" : "app"}; chat opened at ${new URL(page.url()).pathname}`;
  });
  await run("tasks-open-task", tasksPath, async (page) => {
    await page.getByText(TAP.tasks!.text, { exact: true }).first().waitFor({ timeout: 60_000 });
    await page.getByText(TAP.tasks!.text, { exact: true }).first().click();
    await page.waitForFunction(TAP.tasks!.opened, undefined, { timeout: 120_000 });
    return `task sheet open at ${new URL(page.url()).search}`;
  });
  await run("chats-settings", "/kin", async (page) => {
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.getByText("Notifications", { exact: true }).first().waitFor({ timeout: 120_000 });
    return "Settings open (Profile, Notifications)";
  });
  await run("tasks-team-tab", tasksPath, async (page) => {
    await page.getByText(TAP.tasks!.text, { exact: true }).first().waitFor({ timeout: 60_000 });
    await page.getByRole("tab", { name: /^Team/ }).first().click();
    await page.waitForFunction(
      () =>
        document.querySelector(".kf") === null &&
        [...document.querySelectorAll("[aria-label^='Team, ']")].some(
          (one) =>
            one.getAttribute("aria-pressed") === "true" ||
            one.getAttribute("data-pressed") !== null ||
            one.getAttribute("aria-checked") === "true",
        ),
      undefined,
      { timeout: 120_000 },
    );
    return "Team tab selected in the app";
  });
  await run("chunk-fails-once-reloads", "/kin", async (page, context) => {
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    let failed = 0;
    await context.route(/\/assets\/(?:main|app-shell)-[^/]+\.js$/, (route) =>
      failed++ === 0 ? route.abort() : route.continue(),
    );
    await page.getByText("Studio floor", { exact: true }).first().click();
    await page.waitForFunction(TAP.chats!.opened, undefined, { timeout: 120_000 });
    return `main chunk failed ${failed > 0 ? "once" : "never (not requested)"}, then the chat opened`;
  });
  await run("offline-error-page", "/kin", async (page, context) => {
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    await context.route(/\/assets\/(?:main|app-shell)-[^/]+\.js$/, (route) => route.abort());
    await context.setOffline(true);
    await page.getByText("Studio floor", { exact: true }).first().click();
    await page.locator("#boot-error").waitFor({ state: "visible", timeout: 120_000 });
    return `error page: ${(await page.locator("#boot-error").innerText()).split("\n").slice(0, 2).join(" / ")}`;
  });
  await run(
    "owner-app",
    `/pair#token=${mintPairing(instance, "startup bench owner").token}`,
    async (page) => {
      await page.waitForFunction(() => !location.pathname.startsWith("/pair"), undefined, {
        timeout: 60_000,
      });
      await page.waitForTimeout(8000);
      const lite = await page.locator(".kf").count();
      const error = await page.locator("#boot-error").count();
      if (lite !== 0 || error !== 0) throw new Error(`lite ${lite} error ${error}`);
      return `owner app mounted at ${new URL(page.url()).pathname}`;
    },
    undefined,
  );
  NodeFS.writeFileSync(NodePath.join(out, "checks.json"), JSON.stringify(results, null, 1));
  if (results.some((result) => !result.ok)) process.exitCode = 1;
}

const median = (values: ReadonlyArray<number>) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

async function main() {
  const seed = readSeed(instance);
  if (seed === undefined)
    throw new Error(`instance ${instance.name} has no seed; run kin-verify up first`);
  log(`checkout ${checkout}; out ${out}`);
  const server = await startServer(instance);
  log(`server ${server.origin} pid ${server.pid}`);
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  const samples: Array<Sample> = [];
  try {
    const storage = await signIn(browser, server.origin);
    NodeFS.writeFileSync(
      NodePath.join(out, "storage-keys.json"),
      JSON.stringify(
        {
          cookies: storage.cookies.map((cookie) => cookie.name),
          origins: storage.origins.map((origin) => ({
            origin: origin.origin,
            keys: origin.localStorage.map((item) => item.name),
          })),
        },
        null,
        1,
      ),
    );
    if (flag("checks")) {
      await checks(browser, server.origin, storage, seed.environmentId);
      return;
    }
    for (let run = 0; run < runs; run++) {
      for (const screen of screens) {
        const url = `${server.origin}${READY[screen]!.path.replace("{env}", seed.environmentId).replace("{org}", ORG)}`;
        const context = await browser.newContext({ ...PHONE, storageState: storage });
        try {
          const cold = await measure(
            context,
            url,
            screen,
            "cold",
            run === 0 ? NodePath.join(out, `${screen}-cold.png`) : undefined,
          );
          const warm = await measure(
            context,
            url,
            screen,
            "warm",
            run === 0 ? NodePath.join(out, `${screen}-warm.png`) : undefined,
          );
          samples.push(cold, warm);
          log(
            `run ${run + 1} ${screen}: cold visible ${cold.visibleMs.toFixed(0)} responsive ${cold.responsiveMs.toFixed(0)} script ${cold.scriptEncodedB} (${cold.scriptRequests}) ws ${cold.wsPayloadB} heap ${cold.heapMB.toFixed(1)}MB | warm visible ${warm.visibleMs.toFixed(0)} responsive ${warm.responsiveMs.toFixed(0)} transfer ${warm.scriptTransferB}${tap ? ` | tap cold ${cold.tapOpenMs?.toFixed(0)} warm ${warm.tapOpenMs?.toFixed(0)}` : ""}`,
          );
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close().catch(() => undefined);
    await stopTree(server.pid);
  }
  NodeFS.writeFileSync(NodePath.join(out, "samples.json"), JSON.stringify(samples, null, 1));
  const keys = [
    "fcpMs",
    "visibleMs",
    "responsiveMs",
    "scriptEncodedB",
    "scriptTransferB",
    "scriptRequests",
    "allEncodedB",
    "allTransferB",
    "documentTransferB",
    "wsPayloadB",
    "wsDeflatedB",
    "wsFrames",
    "wsPayloadToResponsiveB",
    "heapMB",
    "longTaskMs",
    "tapOpenMs",
    "tapScriptTransferB",
  ] as const;
  const summary: Record<string, Record<string, number>> = {};
  for (const screen of screens)
    for (const mode of ["cold", "warm"] as const) {
      const group = samples.filter((sample) => sample.screen === screen && sample.mode === mode);
      summary[`${screen}-${mode}`] = Object.fromEntries(
        keys.map((key) => [key, median(group.map((sample) => Number(sample[key] ?? 0)))]),
      );
    }
  NodeFS.writeFileSync(NodePath.join(out, "summary.json"), JSON.stringify(summary, null, 1));
  console.table(summary);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
