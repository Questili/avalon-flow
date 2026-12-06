// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - headless real-client replay check.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import type { Instance } from "../../kin-verify/instance.ts";
import { routeUrl, snapshot } from "../../kin-verify/web.ts";
import { DEFAULT_SIM_HOST_LABEL } from "../core/host-label.ts";
import { simHandle } from "../core/handle.ts";
import { captureHostLabel } from "../core/instance.ts";
import { proofSession } from "../core/prove-web.ts";
import { methods, playbackRules, readTape } from "./record.ts";

function frames(payload: string | Buffer): ReadonlyArray<Record<string, unknown>> {
  if (typeof payload !== "string") return [];
  return payload.split("\u001e").flatMap((frame) => {
    if (!frame.trim()) return [];
    try {
      const decoded: unknown = JSON.parse(frame);
      return (Array.isArray(decoded) ? decoded : [decoded]).filter(
        (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
      );
    } catch {
      return [];
    }
  });
}

function chatItems(page: Page, chatId: string) {
  const items: Array<unknown> = [];
  let onItems = () => {};
  const onSocket = (socket: import("playwright-core").WebSocket) => {
    const requests = new Set<string>();
    socket.on("framesent", ({ payload }) => {
      for (const sent of frames(payload)) {
        if (
          sent._tag === "Request" &&
          sent.tag === methods.chat &&
          (sent.payload as { chatId?: string } | undefined)?.chatId === chatId
        )
          requests.add(String(sent.id));
      }
    });
    socket.on("framereceived", ({ payload }) => {
      for (const item of frames(payload)) {
        if (
          item?._tag === "Chunk" &&
          requests.has(String(item.requestId)) &&
          Array.isArray(item.values)
        )
          items.push(...item.values);
        onItems();
      }
    });
  };
  page.on("websocket", onSocket);
  return {
    items,
    async waitFor(length: number, wait: number) {
      if (items.length >= length) return;
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error(`Browser received ${items.length}/${length} taped chat items`)),
          wait,
        );
        onItems = () => {
          if (items.length < length) return;
          clearTimeout(timeout);
          resolve();
        };
      });
    },
  };
}

export async function verifyReplay(
  instance: Instance,
  path: string,
  options: { readonly out?: string; readonly width?: number } = {},
) {
  const { header, entries } = readTape(path);
  const { chatId, host } = header.agentTape;
  NodeAssert.ok(
    process.env.KIN_VERIFY_HEADLESS === "1",
    "Set KIN_VERIFY_HEADLESS=1 for the isolated browser",
  );
  NodeAssert.ok(
    host === DEFAULT_SIM_HOST_LABEL && captureHostLabel(instance) === host,
    "Only the invented host may appear",
  );
  const request = entries.find(
    (entry) => entry.kind === "request" && entry.method === methods.chat,
  );
  NodeAssert.ok(request, "Tape has no chat subscription");
  const expected = entries
    .filter(
      (entry) => entry.kind === "item" && entry.conn === request.conn && entry.id === request.id,
    )
    .map((entry) => entry.payload);
  NodeAssert.ok(expected.length > 1, "Tape does not contain a chat transition");
  const draft = (value: unknown) =>
    (value as { _tag?: string; end?: unknown })?._tag === "draft" &&
    (value as { end?: unknown }).end === undefined;
  const hasDraft = expected.some(draft);
  const hasWriting = expected.some(
    (item) => (item as { presence?: { state?: string } })?.presence?.state === "writing",
  );
  const interrupted = header.agentTape.terminal === "interrupted";
  const session = await proofSession(instance);
  const browser = session.page.context().browser();
  NodeAssert.ok(browser, "No isolated headless browser");
  const storageState = await session.page.context().storageState();
  await session.page.goto("about:blank");
  const sim = simHandle(instance);
  const snapshots: Array<string> = [];
  if (options.out !== undefined) NodeFS.mkdirSync(options.out, { recursive: true });
  try {
    // Both runs begin from the same browser storage; the first cannot advance the second's read state.
    for (const scale of [1, 0.1]) {
      await sim.loadTape(path);
      await sim.setRules(playbackRules(chatId));
      await sim.clock(scale);
      const duration = entries.at(-1)?.t ?? 0;
      const timeout = Math.max(30_000, Math.ceil(duration / scale) + 25_000);
      const context = await browser.newContext({
        storageState,
        viewport: { width: options.width ?? 1280, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date(header.recordedAt));
        const draftRow = page.getByRole("article", { name: /Still writing/i }).last();
        const streaming = hasDraft
          ? draftRow
          : page.getByText(interrupted ? /Thinking|Catching up/i : /Writing a reply/i).last();
        const latest = page
          .getByRole("button", { name: /Scroll to the latest|Scroll to end/i })
          .last();
        const observed = chatItems(page, chatId);
        const prefix =
          options.out === undefined
            ? undefined
            : NodePath.join(options.out, `${header.agentTape.prompt.id}-${scale}x`);
        await page.goto(routeUrl(session, chatId), { waitUntil: "domcontentloaded" });
        if ((hasDraft || hasWriting || interrupted) && prefix !== undefined) {
          if (await latest.isVisible()) await latest.click();
          await streaming.waitFor({ timeout });
          await sim.clock(0);
          await page.screenshot({ path: `${prefix}-mid.png`, timeout: 8_000 });
          await sim.clock(scale);
        }
        // Wait for the terminal replay item before comparing the rendered outcome.
        await observed.waitFor(expected.length, timeout);
        NodeAssert.deepEqual(observed.items.slice(0, expected.length), expected);
        if (hasDraft || hasWriting || interrupted)
          await streaming.waitFor({ state: "hidden", timeout: 15_000 });
        await page.locator("main").waitFor({ timeout: 10_000 });
        // Read the end the way a person would; keep New-message/autoscroll divergence visible in the mid capture.
        if (await latest.isVisible()) await latest.click();
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        const screen = await snapshot({ ...session, page }, false);
        const userMessage = expected.find((item) =>
          (item as { message?: { body?: string } })?.message?.body?.includes("[kv:tape-"),
        ) as { message?: { body?: string } } | undefined;
        if (userMessage?.message?.body !== undefined)
          NodeAssert.ok(
            screen.includes(userMessage.message.body),
            "Final screen did not render the recorded prompt",
          );
        NodeAssert.ok(!screen.includes("Still writing"), "Final screen still has a draft");
        snapshots.push(screen);
        if (prefix !== undefined)
          await page.screenshot({ path: `${prefix}-end.png`, timeout: 8_000 });
      } finally {
        await context.close();
      }
    }
    NodeAssert.deepEqual(
      snapshots[0],
      snapshots[1],
      "Final rendered accessibility tree differs at the two replay speeds",
    );
  } finally {
    try {
      await sim.setRules([]);
      await sim.clock(1);
      await sim.unloadTape();
    } finally {
      await browser.close();
    }
  }
}
