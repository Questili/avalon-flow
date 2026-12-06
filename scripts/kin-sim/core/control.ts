// @effect-diagnostics nodeBuiltinImport:off - loopback-only simulator control port.
import * as NodeHttp from "node:http";
import { methods } from "./methods.ts";
import { decodeRule, decodeRules } from "./rules.ts";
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

export async function startControl(sim: Simulator, port = 0) {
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
          return json(res, 200, methods);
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
