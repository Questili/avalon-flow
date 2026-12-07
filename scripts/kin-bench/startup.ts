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

import { chromium, type Browser, type BrowserContext, type CDPSession } from "playwright-core";

import { deviceInvite } from "../kin-verify/actors.ts";
import {
  instanceOf,
  isAlive,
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
  await cdp.detach().catch(() => undefined);
  await page.close();
  return sample;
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
            `run ${run + 1} ${screen}: cold visible ${cold.visibleMs.toFixed(0)} responsive ${cold.responsiveMs.toFixed(0)} script ${cold.scriptEncodedB} (${cold.scriptRequests}) ws ${cold.wsPayloadB} heap ${cold.heapMB.toFixed(1)}MB | warm visible ${warm.visibleMs.toFixed(0)} responsive ${warm.responsiveMs.toFixed(0)} transfer ${warm.scriptTransferB}`,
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
