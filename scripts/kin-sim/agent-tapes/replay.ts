// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - headless real-client replay check.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import { type Instance } from "../../kin-verify/instance.ts";
import { rpcAs } from "../../kin-verify/actors.ts";
import { checkAnchor } from "../capture/web-actions.ts";
import { rejectBaseWitness } from "../capture/web.ts";
import { startAgentArrival } from "../review/agent-arrival.ts";
import type { WebAnchor } from "../types.ts";
import { routeUrl, snapshot } from "../../kin-verify/web.ts";
import { afterBounded } from "../core/delay.ts";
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
  let firstReplyAt: number | undefined;
  let sentPrompt = false;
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
          for (const value of item.values as ReadonlyArray<{
            _tag?: string;
            message?: { body?: string; author?: { _tag?: string } };
          }>) {
            const message = value.message;
            if (value._tag === "message" && message?.body?.includes("[kv:tape-")) sentPrompt = true;
            if (sentPrompt && value._tag === "message" && message?.author?._tag === "agent")
              firstReplyAt ??= performance.timeOrigin + performance.now();
            items.push(value);
          }
        onItems();
      }
    });
  };
  page.on("websocket", onSocket);
  return {
    items,
    arrivedAt: () => firstReplyAt,
    async waitFor(length: number, wait: number) {
      if (items.length >= length) return;
      await new Promise<void>((resolve, reject) => {
        const cancelTimeout = afterBounded(wait, () =>
          reject(new Error(`Browser received ${items.length}/${length} taped chat items`)),
        );
        onItems = () => {
          if (items.length < length) return;
          cancelTimeout();
          resolve();
        };
      });
    },
  };
}

export async function verifyReplay(
  instance: Instance,
  path: string,
  options: {
    readonly out?: string;
    readonly width?: number;
    readonly anchor?: string;
    readonly motion?: string;
    readonly audit?: (shot: Buffer) => Promise<void>;
    readonly scales?: ReadonlyArray<1 | 0.1>;
  } = {},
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
  const presenceState = (item: unknown) =>
    (item as { presence?: { state?: string } })?.presence?.state;
  const hasActivity = expected.some((item) => Boolean(presenceState(item)));
  const interrupted = header.agentTape.terminal === "interrupted";
  const middle = expected.findIndex((item) =>
    hasDraft
      ? draft(item)
      : presenceState(item) === (hasWriting && !interrupted ? "writing" : "thinking"),
  );
  const pending = middle >= 0 ? middle : expected.findIndex((item) => Boolean(presenceState(item)));
  const session = await proofSession(instance);
  const browser = session.page.context().browser();
  NodeAssert.ok(browser, "No isolated headless browser");
  const storageState = await session.page.context().storageState();
  await session.page.goto("about:blank");
  const sim = simHandle(instance);
  const snapshots: Array<string> = [];
  const failures: Array<string> = [];
  const anchor: WebAnchor | undefined =
    options.anchor === undefined
      ? undefined
      : {
          target: options.anchor,
          scroll: true,
        };
  if (options.out !== undefined) NodeFS.mkdirSync(options.out, { recursive: true });
  try {
    if (anchor !== undefined) {
      const base = await browser.newContext({
        storageState,
        viewport: { width: options.width ?? 1280, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await base.newPage();
        await page.goto(routeUrl(session, chatId), { waitUntil: "domcontentloaded" });
        await page.locator("main").waitFor();
        await rejectBaseWitness(page, [anchor]);
      } finally {
        await base.close();
      }
    }
    // Both runs begin from the same browser storage; the first cannot advance the second's read state.
    for (const scale of options.scales ?? [1, 0.1]) {
      await sim.loadTape(path);
      await sim.setRules(playbackRules(chatId));
      await sim.clock(scale);
      const duration = entries.at(-1)?.t ?? 0;
      const timeout = Math.max(20_000, Math.ceil(duration / scale) + 10_000);
      const context = await browser.newContext({
        storageState,
        viewport: { width: options.width ?? 1280, height: 900 },
        reducedMotion: scale === 1 && options.motion !== undefined ? "no-preference" : "reduce",
      });
      try {
        const page = await context.newPage();
        const motion =
          scale === 1 && options.motion !== undefined ? await startAgentArrival(page) : undefined;
        const shot = async (filename: string) => {
          const pixels = await page.screenshot({ timeout: 8_000 });
          await options.audit?.(pixels);
          NodeFS.writeFileSync(filename, pixels);
        };
        await page.clock.setFixedTime(new Date(header.recordedAt));
        const draftRow = page.getByRole("article", { name: /Still writing/i }).last();
        const streaming = hasDraft
          ? draftRow
          : page
              .getByRole("status")
              .filter({
                hasText: interrupted || !hasWriting ? /Thinking|Catching up/i : /Writing a reply/i,
              })
              .last();
        const latest = page
          .getByRole("button", { name: /Scroll to the latest|Scroll to end/i })
          .last();
        const observed = chatItems(page, chatId);
        const prefix =
          options.out === undefined
            ? undefined
            : NodePath.join(options.out, `${header.agentTape.prompt.id}-${scale}x`);
        await page.goto(routeUrl(session, chatId), { waitUntil: "domcontentloaded" });
        if (pending >= 0 && prefix !== undefined) {
          await observed.waitFor(pending + 1, timeout);
          await sim.clock(0);
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
          );
          const pixels = await page.screenshot({ timeout: 8_000 });
          await sim.clock(scale);
          await options.audit?.(pixels);
          NodeFS.writeFileSync(`${prefix}-mid.png`, pixels);
        }
        // Wait for the terminal replay item before comparing the rendered outcome.
        try {
          await observed.waitFor(expected.length, timeout);
          NodeAssert.deepEqual(observed.items.slice(0, expected.length), expected);
        } catch (error) {
          failures.push(
            `${scale}×: ${error instanceof Error ? error.message.split("\n")[0] : "wire mismatch"}`,
          );
        }
        await motion?.(
          options.motion,
          header.agentTape.prompt.id,
          observed.arrivedAt(),
          options.audit,
        );
        if (hasDraft || hasActivity || interrupted) {
          await streaming.waitFor({ state: "hidden", timeout: 6_000 }).catch(() => {
            failures.push(`${scale}×: activity remained visible after playback`);
          });
        }
        await page.locator("main").waitFor({ timeout: 10_000 });
        // Read the end the way a person would; keep New-message/autoscroll divergence visible in the mid capture.
        if (await latest.isVisible()) await latest.click();
        await page.evaluate(() => {
          const main = document.querySelector("main");
          if (main === null) return;
          const scrollable = [...main.querySelectorAll("div")].filter((element) => {
            const style = getComputedStyle(element);
            return (
              element.clientHeight > 120 &&
              element.scrollHeight > element.clientHeight &&
              (style.overflowY === "auto" || style.overflowY === "scroll")
            );
          });
          scrollable.sort((a, b) => b.scrollHeight - a.scrollHeight);
          const feed = scrollable[0];
          if (feed !== undefined) feed.scrollTop = feed.scrollHeight;
        });
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        await page
          .locator("pre.invisible")
          .first()
          .waitFor({ state: "detached", timeout: 8000 })
          .catch(() => undefined);
        const screen = await snapshot({ ...session, page }, false);
        if (screen.includes("Still writing"))
          failures.push(`${scale}×: final screen still has a draft`);
        snapshots.push(screen);
        if (prefix !== undefined) await shot(`${prefix}-end.png`);
        if (anchor !== undefined) {
          await checkAnchor(page, anchor).catch((error: unknown) => {
            failures.push(
              `${scale}×: ${error instanceof Error ? error.message.split("\n")[0] : "witness mismatch"}`,
            );
          });
        }
      } finally {
        await context.close();
      }
    }
    if (snapshots.length === 2 && snapshots[0] !== snapshots[1])
      failures.push("Final rendered accessibility trees differ");
    if (failures.length) throw new Error(failures.join("; "));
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

/** Both passes use the real interposer and owner WebSocket, not just the tape reader. */
export async function verifyWireTwice(instance: Instance, path: string) {
  const { header, entries } = readTape(path);
  const sim = simHandle(instance);
  const chatId = header.agentTape.chatId;
  const key = entries.find((entry) => entry.method === methods.chat);
  NodeAssert.ok(key, "Recorded chat request not found");
  const expected = entries
    .filter((entry) => entry.kind === "item" && entry.conn === key.conn && entry.id === key.id)
    .map((entry) => entry.payload);
  NodeAssert.ok(expected.length > 1, "Tape contains no chat transition");
  try {
    await sim.clock(100);
    for (const pass of [1, 2]) {
      await sim.loadTape(path);
      await sim.setRules(playbackRules(chatId));
      const rpc = await rpcAs(instance, "owner");
      try {
        let count = 0;
        const actual = await rpc.call(methods.chat, key.payload, {
          until: (items) => {
            count += items.length;
            return count >= expected.length;
          },
          timeoutMs: 15_000,
        });
        NodeAssert.deepEqual(actual, expected, `Wire replay ${pass} differed`);
      } finally {
        rpc.close();
      }
    }
  } finally {
    await sim.setRules([]);
    await sim.clock(1);
    await sim.unloadTape();
  }
}
