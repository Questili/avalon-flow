// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - live simulator wire proof.
import * as NodeAssert from "node:assert/strict";
import { rpcAs } from "../../kin-verify/actors.ts";
import { ORG, type Instance } from "../../kin-verify/instance.ts";
import { addresses, controlEvents, controlRequest } from "./instance.ts";
import type { SimEvent, SimRule } from "../types.ts";
import { payloadMatches } from "./rules.ts";

export async function proveWire(instance: Instance) {
  const { control } = addresses(instance);
  const events = await controlEvents(control, AbortSignal.timeout(30_000));
  const input = { orgId: ORG, acceptRows: false, afterSeq: 91_234_567 };
  const rule = (action?: SimRule["action"]) =>
    controlRequest(
      control,
      "rules",
      "PUT",
      action === undefined
        ? []
        : [
            {
              id: "wire-proof",
              match: { method: "kin.work.subscribe", payloadContains: input },
              action,
            },
          ],
    );
  const live = await rpcAs(instance, "owner");
  const nextEvent = async (matches: (event: SimEvent) => boolean) => {
    for (let seen = 0; seen < 10_000; seen++) {
      const event = await events.next();
      if (event.done) throw new Error("Simulator event source closed");
      if (matches(event.value)) return event.value;
    }
    throw new Error("Simulator event limit exceeded");
  };
  const find = (kind: SimEvent["kind"], method: string, conn: string | undefined) =>
    nextEvent((event) => event.kind === kind && event.method === method && event.conn === conn);
  try {
    await rule({ kind: "cut", afterItems: 1 });
    const stream = "kin.work.subscribe";
    const rows = await live.call(stream, input, { until: () => false, timeoutMs: 5_000 });
    NodeAssert.ok(Array.isArray(rows) && rows.length === 1, JSON.stringify(rows));
    const { conn, person } = await nextEvent(
      (event) =>
        event.kind === "request" && event.method === stream && payloadMatches(event.payload, input),
    );
    NodeAssert.ok(conn);
    NodeAssert.equal(person, "kin-default-owner");
    NodeAssert.equal((await find("rule", stream, conn)).note, "cut");
    await find("item", stream, conn);
    NodeAssert.equal((await find("exit", stream, conn)).ok, true);
    console.log("cut: one real Work item, then clean Exit; SSE carried request, hit, item, exit");

    await rule();
    const extra = { _tag: "changed", seq: 12_345 };
    const results = live.call(stream, input, {
      until: (items) =>
        items.some(
          (item) =>
            typeof item === "object" && item !== null && "seq" in item && item.seq === extra.seq,
        ),
      timeoutMs: 5_000,
    });
    const checked = results.then((value) => {
      NodeAssert.ok(Array.isArray(value));
      return value;
    });
    void checked.catch(() => undefined);
    await find("item", stream, conn);
    const miss = await controlRequest<{ injected: number }>(control, "inject", "POST", {
      method: stream,
      payloadContains: { orgId: "no-match" },
      item: extra,
    });
    NodeAssert.equal(miss.injected, 0);
    const hit = await controlRequest<{ injected: number }>(control, "inject", "POST", {
      method: "kin.work.*",
      payloadContains: input,
      item: extra,
    });
    NodeAssert.equal(hit.injected, 1);
    NodeAssert.deepEqual((await checked).at(-1), extra);
    console.log(
      "inject: the matching live stream received the extra item; wrong payload matched zero",
    );

    await rule({ kind: "delay", ms: 400 });
    await controlRequest(control, "clock", "POST", { scale: 0 });
    const paused = live.call(stream, input, { timeoutMs: 5_000 });
    void paused.catch(() => undefined);
    await find("request", stream, conn);
    const injected = await controlRequest<{ injected: number }>(control, "inject", "POST", {
      method: stream,
      payloadContains: input,
      item: extra,
    });
    NodeAssert.equal(injected.injected, 1);
    NodeAssert.deepEqual(await paused, [extra]);
    await controlRequest(control, "clock", "POST", { scale: 1 });
    console.log(
      "inject while paused: explicitly injected item arrived while the real stream was held",
    );

    const dropped = await controlRequest<{ dropped: number }>(control, "connection", "POST", {
      action: "drop",
      conn,
    });
    NodeAssert.equal(dropped.dropped, 1);
    await nextEvent(
      (event) => event.kind === "connection" && event.note === "close" && event.conn === conn,
    );
    await controlRequest(control, "connection", "POST", { action: "offline", ms: 60_000 });
    await NodeAssert.rejects(rpcAs(instance, "owner"), /websocket ticket refused \(503\)/);
    await controlRequest(control, "connection", "POST", { action: "online" });
    const again = await rpcAs(instance, "owner");
    try {
      await rule({ kind: "drop", afterItems: 1 });
      let items = 0;
      await NodeAssert.rejects(
        again.call(stream, input, {
          until: (chunk) => {
            items += chunk.length;
            return false;
          },
          timeoutMs: 5_000,
        }),
        /socket closed/,
      );
      NodeAssert.equal(items, 1);
      console.log(
        "stream drop: one Work item reached the client, then its socket closed without Exit",
      );
    } finally {
      again.close();
      await rule();
    }
    await controlRequest(control, "connection", "POST", { action: "slow-upgrade", ms: 250 });
    const upgradingAt = performance.now();
    const slow = await rpcAs(instance, "owner");
    slow.close();
    const upgradeMs = Math.round(performance.now() - upgradingAt);
    NodeAssert.ok(upgradeMs >= 240, `upgrade completed before its delay: ${upgradeMs}ms`);
    console.log(`slow upgrade: paired socket opened after ${upgradeMs}ms`);
    console.log(
      "connection: dropped the target, refused a fresh handshake offline, paired again online",
    );
  } finally {
    live.close();
    await events.return(undefined);
    await controlRequest(control, "clock", "POST", { scale: 1 });
    await rule();
    await controlRequest(control, "connection", "POST", { action: "online" });
  }
}
