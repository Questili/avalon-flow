// @effect-diagnostics nodeBuiltinImport:off - loopback-only simulator control port.
import * as NodeHttp from "node:http";
import * as Schema from "effect/Schema";
import { methodsWithFaults } from "./methods.ts";
import { decodeRule, decodeRules, Millis, Text } from "./rules.ts";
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
  Schema.Struct({
    scale: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  }),
);
const decodeConnection = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ action: Schema.Literal("drop"), conn: Schema.optionalKey(Text) }),
    Schema.Struct({ action: Schema.Literal("offline"), ms: Millis }),
    Schema.Struct({ action: Schema.Literal("online") }),
    Schema.Struct({ action: Schema.Literal("slow-upgrade"), ms: Millis }),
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

export async function startControl(sim: Simulator, port = 0, tapeOptions?: TapeOptions) {
  const server = NodeHttp.createServer((req, res) => {
    const address = server.address();
    const host = typeof address === "object" && address !== null ? `127.0.0.1:${address.port}` : "";
    if (
      req.headers.host !== host ||
      (req.headers.origin !== undefined && req.headers.origin !== `http://${host}`) ||
      req.headers["sec-fetch-site"] === "cross-site"
    ) {
      json(res, 403, { error: "Simulator control is loopback and same-origin only" });
      return;
    }
    const route = async () => {
      switch (`${req.method} ${req.url}`) {
        case "GET /sim/state":
          return json(res, 200, sim.state());
        case "GET /sim/methods":
          return json(res, 200, methodsWithFaults());
        case "GET /sim/events":
          return eventStream(res, sim);
        case "POST /sim/clock": {
          const { scale } = decodeClock(await body(req));
          sim.setScale(scale);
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
          sim.tape.load(input.path);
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
        case "PUT /sim/rules":
          sim.rules.replace(decodeRules(await body(req)));
          return json(res, 200, sim.rules.active);
        case "POST /sim/rules":
          sim.rules.append(decodeRule(await body(req)));
          return json(res, 200, sim.rules.active);
      }
      if (req.method === "DELETE" && req.url?.startsWith("/sim/rules/")) {
        sim.rules.remove(decodeURIComponent(req.url.slice("/sim/rules/".length)));
        return json(res, 200, sim.rules.active);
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
