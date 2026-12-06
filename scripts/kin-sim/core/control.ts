// @effect-diagnostics nodeBuiltinImport:off - loopback-only simulator control port.
import * as NodeHttp from "node:http";
import * as Schema from "effect/Schema";
import type { Instance } from "../../kin-verify/instance.ts";
import { readCatalogue } from "../catalogue/index.ts";
import { panelAsset } from "../panel/serve.ts";
import { simHandle } from "./handle.ts";
import { applyScenario, listScenarios, publicScenario } from "./scenarios.ts";
import { methodsWithFaults } from "./methods.ts";
import { assertWireRule, decodeRule, decodeRules, Millis, Text } from "./rules.ts";
import type { Simulator } from "./state.ts";

const json = (res: NodeHttp.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};

async function body(req: NodeHttp.IncomingMessage) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new Error("Expected Content-Type: application/json");
  }
  const buffers: Array<Buffer> = [];
  let size = 0;
  for await (const bytes of req) {
    const chunk = Buffer.from(bytes as Uint8Array);
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw new Error("Control body exceeds 4 MiB");
    buffers.push(chunk);
  }
  return JSON.parse(Buffer.concat(buffers).toString()) as unknown;
}

const decodeClock = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ scale: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)) }),
    Schema.Struct({ step: Schema.Literal(1) }),
  ]),
);
const decodePlayback = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ action: Schema.Literals(["play", "pause", "step"]) }),
    Schema.Struct({ action: Schema.Literal("seek"), t: Millis }),
  ]),
);
const decodeScenario = Schema.decodeUnknownSync(Schema.Struct({ id: Text }));
const decodeConnection = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ action: Schema.Literal("drop"), conn: Schema.optionalKey(Text) }),
    Schema.Struct({ action: Schema.Literal("offline"), ms: Millis }),
    Schema.Struct({ action: Schema.Literal("online") }),
    Schema.Struct({ action: Schema.Literal("slow-upgrade"), ms: Millis }),
    Schema.Struct({ action: Schema.Literal("stall"), ms: Millis, conn: Schema.optionalKey(Text) }),
    Schema.Struct({ action: Schema.Literal("client-offline"), offline: Schema.Boolean }),
  ]),
);
const decodeInjection = Schema.decodeUnknownSync(
  Schema.Struct({
    method: Text,
    item: Schema.Unknown,
    payloadContains: Schema.optionalKey(Schema.Unknown),
  }),
);

const decodeRecord = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ action: Schema.Literal("start"), path: Schema.optionalKey(Text) }),
    Schema.Struct({ action: Schema.Literal("stop") }),
  ]),
);
const decodePath = Schema.decodeUnknownSync(Schema.Struct({ path: Text }));
type TapeOptions = () => { readonly path: string; readonly commit: string; readonly seed: string };

function eventStream(res: NodeHttp.ServerResponse, sim: Simulator) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  res.write(": connected\n\n");
  const unsubscribe = sim.onEvent((event) => {
    if (res.writableLength > 1024 * 1024) {
      res.destroy();
      return;
    }
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  });
  res.once("close", unsubscribe);
}

export async function startControl(
  sim: Simulator,
  port = 0,
  tapeOptions?: TapeOptions,
  instance?: Instance,
  fileKey?: string,
) {
  const applied = new Set<string>();
  let applying = false;
  let catalogue: ReturnType<typeof readCatalogue> | undefined;
  let playScale = 1;
  const server = NodeHttp.createServer((req, res) => {
    const address = server.address();
    const host = typeof address === "object" && address !== null ? `127.0.0.1:${address.port}` : "";
    if (!host || req.headers.host !== host || !req.url?.startsWith("/")) {
      json(res, 403, { error: "Simulator control requires its loopback address" });
      return;
    }
    const url = URL.parse(req.url, `http://${host}`);
    if (url === null) return json(res, 400, { error: "Invalid control URL" });
    const filePanel =
      req.headers.origin === "null" &&
      fileKey !== undefined &&
      url.searchParams.get("panel-key") === fileKey;
    if (
      url.host !== host ||
      (!filePanel &&
        ((req.headers.origin !== undefined && req.headers.origin !== `http://${host}`) ||
          req.headers["sec-fetch-site"] === "cross-site"))
    ) {
      json(res, 403, {
        error: "Simulator control is same-origin or requires an authorized panel file",
      });
      return;
    }
    if (filePanel) {
      res.setHeader("Access-Control-Allow-Origin", "null");
      res.setHeader("Vary", "Origin");
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Allow-Private-Network": "true",
        });
        res.end();
        return;
      }
    }
    const route = async () => {
      switch (`${req.method} ${url.pathname}`) {
        case "GET /sim/panel":
        case "GET /sim/panel/": {
          const asset = panelAsset(url.pathname);
          if (asset === undefined) return json(res, 404, { error: "Panel not found" });
          res.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "no-store" });
          return res.end(asset.body);
        }
        case "GET /sim/catalogue":
          return json(res, 200, (catalogue ??= readCatalogue()));
        case "GET /sim/scenarios": {
          const scenarios = (await listScenarios()).map(({ scenario }) => publicScenario(scenario));
          return json(res, 200, { scenarios, applied: [...applied] });
        }
        case "POST /sim/scenarios/apply": {
          const { id } = decodeScenario(await body(req));
          const found = (await listScenarios()).find(({ scenario }) => scenario.id === id);
          if (found === undefined) return json(res, 404, { error: `No scenario ${id}` });
          if (instance === undefined) throw new Error("No verify instance for scenario setup");
          if (applying) return json(res, 409, { error: "Another scenario is being applied" });
          applying = true;
          try {
            await applyScenario(simHandle(instance), found);
            applied.add(id);
            return json(res, 200, sim.state());
          } finally {
            applying = false;
          }
        }
        case "GET /sim/tape":
          return json(res, 200, sim.tape.timeline(sim.clock.position, sim.clock.scale > 0));
        case "POST /sim/tape/play": {
          const playback = decodePlayback(await body(req));
          if (!sim.tape.state.loaded) throw new Error("Load a tape before changing playback");
          if (playback.action === "seek") {
            sim.tape.seek(playback.t, sim.clock.position);
          } else if (playback.action === "play") {
            sim.setScale(playScale);
          } else if (playback.action === "pause") {
            if (sim.clock.scale > 0) playScale = sim.clock.scale;
            sim.setScale(0);
          } else {
            if (sim.clock.scale > 0) playScale = sim.clock.scale;
            sim.setScale(0);
            sim.step();
          }
          sim.emit({ kind: "tape", note: playback.action });
          return json(res, 200, sim.state());
        }
        case "GET /sim/state":
          return json(res, 200, sim.state());
        case "GET /sim/methods":
          return json(res, 200, methodsWithFaults());
        case "GET /sim/events":
          return eventStream(res, sim);
        case "POST /sim/clock": {
          const clock = decodeClock(await body(req));
          if ("step" in clock) sim.step();
          else {
            if (clock.scale > 0) playScale = clock.scale;
            sim.setScale(clock.scale);
          }
          return json(res, 200, sim.state());
        }
        case "POST /sim/connection": {
          const fault = decodeConnection(await body(req));
          switch (fault.action) {
            case "drop": {
              const dropped = sim.drop(fault.conn);
              if (dropped === 0 && fault.conn !== undefined)
                return json(res, 404, { error: `No connection ${fault.conn}` });
              return json(res, 200, { ...sim.state(), dropped });
            }
            case "offline":
              sim.offline(fault.ms);
              break;
            case "online":
              sim.online();
              break;
            case "stall": {
              const stalled = sim.stall(fault.ms, fault.conn);
              if (stalled === 0 && fault.conn !== undefined)
                return json(res, 404, { error: `No connection ${fault.conn}` });
              return json(res, 200, { ...sim.state(), affected: stalled });
            }
            case "client-offline":
              sim.setClientOffline(fault.offline);
              break;
            case "slow-upgrade":
              sim.slowUpgrade(fault.ms);
              break;
          }
          return json(res, 200, sim.state());
        }
        case "POST /sim/tape/record": {
          const record = decodeRecord(await body(req));
          if (record.action === "start") {
            if (tapeOptions === undefined) throw new Error("No tape recording location configured");
            const options = tapeOptions();
            sim.recordTape(record.path ?? options.path, options);
          } else {
            sim.tape.stop();
            sim.emit({ kind: "tape", note: "recording stopped" });
          }
          return json(res, 200, sim.state());
        }
        case "POST /sim/tape/load": {
          const input = decodePath(await body(req));
          sim.tape.load(input.path, sim.clock.position);
          sim.emit({ kind: "tape", note: "tape loaded" });
          return json(res, 200, sim.state());
        }
        case "POST /sim/tape/unload":
          sim.tape.unload();
          sim.emit({ kind: "tape", note: "tape unloaded" });
          return json(res, 200, sim.state());
        case "POST /sim/inject": {
          const input = decodeInjection(await body(req));
          return json(res, 200, {
            injected: await sim.inject(input.method, input.item, input.payloadContains),
          });
        }
        case "PUT /sim/http-rules":
          sim.httpRules.replace(await body(req));
          return json(res, 200, sim.state());
        case "PUT /sim/rules": {
          const rules = decodeRules(await body(req));
          for (const rule of rules) assertWireRule(rule);
          sim.rules.replace(rules);
          return json(res, 200, sim.state());
        }
        case "POST /sim/rules": {
          const rule = decodeRule(await body(req));
          assertWireRule(rule);
          sim.rules.append(rule);
          return json(res, 200, sim.state());
        }
      }
      if (req.method === "DELETE" && url.pathname.startsWith("/sim/rules/")) {
        sim.rules.remove(decodeURIComponent(url.pathname.slice("/sim/rules/".length)));
        return json(res, 200, sim.state());
      }
      return json(res, 404, { error: "No such control route" });
    };
    void route().catch((error: unknown) => {
      if (!res.headersSent)
        json(res, 400, { error: error instanceof Error ? error.message : String(error) });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port }, resolve);
  });
  return server;
}

export function controlPort(server: NodeHttp.Server): number {
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("Simulator control is not listening");
  return address.port;
}
