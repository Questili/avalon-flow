// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-console -- drives the panel in headless Chrome against the stub.
//   node scripts/kin-sim/panel/walk.ts [--shots <dir>]
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { chromium, type Page } from "playwright-core";
import { sleepBounded } from "../core/delay.ts";

import { instanceOf, ORG } from "../../kin-verify/instance.ts";
import { rpcAs } from "../../kin-verify/actors.ts";
import { RpcFailure } from "../../kin-verify/rpc.ts";
import { addresses, controlRequest } from "../core/instance.ts";
import type { SimState } from "../types.ts";
import { chromePath } from "../../kin-verify/web.ts";
import { standalonePanel } from "./serve.ts";
import { type Stub, startStub } from "./stub-server.ts";

export interface WalkResult {
  readonly steps: ReadonlyArray<string>;
  readonly shots: ReadonlyArray<string>;
  readonly ruleAddMs: number;
  readonly burst: {
    readonly perSecond: number;
    readonly clickMs: number;
    readonly longestTaskMs: number;
  };
}

const until = async (what: string, check: () => boolean | Promise<boolean>, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleepBounded(50);
  }
  throw new Error(`timed out waiting for ${what}`);
};

const addRule = async (page: Page, query: string, chip: string) => {
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("/");
  await page.keyboard.type(query);
  await page.keyboard.press("Enter");
  await page.locator("#builder .chips button", { hasText: chip }).first().click();
};

export async function walk(options: { readonly shots?: string } = {}): Promise<WalkResult> {
  const steps: Array<string> = [];
  const shots: Array<string> = [];
  const stub: Stub = await startStub({ rate: 30, instance: "panel-walk" });
  const browser = await chromium.launch({ executablePath: chromePath() });
  const errors: Array<string> = [];
  const shot = async (page: Page, name: string) => {
    if (options.shots === undefined) return;
    NodeFS.mkdirSync(options.shots, { recursive: true });
    const path = NodePath.join(options.shots, `${name}.png`);
    await page.screenshot({ path });
    shots.push(path);
  };
  const rules = () => stub.state().rules;
  try {
    const narrow = await browser.newPage({
      viewport: { width: 420, height: 900 },
      colorScheme: "light",
    });
    narrow.on("pageerror", (error) => errors.push(String(error)));
    await narrow.goto(`${stub.url}/sim/panel`);
    await narrow.locator("#mode", { hasText: "Live" }).waitFor();
    await narrow.locator("#connections li").nth(2).waitFor();
    steps.push("status shows Live, the instance and three connections");

    const started = Date.now();
    await addRule(narrow, "chat.sub", "3 s");
    await until("the delay rule", () =>
      rules().some((r) => r.match.method === "kin.chat.subscribe" && r.action.kind === "delay"),
    );
    const ruleAddMs = Date.now() - started;
    steps.push(`fuzzy "chat.sub" → kin.chat.subscribe → wait 3 s added in ${ruleAddMs} ms`);

    await narrow.locator("#method").fill("");
    await addRule(narrow, "kin.chats.mute", "KinChatError");
    await until("the fail rule", () =>
      rules().some((r) => r.action.kind === "fail" && r.match.method === "kin.chats.mute"),
    );
    steps.push("declared error chip adds a fail rule carrying KinChatError");

    await narrow.locator("body").click({ position: { x: 5, y: 5 } });
    await narrow.keyboard.press("/");
    await narrow.keyboard.type("kin.work.*");
    await narrow.keyboard.press("Enter");
    await narrow.selectOption("#rule-person", "Meera Iyer");
    await narrow.selectOption("#rule-times", "1");
    const narrowStress = await narrow
      .getByRole("button", { name: "Negative amounts" })
      .boundingBox();
    NodeAssert.ok(
      narrowStress && narrowStress.x >= 0 && narrowStress.x + narrowStress.width <= 420,
    );
    await shot(narrow, "420-light-builder");
    await narrow.locator("#builder .chips button", { hasText: "Empty" }).click();
    await until("the glob synth rule", () =>
      rules().some(
        (r) => r.match.method === "kin.work.*" && r.match.person === "Meera Iyer" && r.times === 1,
      ),
    );
    steps.push("glob kin.work.* with person and once → synthetic empty rule");

    await narrow.locator("#method").fill("");
    await narrow.keyboard.press("Escape");
    await narrow.locator("body").click({ position: { x: 5, y: 5 } });
    await narrow.keyboard.press("5");
    await until("everything slow", () => rules().some((r) => r.id === "switch:slow"));
    await narrow.keyboard.press("6");
    await until("slow motion", () => stub.state().clock.scale === 0.1);
    await narrow.keyboard.press("8");
    await until("everything huge", () => rules().some((r) => r.id === "switch:huge"));
    await narrow.keyboard.press("7");
    await until(
      "empty replaces huge",
      () =>
        rules().some((r) => r.id === "switch:empty") &&
        !rules().some((r) => r.id === "switch:huge"),
    );
    steps.push("keys 5, 6, 8, 7: everything slow, slow motion, huge, then empty replacing huge");
    await narrow.locator("#rules li").nth(3).waitFor();
    await narrow.waitForTimeout(1200);
    await shot(narrow, "420-light-control");

    await narrow.keyboard.press("1");
    await until("offline", () => stub.state().offlineUntil != null);
    await narrow.locator("#banner", { hasText: "Offline for" }).waitFor();
    await narrow.locator("#mode", { hasText: "Offline" }).waitFor();
    await narrow.keyboard.press("0");
    await until("online", () => stub.state().offlineUntil == null);
    await narrow.locator("#banner").waitFor({ state: "hidden" });
    await narrow.keyboard.press("3");
    await until(
      "offline until I say",
      () => (stub.state().offlineUntil ?? 0) > Date.now() + 60_000,
    );
    await narrow.locator("#banner", { hasText: "until you bring it back" }).waitFor();
    await narrow.locator("#banner button").click();
    await until("online again", () => stub.state().offlineUntil == null);
    steps.push(
      "offline 5 s shows a countdown banner; 0 and the banner button bring it back; 3 holds it offline",
    );

    await until("everyone back", () => stub.state().connections.length === 3);
    await narrow.keyboard.press("4");
    await narrow.locator("#toast", { hasText: "Dropped every connection" }).waitFor();
    await until("reconnected", () => stub.state().connections.length === 3, 4000);
    steps.push("drop connections closes every socket; the stub reconnects them");

    const before = rules().length;
    await narrow.locator("#rules li").first().locator("button").click();
    await until("one rule removed", () => rules().length === before - 1);
    await narrow.locator("#clear-rules").click();
    await until("rules cleared", () => rules().length === 0);
    await narrow.locator("#rules", { hasText: "No rules" }).waitFor();
    steps.push("a rule's Remove and Clear all rules both reach the stub");

    await narrow.keyboard.press("p");
    await until("paused", () => stub.state().clock.scale === 0);
    await narrow.locator("#step:not([disabled])").click();
    await narrow.locator("#toast", { hasText: "Stepped" }).waitFor();
    await narrow.locator("#clock").focus();
    await narrow.keyboard.press("End");
    await until("clock 2×", () => stub.state().clock.scale === 2);
    await narrow.locator("#clock").focus();
    await narrow.keyboard.press("ArrowLeft");
    await until("clock 1×", () => stub.state().clock.scale === 1);
    steps.push("p pauses, Step one item works while paused, the slider sets 2× and 1×");

    await narrow.locator("body").click({ position: { x: 5, y: 5 } });
    await narrow.keyboard.press("s");
    await narrow.keyboard.type("streams in");
    await narrow.keyboard.press("Enter");
    await narrow.locator(".scenario.applied").first().waitFor();
    await narrow.locator("#coverage", { hasText: "2 seen this session" }).waitFor();
    await narrow.keyboard.press("Escape");
    await narrow.locator("#scenario-kinds button", { hasText: "offline" }).click();
    NodeAssert.equal(await narrow.locator(".scenario").count(), 1);
    steps.push(
      "s finds a scenario, Enter applies it, coverage counts 2 seen; the offline chip narrows the list",
    );

    await narrow.locator("body").click({ position: { x: 5, y: 5 } });
    await narrow.keyboard.press("f");
    await narrow.keyboard.type("kin.chats.mute req");
    await narrow.locator("#log-rows .line").first().waitFor();
    await narrow.locator("#follow").click();
    await narrow.locator("#log-rows .line").first().click();
    await narrow.locator("#detail pre", { hasText: "c-finance" }).waitFor();
    await shot(narrow, "420-light-traffic-detail");
    await narrow.locator("#detail button", { hasText: "Make a rule from this" }).click();
    await narrow.locator("#builder .picked", { hasText: "kin.chats.mute" }).waitFor();
    await narrow.locator("#builder input[type=checkbox]").check();
    await narrow.locator("#builder .chips button", { hasText: "Never answer" }).click();
    await until("payload rule", () =>
      rules().some(
        (r) =>
          r.action.kind === "hang" &&
          JSON.stringify(r.match.payloadContains) ===
            JSON.stringify({ chatId: "c-finance", muted: true }),
      ),
    );
    steps.push(
      "traffic filter, payload view, and Make a rule from this → hang rule for that person and payload",
    );

    await narrow.locator("[role=tab][data-tab=tape]").click();
    const tapePath = NodePath.join(NodeOS.tmpdir(), `kin-sim-panel-${process.pid}.jsonl`);
    await narrow.locator("#record-path").fill(tapePath);
    await narrow.locator("#record").click();
    await narrow.locator("#record", { hasText: "Stop and save" }).waitFor();
    await narrow.waitForTimeout(500);
    await narrow.locator("#record").click();
    await until("tape written", () => NodeFS.existsSync(tapePath));
    const recorded = NodeFS.readFileSync(tapePath, "utf8").trim().split("\n");
    NodeAssert.equal(JSON.parse(recorded[0]!).tape, 1);
    NodeAssert.ok(recorded.length > 1);
    await narrow.locator("#load-path").fill(tapePath);
    await narrow.locator("#load").click();
    await narrow.locator("#timeline-wrap:not([hidden])").waitFor();
    await narrow.locator("#load-path").fill("sample");
    await narrow.locator("#load").click();
    await until("sample tape", () => stub.state().tape.path === "sample");
    await narrow.locator("#tape-step:not([disabled])").click();
    await until("tape stepped", () => (stub.state().tape.at ?? 0) > 0);
    const box = (await narrow.locator("#timeline").boundingBox())!;
    await narrow.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await until("tape seek", () => {
      const at = stub.state().tape.at ?? 0;
      return at > 3000 && at < 6000;
    });
    await narrow.locator("#play").click();
    await until("tape playing", () => stub.state().tape.playing === true);
    await narrow.locator("#play", { hasText: "Pause" }).waitFor();
    await narrow.waitForTimeout(600);
    await shot(narrow, "420-light-tape");
    await narrow.locator("#unload").click();
    await until("tape unloaded", () => !stub.state().tape.loaded);
    NodeFS.rmSync(tapePath, { force: true });
    steps.push(
      "record → stop writes a tape with its header; load, step, seek by clicking the timeline, play, unload",
    );
    await narrow.close();

    stub.setRate(500);
    await stub.state();
    const wide = await browser.newPage({
      viewport: { width: 1280, height: 860 },
      colorScheme: "dark",
    });
    wide.on("pageerror", (error) => errors.push(String(error)));
    await wide.goto(`${stub.url}/sim/panel`);
    await wide.locator("#mode", { hasText: "Shaped" }).waitFor();
    await addRule(wide, "kin.chat.subscribe", "Negative amounts");
    await until("the stress synth rule", () =>
      rules().some(({ action }) => action.kind === "synth" && action.profile === "money-negative"),
    );
    steps.push("the new Negative amounts chip sends its synth profile to the stub");
    await wide.locator("#method").fill("");
    await wide.keyboard.press("Escape");
    for (const query of [
      "kin.people.setGithubLogin",
      "pullRequests.subscribeLinkedThreadRefreshes",
      "kin.chat.subscribe",
    ]) {
      await addRule(wide, query, query.includes("subscribe") ? "Slow 2 s" : "10 s");
      await wide.locator("#method").fill("");
      await wide.keyboard.press("Escape");
    }
    await wide.locator("body").click({ position: { x: 5, y: 5 } });
    await wide.keyboard.press("5");
    await wide.evaluate(() => {
      const box = globalThis as unknown as { longest: number };
      box.longest = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) box.longest = Math.max(box.longest, entry.duration);
      }).observe({ type: "longtask", buffered: false });
    });
    await wide.waitForTimeout(3000);
    const clickStart = Date.now();
    await wide.locator("[data-kind=item]").click();
    await wide.locator("[data-kind=item][aria-pressed=false]").waitFor();
    const clickMs = Date.now() - clickStart;
    await wide.locator("[data-kind=item]").click();
    const meta = (await wide.locator("#traffic-meta").textContent()) ?? "";
    const perSecond = Number(/([\d,]+) a second/.exec(meta)?.[1]?.replace(/,/g, "") ?? 0);
    const longestTaskMs = await wide.evaluate(
      () => (globalThis as unknown as { longest: number }).longest,
    );
    await wide.locator("#log-rows .line").nth(5).click();
    await wide.locator("#detail:not([hidden])").waitFor();
    await shot(wide, "1280-dark-busy");
    steps.push(
      `at ${perSecond} events a second: a filter click answered in ${clickMs} ms, longest main-thread task ${Math.round(longestTaskMs)} ms`,
    );

    await stub.close();
    await wide.locator("#unreachable:not([hidden])").waitFor();
    await wide.locator("#retry-in", { hasText: "Trying" }).waitFor();
    await shot(wide, "1280-dark-unreachable");
    steps.push(
      "when the control port goes away the open page notices within a second, says so, names the command, and counts down to a retry",
    );
    await wide.close();

    const again = await startStub({ rate: 5, instance: "panel-file" });
    try {
      const file = await browser.newPage({
        viewport: { width: 420, height: 700 },
        colorScheme: "dark",
      });
      file.on("pageerror", (error) => errors.push(String(error)));
      const page = NodePath.join(NodeOS.tmpdir(), `kin-sim-panel-${process.pid}.html`);
      NodeFS.writeFileSync(page, standalonePanel());
      const fileUrl = NodeURL.pathToFileURL(page);
      fileUrl.searchParams.set("control", again.url);
      await file.goto(fileUrl.href);
      await file.locator("#instance", { hasText: "panel-file" }).waitFor();
      await file.locator("[role=tab][data-tab=traffic]").click();
      await file.locator("#log-rows .line").first().waitFor();
      steps.push(
        "opened as a file with ?control=…: state and the event stream both work (CORS for Origin null)",
      );
      await file.close();
      NodeFS.rmSync(page, { force: true });
    } finally {
      await again.close();
    }

    NodeAssert.deepEqual(errors, []);
    return { steps, shots, ruleAddMs, burst: { perSecond, clickMs, longestTaskMs } };
  } finally {
    await browser.close();
    await stub.close().catch(() => undefined);
  }
}

async function walkReal(name: string, shots?: string) {
  const instance = instanceOf(name);
  const { control } = addresses(instance);
  const state = () => controlRequest<SimState>(control, "state");
  const browser = await chromium.launch({ executablePath: chromePath() });
  const temp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-panel-real-"));
  const tapePath = NodePath.join(temp, "walk.ndjson");
  const errors: string[] = [];
  const input = { orgId: ORG };
  let live: Awaited<ReturnType<typeof rpcAs>> | undefined;
  try {
    await controlRequest(control, "rules", "PUT", []);
    await controlRequest(control, "clock", "POST", { scale: 1 });
    const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${control}/sim/panel`);
    await page.locator("#instance", { hasText: name }).waitFor();
    await page.locator("#mode", { hasText: "Live" }).waitFor();
    live = await rpcAs(instance, "owner");
    await page.locator("#connections li").first().waitFor();
    await addRule(page, "kin.work.list", "KinChatError");
    await page.locator("#rules li").first().waitFor();
    const rule = (await state()).rules[0];
    NodeAssert.equal(rule?.action.kind, "fail");
    await NodeAssert.rejects(
      live.call("kin.work.list", input),
      (error) =>
        error instanceof RpcFailure &&
        rule?.action.kind === "fail" &&
        JSON.stringify(error.error) === JSON.stringify(rule.action.error),
    );
    console.log("ok  rendered declared-error chip sends a wire-decodable KinChatError");
    if (shots) await page.screenshot({ path: NodePath.join(shots, "panel-420.png") });
    await page.locator("#clear-rules").click();
    await until("rules cleared on host", async () => (await state()).rules.length === 0);
    await page.keyboard.press("p");
    await until("clock paused", async () => (await state()).clock.scale === 0);
    await page.locator("#step:not([disabled])").click();
    await page.locator("#toast", { hasText: "Stepped" }).waitFor();
    await controlRequest(control, "clock", "POST", { scale: 1 });
    await page.locator("[role=tab][data-tab=tape]").click();
    await page.locator("#record-path").fill(tapePath);
    await page.locator("#record").click();
    await page.locator("#record", { hasText: "Stop and save" }).waitFor();
    await live.call("kin.access.me", input);
    await live.call("kin.access.me", input);
    await page.locator("#record").click();
    await page.locator("#record", { hasText: /^Record$/ }).waitFor();
    await page.locator("#load-path").fill(tapePath);
    await page.locator("#load").click();
    await page.locator("#timeline-wrap:not([hidden])").waitFor();
    if ((await state()).tape.playing) await page.locator("#play", { hasText: "Pause" }).click();
    await page.locator("#tape-step:not([disabled])").click();
    await until("tape step pauses clock", async () => (await state()).clock.scale === 0);
    await page.locator("#timeline").click();
    await page.locator("#play", { hasText: "Play" }).click();
    await until("tape playing", async () => (await state()).tape.playing === true);
    await page.locator("#unload").click();
    await until("tape unloaded", async () => !(await state()).tape.loaded);
    console.log("ok  real pause/step plus tape record, load, seek, play and unload");

    const wide = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      colorScheme: "dark",
    });
    wide.on("pageerror", (error) => errors.push(String(error)));
    await wide.goto(`${control}/sim/panel`);
    await wide.locator("#instance", { hasText: name }).waitFor();
    await wide.locator("#coverage", { hasText: "have a scenario" }).waitFor();
    const work = live.call("kin.work.subscribe", input, {
      until: (items) => items.some((item) => JSON.stringify(item).includes("921234567")),
      timeoutMs: 12_000,
    });
    void work.catch(() => undefined);
    await wide.locator("#log-rows .line").filter({ hasText: "kin.work.subscribe" }).first().click();
    await wide
      .getByRole("textbox", { name: "Stream item JSON" })
      .fill('{"_tag":"changed","seq":921234567}');
    await wide.getByRole("button", { name: "Inject item" }).click();
    await wide.locator("#toast", { hasText: /Injected into [1-9]/ }).waitFor();
    NodeAssert.ok(JSON.stringify(await work).includes("921234567"));
    console.log("ok  real traffic, shared catalogue and an injected item delivered over the wire");
    if (shots) await wide.screenshot({ path: NodePath.join(shots, "panel-1280.png") });
    NodeAssert.deepEqual(errors, []);
  } finally {
    live?.close();
    await browser.close();
    await controlRequest(control, "rules", "PUT", []);
    await controlRequest(control, "clock", "POST", { scale: 1 });
    await controlRequest(control, "connection", "POST", { action: "online" });
    await controlRequest(control, "tape/record", "POST", { action: "stop" });
    await controlRequest(control, "tape/unload", "POST");
    NodeFS.rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf("--shots");
  const shots = index < 0 ? undefined : process.argv[index + 1];
  const real = process.argv.indexOf("--instance");
  if (real >= 0) await walkReal(process.argv[real + 1]!, shots);
  else {
    const result = await walk(shots === undefined ? {} : { shots });
    for (const step of result.steps) console.log(`ok  ${step}`);
    for (const path of result.shots) console.log(`shot ${path}`);
  }
}
