#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch -- a dev benchmark CLI.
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

import { database, deviceInvite, personIdOf, rpcAs } from "../kin-verify/actors.ts";
import { BENCH } from "../kin-verify/benchSeed.ts";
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
import { firstPaintMedian } from "./stats.ts";
import { chromePath } from "../kin-verify/web.ts";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";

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
const PALETTE_SEARCH = "Search commands, projects, and threads...";
const instance = instanceOf(arg("instance", "perfb")!);
const e2e = flag("e2e");
const out = NodePath.resolve(
  arg("out", NodePath.join(process.env.TMPDIR ?? "/tmp", "runs"))!,
  label,
);
const throttle = !flag("no-throttle");
const coldOnly = flag("cold-only");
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
const LIFECYCLE_READY: Record<string, { path: string; texts: ReadonlyArray<string> }> = {
  chats: { path: "/kin", texts: ["Chief of staff", "Finance"] },
  tasks: {
    path: "/kin/{env}/{org}/tasks",
    texts: ["Design the booking flow screens", "Patient onboarding copy and walkthrough"],
  },
};
let activeReady = READY;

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
// With --e2e: wait this long after the list shows before tapping (0: tap as soon as it can).
const tapAfterMs = Number(arg("tap-after", "0"));
const touch = flag("touch");
const TASK_TITLE = /^[A-Z][a-z]+ the .+ \(\d+\)$/;

// With --e2e: tap the row the moment the list shows it; done when what it opens shows these texts.
const OPENED_TEXTS: Record<string, ReadonlyArray<string>> = {
  chats: ["bench: the last message in the studio floor"],
  tasks: [
    "re:^Update the onboarding screens \\(181\\)$",
    "re:^(Steps|Notes|Comments|Due|Holder|Who has it)",
  ],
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
    await new Promise<void>((resolve) => scheduleKinBounded({ delayMs: 250, maxRuns: 1 }, resolve));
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
  if (person === "owner") {
    await page.goto(`${origin}/pair#token=${mintPairing(instance, "startup bench owner").token}`);
    for (let waited = 0; waited < 90_000; waited += 250) {
      if (!new URL(page.url()).pathname.startsWith("/pair")) break;
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(3000);
    const state = await context.storageState();
    await context.close();
    if (state.cookies.length === 0) throw new Error("owner pairing left no session cookie");
    return state;
  }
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
  const openedTexts = __OPENED__;
  const openedWhere = () => location.search.includes("task=") || (/^\/kin\/[^/]+\/[^/]+\/[^/]+$/.test(location.pathname) && !location.pathname.endsWith("/tasks"));
  const marks = (window.__bench = { visibleAt: null, openedAt: null, tappedAt: null, frameAt: null, longTasks: [], fcp: null });
  addEventListener("pointerdown", () => { if (marks.tappedAt === null) marks.tappedAt = performance.now(); }, true);
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) marks.longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: "longtask", buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (entry.name === "first-contentful-paint") marks.fcp = entry.startTime;
    }).observe({ type: "paint", buffered: true });
  } catch {}
  const visible = (text) => !!rectOf(text);
  const rectOf = (text) => {
    const pattern = text.startsWith("re:") ? new RegExp(text.slice(3)) : null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.nodeValue && node.nodeValue.trim();
      if (value && (pattern ? pattern.test(value) : value === text)) {
        const rect = node.parentElement && node.parentElement.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight) return rect;
      }
    }
    return null;
  };
  // Where the tapped title sits from the first frame on: a loading frame should not move it.
  marks.title = { first: null, last: null, maxShift: 0 };
  const sampleTitle = () => {
    const rect = rectOf(openedTexts[0]);
    if (!rect) return;
    const now = { top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), height: Math.round(rect.height) };
    const first = marks.title.first ?? (marks.title.first = now);
    marks.title.last = now;
    const shift = Math.max(Math.abs(now.top - first.top), Math.abs(now.left - first.left), Math.abs(now.width - first.width), Math.abs(now.height - first.height));
    marks.title.maxShift = Math.max(marks.title.maxShift, shift);
  };
  let scheduled = false;
  const check = () => {
    scheduled = false;
    if (!document.body) return;
    if (marks.visibleAt === null && texts.every(visible)) {
      // The frame that shows it: the next animation frame after the DOM holds it.
      requestAnimationFrame(() => { if (marks.visibleAt === null) marks.visibleAt = performance.now(); if (!openedTexts) observer.disconnect(); });
    }
    // Something of the destination on screen: where it opens, under the title of what was tapped.
    if (openedTexts && marks.frameAt === null && marks.tappedAt !== null && openedWhere() && visible(openedTexts[0])) {
      requestAnimationFrame(() => { if (marks.frameAt === null) marks.frameAt = performance.now(); });
    }
    if (openedTexts && marks.tappedAt !== null && marks.openedAt === null && openedWhere()) sampleTitle();
    if (openedTexts && marks.openedAt === null && openedWhere() && openedTexts.every(visible)) {
      requestAnimationFrame(() => { if (marks.openedAt === null) { marks.openedAt = performance.now(); sampleTitle(); } observer.disconnect(); });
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
  /** Script fetched after the list showed, until the quiet window ended: what it loads ahead. */
  readonly afterVisibleScriptEncodedB: number;
  readonly afterVisibleScriptTransferB: number;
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
  await page.addInitScript(
    INIT.replace("__TEXTS__", JSON.stringify(activeReady[screen]!.texts)).replace(
      "__OPENED__",
      e2e ? JSON.stringify(OPENED_TEXTS[screen]) : "null",
    ),
  );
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
  const isScript = (entry: { name: string }) => /\.m?js(\?|$)/.test(new URL(entry.name).pathname);
  const before = resources.entries.filter((entry) => entry.end <= responsiveMs!);
  const scripts = before.filter(isScript);
  // Everything that arrived after the list showed, up to now (the quiet window after it settled):
  // cut at "responsive", a fetch that never blocked the main thread would not be counted at all.
  const scriptsAfterVisible = resources.entries.filter(
    (entry) => isScript(entry) && entry.end > visibleMs!,
  );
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
    afterVisibleScriptEncodedB: sum(scriptsAfterVisible, "encoded"),
    afterVisibleScriptTransferB: sum(scriptsAfterVisible, "transfer"),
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

/** `--e2e`: open the page, tap the row the moment it shows, and time until what it opens is drawn. */
async function measureE2e(
  context: BrowserContext,
  url: string,
  screen: string,
  mode: "cold" | "warm",
  shot: string | undefined,
): Promise<Record<string, number | string>> {
  const page = await context.newPage();
  const cdp: CDPSession = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  if (throttle) {
    await cdp.send("Network.emulateNetworkConditions", SLOW_4G);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
  }
  const target = TAP[screen]!;
  // Visible here is the row it taps: the rest of the list may still be filling in when it opens.
  await page.addInitScript(
    INIT.replace("__TEXTS__", JSON.stringify([target.text])).replace(
      "__OPENED__",
      JSON.stringify(OPENED_TEXTS[screen]),
    ),
  );
  await page.goto(url, { waitUntil: "commit", timeout: 300_000 });
  if (tapAfterMs > 0) {
    await page.waitForFunction(
      () =>
        (window as unknown as { __bench: { visibleAt: number | null } }).__bench.visibleAt !== null,
      undefined,
      { timeout: 300_000, polling: 100 },
    );
    await page.waitForTimeout(tapAfterMs);
  }
  // --touch taps as a finger does: no hover first, so nothing preloads before the press.
  const row = page.getByText(target.text, { exact: true }).first();
  await (touch ? row.tap({ timeout: 300_000 }) : row.click({ timeout: 300_000 }));
  if (shot !== undefined && tapAfterMs > 0) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: shot.replace(/\.png$/, "-400ms-after-tap.png") });
  }
  await page
    .waitForFunction(
      () =>
        (window as unknown as { __bench: { openedAt: number | null } }).__bench.openedAt !== null,
      undefined,
      { timeout: Number(arg("open-timeout", "300000")), polling: 250 },
    )
    .catch(async (error: unknown) => {
      await page.screenshot({ path: NodePath.join(out, `${screen}-${mode}-e2e-timeout.png`) });
      const text = await page
        .locator("body")
        .innerText()
        .catch(() => "");
      NodeFS.writeFileSync(
        NodePath.join(out, `${screen}-${mode}-e2e-timeout.txt`),
        `${page.url()}\n${text}`,
      );
      throw error;
    });
  const marks = (await page.evaluate(() => {
    const bench = (
      window as unknown as {
        __bench: {
          visibleAt: number;
          openedAt: number;
          tappedAt: number;
          frameAt: number | null;
          title: { first: unknown; last: unknown; maxShift: number };
        };
      }
    ).__bench;
    const scripts = (performance.getEntriesByType("resource") as Array<PerformanceResourceTiming>)
      .filter((entry) => entry.responseEnd <= bench.openedAt && /\.m?js(\?|$)/.test(entry.name))
      .reduce(
        (total, entry) => ({
          encoded: total.encoded + entry.encodedBodySize,
          transfer: total.transfer + entry.transferSize,
        }),
        { encoded: 0, transfer: 0 },
      );
    return {
      visibleAt: bench.visibleAt,
      openedAt: bench.openedAt,
      tappedAt: bench.tappedAt,
      frameAt: bench.frameAt ?? bench.openedAt,
      title: bench.title,
      scripts,
    };
  })) as {
    visibleAt: number;
    tappedAt: number;
    openedAt: number;
    frameAt: number;
    title: { first: unknown; last: unknown; maxShift: number };
    scripts: { encoded: number; transfer: number };
  };
  if (shot !== undefined) await page.screenshot({ path: shot });
  await cdp.detach().catch(() => undefined);
  await page.close();
  return {
    screen,
    mode,
    e2eVisibleMs: marks.visibleAt,
    e2eTappedMs: marks.tappedAt,
    e2eFrameMs: marks.frameAt,
    e2eOpenedMs: marks.openedAt,
    e2eTitleShiftPx: marks.title.maxShift,
    e2eTitle: JSON.stringify(marks.title),
    e2eScriptEncodedB: marks.scripts.encoded,
    e2eScriptTransferB: marks.scripts.transfer,
  };
}

/**
 * `--coding`: T3's own coding screens on a wide window. Times the thread list ready at
 * `/pull-requests` ("New thread" shown) and, from its click, the new thread's composer ready.
 */
async function measureCoding(
  context: BrowserContext,
  origin: string,
  mode: "cold" | "warm",
  shot: string | undefined,
): Promise<Record<string, number | string>> {
  const page = await context.newPage();
  const cdp: CDPSession = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  if (throttle) {
    await cdp.send("Network.emulateNetworkConditions", SLOW_4G);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
  }
  await page.goto(`${origin}/pull-requests`, { waitUntil: "commit", timeout: 300_000 });
  // Read in the page on the frame it shows, so both sides poll alike.
  const at = async (ready: () => boolean | number) =>
    Number(
      await (
        await page.waitForFunction(ready, undefined, { timeout: 300_000, polling: "raf" })
      ).jsonValue(),
    );
  const sidebarMs = await at(() => {
    if (!document.body) return false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if (
        node.nodeValue?.trim() === "New thread" &&
        node.parentElement!.getBoundingClientRect().width > 0
      )
        return performance.now();
    return false;
  });
  // --click-after: a person reads the list first; 0 clicks the moment it shows.
  const clickAfterMs = Number(arg("click-after", "0"));
  if (clickAfterMs > 0) await page.waitForTimeout(clickAfterMs);
  const clickAt = await page.evaluate(() => performance.now());
  await page.getByText("New thread", { exact: true }).first().click({ timeout: 300_000 });
  const composerMs = await at(
    () =>
      !location.pathname.startsWith("/pull-requests") &&
      document.querySelector('[contenteditable="true"], textarea') !== null &&
      performance.now(),
  );
  if (shot !== undefined) {
    await page.screenshot({ path: shot });
    const timeline = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      const marks = performance
        .getEntriesByType("mark")
        .map((mark) => `${mark.startTime.toFixed(0)}\tmark\t${mark.name}`);
      return [
        `nav request ${nav.requestStart.toFixed(0)} response ${nav.responseStart.toFixed(0)}-${nav.responseEnd.toFixed(0)} domInteractive ${nav.domInteractive.toFixed(0)} transfer ${nav.transferSize} encoded ${nav.encodedBodySize}`,
        ...marks,
        ...(performance.getEntriesByType("resource") as Array<PerformanceResourceTiming>).map(
          (entry) =>
            `${entry.startTime.toFixed(0)}\t${entry.responseEnd.toFixed(0)}\t${entry.transferSize}\t${new URL(entry.name).pathname}`,
        ),
      ];
    });
    NodeFS.writeFileSync(
      shot.replace(/\.png$/, "-timeline.tsv"),
      `sidebar ${sidebarMs.toFixed(0)} click ${clickAt.toFixed(0)} composer ${composerMs.toFixed(0)}\n${timeline.join("\n")}\n`,
    );
  }
  await cdp.detach().catch(() => undefined);
  await page.close();
  return {
    screen: "coding",
    mode,
    codingSidebarMs: sidebarMs,
    codingOpenMs: composerMs - clickAt,
  };
}

/**
 * `--checks`: what must still work, unthrottled, each with a screenshot. Prints one line per check
 * and fails the run when any fails. Also writes each screen's text to `content-<screen>.txt`, so
 * two checkouts' runs can be compared for the same person.
 */
async function checks(
  browser: Browser,
  origin: string,
  storage: StorageState,
  environmentId: string,
) {
  const results: Array<{ check: string; ok: boolean; note: string }> = [];
  const only = arg("only")?.split(",");
  const shotOf = (name: string) => NodePath.join(out, `check-${name}.png`);
  const run = async (
    check: string,
    path: string,
    body: (page: Page, context: BrowserContext) => Promise<string>,
    options: {
      readonly viewport?: { width: number; height: number };
      /** Runs before the page opens, as a socket route must. */
      readonly before?: (context: BrowserContext) => Promise<void>;
    } = {},
  ) => {
    if (only !== undefined && !only.includes(check)) return;
    const context = await browser.newContext({
      ...PHONE,
      ...(options.viewport === undefined
        ? {}
        : { viewport: options.viewport, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }),
      storageState: storage,
    });
    await options.before?.(context);
    const page = await context.newPage();
    try {
      await page.goto(`${origin}${path}`);
      const note = await body(page, context);
      results.push({ check, ok: true, note });
    } catch (error) {
      const buttons = await page
        .locator("button")
        .evaluateAll((all) =>
          all
            .slice(0, 40)
            .map((b) => b.textContent?.trim())
            .join("|"),
        )
        .catch(() => "");
      results.push({
        check,
        ok: false,
        note: `${String(error).slice(0, 200)} at ${page.url()} buttons ${buttons.slice(0, 400)}`,
      });
    } finally {
      await page.screenshot({ path: shotOf(check) }).catch(() => undefined);
      await context.close();
    }
    log(`check ${check}: ${results.at(-1)!.ok ? "ok" : "FAILED"} ${results.at(-1)!.note}`);
  };
  const tasksPath = `/kin/${environmentId}/${ORG}/tasks`;
  const chatOpened = (page: Page) =>
    page.waitForFunction(
      (text) =>
        /^\/kin\/[^/]+\/[^/]+\/[^/]+$/.test(location.pathname) &&
        !location.pathname.endsWith("/tasks") &&
        document.querySelector('textarea, [contenteditable="true"]') !== null &&
        document.body.innerText.includes(text),
      OPENED_TEXTS.chats![0]!,
      { timeout: 120_000 },
    );
  const settle = (page: Page) => page.waitForTimeout(4000);
  const listText = async (page: Page) =>
    (await page.locator("body").innerText()).replace(/\b\d{1,2}:\d{2}\s?(AM|PM)?\b/g, "<time>");
  await run("content-chats", "/kin", async (page) => {
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    await settle(page);
    NodeFS.writeFileSync(NodePath.join(out, "content-chats.txt"), await listText(page));
    return "chats text written";
  });
  await run("content-tasks", tasksPath, async (page) => {
    await page.getByText("Waiting on you", { exact: false }).first().waitFor({ timeout: 60_000 });
    await settle(page);
    NodeFS.writeFileSync(NodePath.join(out, "content-tasks.txt"), await listText(page));
    return "tasks text written";
  });
  await run("chats-open-chat", "/kin", async (page) => {
    await page.getByText("Studio floor", { exact: true }).first().click({ timeout: 60_000 });
    await chatOpened(page);
    return `chat opened with its last message and message box at ${new URL(page.url()).pathname}`;
  });
  // Each person's first task row: the seeded task 181 is not on every member's list.
  const firstTask = (page: Page) => page.getByText(TASK_TITLE).first();
  await run("tasks-open-task", tasksPath, async (page) => {
    const title = (await firstTask(page).innerText({ timeout: 60_000 })).trim();
    await firstTask(page).click({ timeout: 60_000 });
    await page.waitForFunction(
      (title) =>
        location.search.includes("task=") &&
        /\b(has|have) this\b/.test(document.body.innerText) &&
        document.body.innerText.includes(title),
      title,
      { timeout: 120_000 },
    );
    return `task "${title}" open at ${new URL(page.url()).search}`;
  });
  await run("chats-settings", "/kin", async (page) => {
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.getByText("Notifications", { exact: true }).first().waitFor({ timeout: 120_000 });
    return "Settings open (Notifications listed)";
  });
  const crashed = (page: Page) =>
    page
      .getByText(/Something went wrong/)
      .count()
      .then((count) => count > 0);
  // The network drops after Chats is up: Settings must not take the page down with it.
  await run("chats-settings-offline", "/kin", async (page, context) => {
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    await context.setOffline(true);
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    const shown = await Promise.race([
      page
        .getByText("Notifications", { exact: true })
        .first()
        .waitFor({ timeout: 60_000 })
        .then(() => "settings"),
      page
        .getByText(/This didn't load\./)
        .first()
        .waitFor({ timeout: 60_000 })
        .then(() => "local error"),
    ]);
    if (await crashed(page)) throw new Error("the page fell to its error screen");
    await context.setOffline(false);
    if (shown === "local error")
      await page.getByRole("button", { name: "Try again", exact: true }).first().click();
    await page.getByText("Notifications", { exact: true }).first().waitFor({ timeout: 120_000 });
    if (await crashed(page)) throw new Error("the page fell to its error screen");
    return `offline: ${shown}; back online: Settings open`;
  });
  // A deploy while the tab is open: Settings' old file is gone. One reload, then a local error.
  await run("chats-settings-after-deploy", "/kin", async (page) => {
    let loads = 0;
    page.on("load", () => {
      loads += 1;
    });
    await page.route(/\/assets\/KinSettingsView-[^/]+\.js$/, (route) =>
      route.fulfill({ status: 404, body: "gone" }),
    );
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    const before = loads;
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.waitForFunction(
      () => sessionStorage.getItem("t3code:chunk-load-reloaded") !== null,
      undefined,
      { timeout: 60_000 },
    );
    // The reload reopens Settings from the address; its file is still gone, so it says so locally.
    await page
      .getByText(/This didn't load\./)
      .first()
      .waitFor({ timeout: 120_000 });
    const reloads = loads - before;
    if (reloads !== 1) throw new Error(`${reloads} reloads, want 1`);
    await page.waitForTimeout(3_000);
    if (loads - before !== 1) throw new Error(`${loads - before} reloads after the second open`);
    if (await crashed(page)) throw new Error("the page fell to its error screen");
    return "one reload, then Settings' own local error with the page kept";
  });
  await run("tasks-team-tab", tasksPath, async (page) => {
    await firstTask(page).waitFor({ timeout: 60_000 });
    await page
      .locator("button, [role='tab'], [role='radio']", { hasText: /^\s*Team/ })
      .first()
      .click();
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("button, [role='tab'], [role='radio']")].some(
          (one) =>
            /^\s*Team/.test(one.getAttribute("aria-label") ?? one.textContent ?? "") &&
            (one.getAttribute("aria-pressed") === "true" ||
              one.getAttribute("aria-selected") === "true" ||
              one.getAttribute("data-pressed") !== null ||
              one.getAttribute("aria-checked") === "true"),
        ),
      undefined,
      { timeout: 120_000 },
    );
    return "Team tab selected";
  });
  await run("chunk-fails-once-reloads", "/kin", async (page, context) => {
    await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
    let failed = 0;
    await context.route(
      /\/assets\/_chat\.kin\._environmentId\._orgId\._chatId-[^/]+\.js$/,
      (route) => (failed++ === 0 ? route.abort() : route.continue()),
    );
    await page.getByText("Studio floor", { exact: true }).first().click();
    await chatOpened(page);
    if (failed === 0) throw new Error("the chat's chunk was never requested");
    return "the chat's chunk failed once, the reload guard reloaded, and the chat opened";
  });
  await run("offline-error-page", "/kin", async (page, context) => {
    // The chunk bootstrap imports: `app-shell` with the start-up groups, `main` on a build without them.
    let reloading = false;
    await context.route(/\/assets\/(?:app-shell|main)-[^/]+\.js$/, async (route) => {
      if (!reloading) return route.continue();
      await context.setOffline(true);
      await route.abort("internetdisconnected");
    });
    reloading = true;
    await page.reload({ waitUntil: "commit" }).catch(() => undefined);
    await page.locator("#boot-error").waitFor({ state: "visible", timeout: 120_000 });
    return `error page: ${(await page.locator("#boot-error").innerText()).split("\n").slice(0, 2).join(" / ")}`;
  });
  if (person !== "owner") {
    NodeFS.writeFileSync(NodePath.join(out, "checks.json"), JSON.stringify(results, null, 1));
    if (results.some((result) => !result.ok)) process.exitCode = 1;
    return;
  }
  const wide = { viewport: { width: 1280, height: 860 } };
  await run(
    "palette-on-chats",
    "/kin",
    async (page) => {
      await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
      await settle(page);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("dialog").first().waitFor({ timeout: 60_000 });
      const input = page.getByRole("combobox").or(page.locator('[role="dialog"] input')).first();
      await input.waitFor({ timeout: 60_000 });
      return "command palette opened over Chats";
    },
    wide,
  );
  // A person who types the moment the palette is asked for, before it has drawn.
  await run(
    "palette-typed-at-once-on-chats",
    "/kin",
    async (page) => {
      await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
      await settle(page);
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("money");
      const input = page.getByPlaceholder(PALETTE_SEARCH);
      await input.waitFor({ timeout: 60_000 });
      await page.waitForTimeout(1_000);
      const typed = await input.inputValue();
      if (typed !== "money") throw new Error(`the palette kept "${typed}" of "money"`);
      return "keys typed right after Cmd+K reached the palette";
    },
    wide,
  );
  await run(
    "theme-editor-on-chats",
    "/kin",
    async (page) => {
      await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
      await settle(page);
      // The palette offers it only on coding screens; its shortcut works everywhere.
      await page.keyboard.press("ControlOrMeta+Alt+Shift+KeyT");
      await page
        .getByRole("button", { name: "Close the theme editor" })
        .waitFor({ timeout: 60_000 });
      return "theme editor opened by its shortcut over Chats";
    },
    wide,
  );
  // T3 Connect devices need a relay to exist for real; the socket hands the page an access
  // snapshot holding them instead, as the server would, so the always-mounted prompts can show.
  const deviceSnapshot = (approval: boolean) => async (context: BrowserContext) => {
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 600_000).toISOString();
    const device = { deviceType: "mobile", os: "Android", browser: "Chrome" };
    const link = {
      id: "invented-link",
      scopes: ["orchestration:read"],
      permissions: ["orchestration:read"],
      subject: "connect-device",
      createdAt: now,
      expiresAt: later,
      connectDeviceRequest: { verificationCode: "ABCD-EFGH", client: device },
    };
    const signedIn = {
      proofKeyThumbprint: "invented-thumbprint",
      verificationCode: "ABCD-EFGH",
      client: device,
      approvedAt: now,
    };
    // A large snapshot arrives in pieces, so the edit is plain text on its opening, which the
    // first piece always holds.
    const opening = '"type":"snapshot","payload":{"pairingLinks":[';
    const added = approval
      ? (rest: string) => `${opening}${JSON.stringify(link)}${rest.startsWith("]") ? "" : ","}`
      : () =>
          `"type":"snapshot","payload":{"connectDevices":[${JSON.stringify(signedIn)}],"pairingLinks":[`;
    const edit = (text: string) => {
      const approvalSet = text.replace(
        /"requireConnectDeviceApproval":(true|false)/g,
        `"requireConnectDeviceApproval":${approval}`,
      );
      // The payload may carry its own list later on, which would win over one added at the opening.
      const withDevice = approval
        ? approvalSet
        : approvalSet.replace(
            /"connectDevices":\[(\]?)/g,
            (_, empty: string) =>
              `"connectDevices":[${JSON.stringify(signedIn)}${empty === "" ? "," : "]"}`,
          );
      const at = withDevice.indexOf(opening);
      if (at < 0) return withDevice;
      const rest = withDevice.slice(at + opening.length);
      return withDevice.slice(0, at) + added(rest) + rest;
    };
    await context.routeWebSocket(/\/ws(\?|$)/, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) =>
        socket.send(typeof message === "string" ? edit(message) : message),
      );
    });
  };
  await run(
    "device-approval-on-chats",
    "/kin",
    async (page) => {
      await page
        .getByText(/A device wants to connect to/)
        .first()
        .waitFor({ timeout: 60_000 });
      await page.getByRole("button", { name: "Approve" }).first().waitFor({ timeout: 10_000 });
      return "the device-approval prompt showed over Chats, with Approve";
    },
    { ...wide, before: deviceSnapshot(true) },
  );
  await run(
    "new-device-notice-on-chats",
    "/kin",
    async (page) => {
      await page
        .getByText(/New device signed in to/)
        .first()
        .waitFor({ timeout: 60_000 });
      return "the device-signed-in-without-approval notice showed over Chats";
    },
    { ...wide, before: deviceSnapshot(false) },
  );
  await run(
    "coding-thread",
    "/pull-requests",
    async (page) => {
      await page.getByText("New thread", { exact: true }).first().click({ timeout: 60_000 });
      await page.waitForFunction(() => !location.pathname.startsWith("/pull-requests"), undefined, {
        timeout: 60_000,
      });
      await page
        .locator('textarea, [contenteditable="true"]')
        .first()
        .waitFor({ timeout: 120_000 });
      await page.getByRole("navigation").first().waitFor({ timeout: 60_000 });
      return `coding screen with composer and thread list at ${new URL(page.url()).pathname}`;
    },
    wide,
  );
  await run(
    "threads-under-kin",
    "/pull-requests",
    async (page) => {
      await page.getByText("New thread", { exact: true }).first().waitFor({ timeout: 60_000 });
      await page
        .getByRole("link", { name: /^Chats/ })
        .first()
        .click();
      await page.getByText("Studio floor", { exact: true }).first().waitFor({ timeout: 60_000 });
      await page.goBack();
      await page.getByText("New thread", { exact: true }).first().waitFor({ timeout: 60_000 });
      return "thread list shown again after a visit to Chats";
    },
    wide,
  );
  for (const [check, path] of [
    ["pull-requests", "/pull-requests"],
    ["issues", "/issues"],
  ] as const)
    await run(
      check,
      path,
      async (page) => {
        await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => undefined);
        await settle(page);
        if ((await page.locator("#boot-error").count()) > 0) throw new Error("boot error");
        const text = await page.locator("body").innerText();
        if (/Something went wrong/.test(text)) throw new Error(text.slice(0, 200));
        return `${path} rendered: ${text.replace(/\s+/g, " ").slice(0, 80)}`;
      },
      wide,
    );
  NodeFS.writeFileSync(NodePath.join(out, "checks.json"), JSON.stringify(results, null, 1));
  if (results.some((result) => !result.ok)) process.exitCode = 1;
}

const median = (values: ReadonlyArray<number>) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/**
 * A chat settles 12 h after its last message and leaves the rows "visible" waits for, so a seed
 * older than that has the owner say the long chat's last line again, the same on base and branch.
 */
async function keepStudioFloorAwake() {
  const db = database(instance);
  const chat = db
    .prepare("select chat_id, last_message_at from kin_chats where title = ?")
    .get(BENCH.group) as { chat_id: string; last_message_at: string } | undefined;
  db.close();
  if (chat === undefined) throw new Error(`no "${BENCH.group}" chat in ${instance.name}`);
  if (Date.now() - Date.parse(chat.last_message_at) < 6 * 3_600_000) return;
  const owner = await rpcAs(instance, "owner");
  try {
    await owner.call("kin.messages.send", {
      chatId: chat.chat_id,
      clientMessageId: `kin-bench-awake-${Date.now()}`,
      body: BENCH.lastLine,
    });
    log(`"${BENCH.group}" was quiet since ${chat.last_message_at}; said its last line again`);
  } finally {
    owner.close();
  }
}

async function main() {
  const seed = readSeed(instance);
  if (seed === undefined)
    throw new Error(`instance ${instance.name} has no seed; run kin-verify up first`);
  activeReady = seed.name === "lifecycle" ? LIFECYCLE_READY : READY;
  log(`checkout ${checkout}; out ${out}`);
  const server = await startServer(instance);
  log(`server ${server.origin} pid ${server.pid}`);
  if (seed.name === "bench") await keepStudioFloorAwake();
  const browser = await chromium.launch({
    executablePath: chromePath(),
    headless: true,
    ...(process.getuid?.() === 0 ? { args: ["--no-sandbox"] } : {}),
  });
  const samples: Array<Sample> = [];
  const e2eSamples: Array<Record<string, number | string>> = [];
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
    if (flag("coding")) {
      for (let run = 0; run < runs; run++) {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 860 },
          storageState: storage,
        });
        try {
          const cold = await measureCoding(
            context,
            server.origin,
            "cold",
            run === 0 ? NodePath.join(out, "coding-cold.png") : undefined,
          );
          const warm = await measureCoding(
            context,
            server.origin,
            "warm",
            run === 0 ? NodePath.join(out, "coding-warm.png") : undefined,
          );
          e2eSamples.push(cold, warm);
          log(
            `run ${run + 1} coding: cold sidebar ${Number(cold.codingSidebarMs).toFixed(0)} open ${Number(cold.codingOpenMs).toFixed(0)} | warm sidebar ${Number(warm.codingSidebarMs).toFixed(0)} open ${Number(warm.codingOpenMs).toFixed(0)}`,
          );
        } finally {
          await context.close();
        }
      }
      const summary = Object.fromEntries(
        (["cold", "warm"] as const).map((mode) => {
          const group = e2eSamples.filter((sample) => sample.mode === mode);
          return [
            mode,
            Object.fromEntries(
              ["codingSidebarMs", "codingOpenMs"].map((key) => [
                key,
                median(group.map((sample) => Number(sample[key]))),
              ]),
            ),
          ];
        }),
      );
      NodeFS.writeFileSync(
        NodePath.join(out, "coding-samples.json"),
        JSON.stringify(e2eSamples, null, 1),
      );
      NodeFS.writeFileSync(
        NodePath.join(out, "coding-summary.json"),
        JSON.stringify(summary, null, 1),
      );
      console.table(summary);
      return;
    }
    for (let run = 0; run < runs; run++) {
      for (const screen of screens) {
        const url = `${server.origin}${activeReady[screen]!.path.replace("{env}", seed.environmentId).replace("{org}", ORG)}`;
        if (e2e) {
          const context = await browser.newContext({ ...PHONE, storageState: storage });
          try {
            const cold = await measureE2e(
              context,
              url,
              screen,
              "cold",
              run === 0 ? NodePath.join(out, `${screen}-e2e-cold.png`) : undefined,
            );
            const warm = await measureE2e(
              context,
              url,
              screen,
              "warm",
              run === 0 ? NodePath.join(out, `${screen}-e2e-warm.png`) : undefined,
            );
            e2eSamples.push(cold, warm);
            log(
              `run ${run + 1} ${screen} e2e: cold visible ${Number(cold.e2eVisibleMs).toFixed(0)} opened ${Number(cold.e2eOpenedMs).toFixed(0)} script ${cold.e2eScriptEncodedB} | warm visible ${Number(warm.e2eVisibleMs).toFixed(0)} opened ${Number(warm.e2eOpenedMs).toFixed(0)} | title shift cold ${cold.e2eTitleShiftPx}px warm ${warm.e2eTitleShiftPx}px`,
            );
          } finally {
            await context.close();
          }
          continue;
        }
        const context = await browser.newContext({ ...PHONE, storageState: storage });
        try {
          const cold = await measure(
            context,
            url,
            screen,
            "cold",
            run === 0 ? NodePath.join(out, `${screen}-cold.png`) : undefined,
          );
          if (coldOnly) {
            samples.push(cold);
            log(
              `run ${run + 1} ${screen}: cold fcp ${cold.fcpMs?.toFixed(0) ?? "missing"} visible ${cold.visibleMs.toFixed(0)} responsive ${cold.responsiveMs.toFixed(0)} script ${cold.scriptEncodedB} (${cold.scriptRequests}) ws ${cold.wsPayloadB} heap ${cold.heapMB.toFixed(1)}MB`,
            );
          } else {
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
          }
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close().catch(() => undefined);
    await stopTree(server.pid);
  }
  if (e2e) {
    NodeFS.writeFileSync(
      NodePath.join(out, "e2e-samples.json"),
      JSON.stringify(e2eSamples, null, 1),
    );
    const e2eKeys = [
      "e2eVisibleMs",
      "e2eTappedMs",
      "e2eFrameMs",
      "e2eOpenedMs",
      "e2eTitleShiftPx",
      "e2eScriptEncodedB",
      "e2eScriptTransferB",
    ];
    const e2eSummary: Record<string, Record<string, number>> = {};
    for (const screen of screens)
      for (const mode of ["cold", "warm"] as const) {
        const group = e2eSamples.filter(
          (sample) => sample.screen === screen && sample.mode === mode,
        );
        e2eSummary[`${screen}-${mode}`] = Object.fromEntries(
          e2eKeys.map((key) => [key, median(group.map((sample) => Number(sample[key] ?? 0)))]),
        );
      }
    NodeFS.writeFileSync(
      NodePath.join(out, "e2e-summary.json"),
      JSON.stringify(e2eSummary, null, 1),
    );
    console.table(e2eSummary);
    return;
  }
  NodeFS.writeFileSync(NodePath.join(out, "samples.json"), JSON.stringify(samples, null, 1));
  const keys = [
    "visibleMs",
    "responsiveMs",
    "scriptEncodedB",
    "scriptTransferB",
    "afterVisibleScriptEncodedB",
    "afterVisibleScriptTransferB",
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
  const modes = coldOnly ? (["cold"] as const) : (["cold", "warm"] as const);
  for (const screen of screens)
    for (const mode of modes) {
      const group = samples.filter((sample) => sample.screen === screen && sample.mode === mode);
      const name = `${screen}-${mode}`;
      summary[name] = {
        fcpMs: firstPaintMedian(
          name,
          group.map((sample) => sample.fcpMs),
          runs,
        ),
        ...Object.fromEntries(
          keys.map((key) => [key, median(group.map((sample) => Number(sample[key] ?? 0)))]),
        ),
      };
    }
  NodeFS.writeFileSync(NodePath.join(out, "summary.json"), JSON.stringify(summary, null, 1));
  console.table(summary);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
