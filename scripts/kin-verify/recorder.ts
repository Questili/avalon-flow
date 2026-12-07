#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off globalTimers:off - a dev recorder process.
/**
 * `verify` starts this beside a run: it attaches to every seeded person's headless Chrome as it
 * appears and logs each WebSocket frame and HTTP response to `$KV_EVIDENCE/wire.jsonl`, until
 * `verify` stops it by the PID it captured. Run as `node recorder.ts <instance>`.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { chromium, type Browser, type Page } from "playwright-core";

import { attachedMarker, evidenceDir, logHttp, wireLogger } from "./evidence.ts";
import { instanceOf, isAlive, readState, sleep } from "./instance.ts";
import { profileOf } from "./web.ts";

const instance = instanceOf(process.argv[2] ?? "default");
if (evidenceDir() === undefined) throw new Error("recorder needs KV_EVIDENCE");

const attached = new Map<string, { pid: number; browser: Browser }>();
const pages = new WeakSet<Page>();

async function watch(person: string, page: Page) {
  if (pages.has(page)) return;
  pages.add(page);
  const cdp = await page.context().newCDPSession(page);
  // One namer per socket, so an answer is matched to the request on its own socket.
  const sockets = new Map<string, ReturnType<typeof wireLogger>>();
  const paths = new Map<string, string>();
  const socketLog = (id: string) => {
    const log = sockets.get(id) ?? wireLogger(person, paths.get(id));
    sockets.set(id, log);
    return log;
  };
  cdp.on("Network.webSocketCreated", (event) =>
    paths.set(event.requestId, new URL(event.url).pathname),
  );
  const responses = new Map<string, { url: string; status: number }>();
  cdp.on("Network.webSocketFrameReceived", (event) =>
    socketLog(event.requestId)("in", event.response.payloadData, event.response.opcode === 2),
  );
  cdp.on("Network.webSocketFrameSent", (event) =>
    socketLog(event.requestId)("out", event.response.payloadData, event.response.opcode === 2),
  );
  cdp.on("Network.responseReceived", (event) => {
    if (event.type === "Fetch" || event.type === "XHR" || event.type === "Document")
      responses.set(event.requestId, { url: event.response.url, status: event.response.status });
  });
  cdp.on("Network.loadingFinished", (event) => {
    const seen = responses.get(event.requestId);
    if (seen === undefined) return;
    responses.delete(event.requestId);
    logHttp(person, seen.url, seen.status, event.encodedDataLength);
  });
  await cdp.send("Network.enable");
}

async function scan() {
  const chrome = readState(instance)?.chrome ?? {};
  for (const [person, pid] of Object.entries(chrome)) {
    if (!isAlive(pid)) continue;
    const known = attached.get(person);
    if (known?.pid === pid && known.browser.isConnected()) continue;
    const portFile = NodePath.join(profileOf(instance, person), "DevToolsActivePort");
    if (!NodeFS.existsSync(portFile)) continue;
    const port = Number(NodeFS.readFileSync(portFile, "utf8").split("\n")[0]);
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5000 });
    attached.set(person, { pid, browser });
    const context = browser.contexts()[0];
    if (context === undefined) continue;
    context.on("page", (page) => void watch(person, page).catch(() => undefined));
    for (const page of context.pages()) await watch(person, page).catch(() => undefined);
    NodeFS.writeFileSync(attachedMarker(person, pid), "");
  }
}

let running = true;
const isRunning = () => running;
process.on("SIGTERM", () => {
  running = false;
  process.exit(0);
});
while (isRunning()) {
  await scan().catch(() => undefined);
  await sleep(250);
}
