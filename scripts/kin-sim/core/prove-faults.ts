// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- wire and real browser proof on one isolated instance.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
} from "@t3tools/contracts";
import { chromium, type Page } from "playwright-core";
import { mintPairing, ORG, readSeed, type Instance } from "../../kin-verify/instance.ts";
import { chromePath } from "../../kin-verify/web.ts";
import type { SimRule, SimState } from "../types.ts";
import { afterBounded } from "./delay.ts";
import { addresses, controlEvents, controlRequest } from "./instance.ts";
import { proveHttp } from "./prove-http.ts";

const work = "kin.work.subscribe";
const list = "kin.work.list";
const fail = {
  _tag: "KinChatError",
  reason: "unavailable",
  message: "Too many changes waiting. Resume from the last received number.",
};

type Frame = { _tag: string; requestId?: string; values?: unknown[]; exit?: unknown };
type Observation = { at: number; frame: Frame };
const controls = (control: string) => ({
  rule: (
    method: string,
    action?: SimRule["action"],
    payloadContains?: unknown,
    id = "wire-fault-proof",
  ) =>
    controlRequest(
      control,
      "rules",
      "PUT",
      action === undefined ? [] : [{ id, match: { method, payloadContains }, action }],
    ),
  connection: <T>(body: unknown) => controlRequest<T>(control, "connection", "POST", body),
  state: () => controlRequest<SimState>(control, "state"),
});

async function observe(page: Page, tag: string, payload: unknown, chunkLimit = 0) {
  return page.evaluate(
    async ({ tag, payload, chunkLimit, header, version, query }) => {
      const ticket = await fetch("/api/auth/websocket-ticket/rpc", {
        method: "POST",
        headers: { [header]: version },
      });
      if (!ticket.ok) throw new Error(`Ticket refused: ${ticket.status}`);
      const ws = new URL("/ws", location.href);
      ws.protocol = "ws:";
      ws.searchParams.set(query, version);
      ws.searchParams.set("wsTicket", (await ticket.json()).ticket);
      return await new Promise<Observation[]>((resolve, reject) => {
        const frames: Observation[] = [];
        const connection = new WebSocket(ws);
        let start = 0;
        const finish = () => {
          cancelTimer();
          connection.close();
          resolve(frames);
        };
        const cancelTimer = afterBounded(4_500, finish);
        connection.onerror = () => {
          cancelTimer();
          connection.close();
          reject(new Error("Probe socket failed"));
        };
        connection.onopen = () => {
          start = performance.now();
          connection.send(
            JSON.stringify({ _tag: "Request", id: "proof", tag, payload, headers: [] }),
          );
        };
        connection.onmessage = ({ data }) => {
          const parsed = JSON.parse(data) as Frame | Frame[];
          for (const frame of Array.isArray(parsed) ? parsed : [parsed]) {
            if (frame.requestId !== "proof") continue;
            frames.push({ at: performance.now() - start, frame });
            if (frame._tag === "Chunk") {
              connection.send(JSON.stringify({ _tag: "Ack", requestId: "proof" }));
              if (
                chunkLimit > 0 &&
                frames.filter(({ frame }) => frame._tag === "Chunk").length >= chunkLimit
              )
                finish();
            }
            if (frame._tag === "Exit") finish();
          }
        };
      });
    },
    {
      tag,
      payload,
      chunkLimit,
      header: ORCHESTRATION_PROTOCOL_HEADER,
      version: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
      query: ORCHESTRATION_PROTOCOL_QUERY_PARAM,
    },
  );
}

export async function proveFaults(instance: Instance) {
  const { control, server, web } = addresses(instance);
  const { rule, connection, state } = controls(control);
  const seed = readSeed(instance);
  NodeAssert.ok(seed);
  const taskUrl = `${web}/kin/${seed.environmentId}/${ORG}/tasks`;
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  const bytes = { orgId: ORG, list: "tasks", limit: 5 };
  const changePayload = { orgId: ORG, acceptRows: true, afterSeq: 0 };
  const context = await browser.newContext({ locale: "en-US" });
  try {
    const credential = mintPairing(instance, "Fault wire proof").token;
    const bootstrap = await context.request.post(`${web}/api/auth/browser-session`, {
      data: { credential },
      headers: { Origin: web },
    });
    NodeAssert.ok(bootstrap.ok(), `browser pairing returned ${bootstrap.status()}`);
    const page = await context.newPage();
    const tasks = page.getByRole("button", { name: /^Design the booking flow screens\./ });
    await page.goto(taskUrl, { waitUntil: "domcontentloaded" });
    await tasks.waitFor({ timeout: 20_000 });
    const baselineStream = await observe(page, work, changePayload, 1);
    NodeAssert.equal(baselineStream[0]?.frame._tag, "Chunk");
    NodeAssert.ok(
      (baselineStream[0].frame.values?.length ?? 0) >= 2,
      "seed needs 2 live Work items",
    );

    await rule(
      work,
      { kind: "fail", error: fail, afterItems: 2, itemMs: 110, afterMs: 330 },
      changePayload,
    );
    const failure = await observe(page, work, changePayload);
    NodeAssert.deepEqual(
      failure.map(({ frame }) => frame._tag),
      ["Chunk", "Chunk", "Exit"],
    );
    const dataWithoutReadTime = (values: unknown[] | undefined) =>
      values?.map((value) => {
        if (typeof value !== "object" || value === null || !("asOf" in value)) return value;
        const { asOf: _asOf, ...data } = value;
        return data;
      });
    NodeAssert.deepEqual(
      dataWithoutReadTime(failure.slice(0, 2).flatMap(({ frame }) => frame.values ?? [])),
      dataWithoutReadTime(baselineStream[0].frame.values?.slice(0, 2)),
    );
    NodeAssert.deepEqual(failure[2]?.frame.exit, {
      _tag: "Failure",
      cause: [{ _tag: "Fail", error: fail }],
    });
    NodeAssert.ok(failure[1]!.at - failure[0]!.at >= 90);
    NodeAssert.ok(failure[2]!.at - failure[1]!.at >= 300);
    console.log(
      `browser wire: two real chunks then declared error; offsets ${failure.map(({ at }) => Math.round(at)).join(", ")} ms (live control sends one larger Chunk).`,
    );

    const listFailure = { ...fail, message: "Avalon Flow is unavailable." };
    await rule(list, { kind: "fail", error: listFailure }, bytes);
    const immediate = await observe(page, list, bytes);
    await rule(list, { kind: "fail", error: listFailure, afterMs: 500 }, bytes);
    const delayed = await observe(page, list, bytes);
    NodeAssert.deepEqual(delayed[0]?.frame.exit, immediate[0]?.frame.exit);
    NodeAssert.ok(delayed[0]!.at - immediate[0]!.at >= 440);
    console.log(
      `browser wire: same unary declared failure immediate ${Math.round(immediate[0]!.at)} ms vs delayed ${Math.round(delayed[0]!.at)} ms.`,
    );

    await rule(list);
    const unpaced = await observe(page, list, bytes);
    const frameBytes = Buffer.byteLength(JSON.stringify(unpaced[0]?.frame));
    NodeAssert.ok(frameBytes >= 40);
    await rule(list, { kind: "bandwidth", bytesPerSecond: Math.ceil(frameBytes * 2) }, bytes);
    const paced = await observe(page, list, bytes);
    NodeAssert.deepEqual(paced[0]?.frame.exit, unpaced[0]?.frame.exit);
    NodeAssert.ok(
      paced[0]!.at - unpaced[0]!.at >= 400,
      "encoded byte budget did not delay the frame",
    );
    console.log(
      `browser wire: ${frameBytes} encoded reply bytes, live ${Math.round(unpaced[0]!.at)} ms, paced ${Math.round(paced[0]!.at)} ms.`,
    );

    const liveOnly = { orgId: ORG, acceptRows: false, afterSeq: 9_000_007 };
    const replacement = { _tag: "changed", seq: 7 };
    const injection = { _tag: "changed", seq: 27 };
    const inject = () =>
      controlRequest<{ injected: number }>(control, "inject", "POST", {
        method: work,
        payloadContains: liveOnly,
        item: injection,
      });
    for (const kind of ["replace", "synth"] as const) {
      const action = kind === "replace" ? { kind, value: [replacement] } : { kind, profile: "one" };
      await rule(work, { ...action, end: true }, liveOnly);
      const ended = await observe(page, work, liveOnly);
      NodeAssert.equal(ended.at(-1)?.frame._tag, "Exit");
      NodeAssert.equal((await inject()).injected, 0);

      const id = `hold-${kind}`;
      await rule(work, action, liveOnly, id);
      const abort = new AbortController();
      const events = await controlEvents(
        control,
        AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]),
      );
      const open = observe(page, work, liveOnly, 2);
      void open.catch(() => undefined);
      try {
        let conn: string | undefined;
        for await (const event of events) {
          if (event.kind === "rule" && event.rule === id) conn = event.conn;
          if (event.kind !== "item" || conn === undefined || event.conn !== conn) continue;
          NodeAssert.equal((await inject()).injected, 1, `no injectable ${kind} stream`);
          break;
        }
      } finally {
        abort.abort();
      }
      const kept = await open;
      NodeAssert.deepEqual(
        kept.map(({ frame }) => frame._tag),
        ["Chunk", "Chunk"],
      );
      NodeAssert.deepEqual(kept[1]?.frame.values, [injection]);
      console.log(
        `${kind}: browser received injected item only while held open; explicit end disallowed injection.`,
      );
    }

    const signingMethod = "attachments.createUploadUrl";
    const sign = {
      type: "file",
      name: "never-stored.pdf",
      mimeType: "application/pdf",
      sizeBytes: 16,
    };
    const tagOf = (row: Observation[]) => {
      const exit = row[0]?.frame.exit as { cause?: { error?: { _tag?: string } }[] } | undefined;
      return exit?.cause?.[0]?.error?._tag;
    };
    await rule(signingMethod, { kind: "synth", profile: "each-error", errorIndex: 0 }, sign);
    const fixed = tagOf(await observe(page, signingMethod, sign));
    NodeAssert.ok(fixed);
    NodeAssert.equal(tagOf(await observe(page, signingMethod, sign)), fixed);
    await rule(signingMethod, { kind: "synth", profile: "each-error" }, sign);
    NodeAssert.equal(tagOf(await observe(page, signingMethod, sign)), fixed);
    const secondTag = tagOf(await observe(page, signingMethod, sign));
    NodeAssert.ok(secondTag && secondTag !== fixed);
    console.log(
      `each-error: explicit 0 repeated ${fixed}; automatic cycle reached ${secondTag} on hit two.`,
    );

    const invalid = { _tag: "future_host_enum", seq: 8 };
    await NodeAssert.rejects(
      rule(work, { kind: "replace", value: [invalid] }, liveOnly),
      /invalid encoded replace/,
    );
    await rule(work, { kind: "malformed", value: [invalid], end: true }, liveOnly);
    const malformed = await observe(page, work, liveOnly);
    NodeAssert.deepEqual(malformed[0]?.frame.values, [invalid]);
    console.log(
      "malformed: the same unknown stream variant was rejected in replace and transmitted only with explicit opt-in.",
    );

    await rule(list);
    const socket = page.waitForEvent("websocket", {
      predicate: (one) => new URL(one.url()).pathname === "/ws",
      timeout: 20_000,
    });
    await page.goto(taskUrl, { waitUntil: "domcontentloaded" });
    const live = await socket;
    await tasks.waitFor({ timeout: 20_000 });
    const pong = (one: typeof live) =>
      one.waitForEvent("framereceived", {
        predicate: ({ payload }) => String(payload).includes('"Pong"'),
        timeout: 18_000,
      });
    await pong(live);
    const webIds = (await state()).connections.filter(({ surface }) => surface === "web");
    NodeAssert.equal(webIds.length, 1, "stall must target the real app's only socket");
    let serverFrames = 0;
    live.on("framereceived", () => {
      serverFrames++;
    });
    const reconnect = page.waitForEvent("websocket", {
      predicate: (one) => new URL(one.url()).pathname === "/ws",
      timeout: 55_000,
    });
    void reconnect.catch(() => undefined);
    const closed = live.waitForEvent("close", { timeout: 45_000 });
    void closed.catch(() => undefined);
    NodeAssert.equal(
      (
        await connection<{ affected: number }>({
          action: "stall",
          ms: 50_000,
          conn: webIds[0]!.conn,
        })
      ).affected,
      1,
    );
    const baseline = serverFrames;
    await live.waitForEvent("framesent", {
      predicate: ({ payload }) => String(payload).includes('"Ping"'),
      timeout: 15_000,
    });
    NodeAssert.equal(live.isClosed(), false);
    await closed;
    NodeAssert.equal(
      serverFrames,
      baseline,
      "stall should go silent without the server closing the socket",
    );
    await pong(await reconnect);
    console.log(
      "stall: healthy socket first answered Ping, then sent zero frames while still open; client ping timeout closed it and a new socket answered Pong.",
    );

    const requestIntent = (offline: boolean) =>
      connection<{ clientNetwork: { offline: boolean } }>({ action: "client-offline", offline });
    for (const offline of [true, false]) {
      const { clientNetwork } = await requestIntent(offline);
      await page.context().setOffline(clientNetwork.offline);
      NodeAssert.equal(await page.evaluate(() => navigator.onLine), !offline);
      NodeAssert.equal((await fetch(new URL("/.well-known/t3/environment", server))).status, 200);
    }
    console.log(
      "client offline: runner applied and cleared Chromium offline; navigator.onLine flipped while host HTTP stayed 200.",
    );

    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-seek-proof-"));
    const tapePath = NodePath.join(dir, "seek.ndjson");
    const entry = (id: string, t: number, seq: number) => [
      {
        kind: "request",
        conn: "fixture",
        id,
        person: "kin-default-owner",
        method: work,
        payload: liveOnly,
        t,
      },
      { kind: "item", conn: "fixture", id, payload: { _tag: "changed", seq }, t: t + 5 },
    ];
    NodeFS.writeFileSync(
      tapePath,
      [
        { tape: 1, commit: "fixture", seed: "lifecycle", recordedAt: "2026-12-06T00:00:00.000Z" },
        ...entry("first", 10, 31),
        ...entry("next", 100, 32),
      ]
        .map((line) => JSON.stringify(line))
        .join("\n") + "\n",
      { mode: 0o600 },
    );
    try {
      await controlRequest(control, "tape/load", "POST", { path: tapePath });
      await rule(work, { kind: "tape" }, liveOnly);
      const read = async () => (await observe(page, work, liveOnly, 1))[0]?.frame.values;
      NodeAssert.deepEqual(await read(), [{ _tag: "changed", seq: 31 }]);
      NodeAssert.deepEqual(await read(), [{ _tag: "changed", seq: 32 }]);
      await controlRequest(control, "tape/play", "POST", { action: "seek", t: 99 });
      NodeAssert.deepEqual(await read(), [{ _tag: "changed", seq: 32 }]);
      await controlRequest(control, "tape/play", "POST", { action: "seek", t: 0 });
      NodeAssert.deepEqual(await read(), [{ _tag: "changed", seq: 31 }]);
      console.log(
        "tape seek: consumed both responses, sought forward and re-read 32, rewound and re-read 31 on a new browser request.",
      );
    } finally {
      await rule(list);
      await controlRequest(control, "tape/unload", "POST");
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
    await proveHttp(instance, page);
  } finally {
    await context.setOffline(false).catch(() => undefined);
    await browser.close();
    await connection({ action: "online" });
    await rule(list);
  }
}
