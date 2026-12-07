// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - isolated Node HTTP transport faults.
import * as NodeHttp from "node:http";
import * as NodeTimersPromises from "node:timers/promises";
import { DEV_PROXIED_PATH_PREFIXES } from "@t3tools/shared/devProxy";
import * as Schema from "effect/Schema";
import { Count, methodMatches, Millis, Text } from "./rules.ts";
import type { Simulator } from "./state.ts";

const prefixes = [...DEV_PROXIED_PATH_PREFIXES.filter((path) => path !== "/ws"), "/kin/invites"];
const isBackend = (path: string) =>
  prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

const HttpRule = Schema.Struct({
  id: Text,
  match: Schema.Struct({
    method: Schema.optionalKey(Schema.Literals(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"])),
    path: Text,
  }),
  action: Schema.Struct({
    delayMs: Schema.optionalKey(Millis),
    status: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 200, maximum: 599 }))),
    body: Schema.optionalKey(Schema.Unknown),
    contentType: Schema.optionalKey(Text),
    truncateRequestAfterBytes: Schema.optionalKey(Count),
    truncateResponseAfterBytes: Schema.optionalKey(Count),
  }),
  times: Schema.optionalKey(Count),
});
type HttpRule = typeof HttpRule.Type;
const parseRules = Schema.decodeUnknownSync(Schema.Array(HttpRule));

function compileHttpRules(input: unknown) {
  const rules = parseRules(input, { onExcessProperty: "error" });
  if (new Set(rules.map(({ id }) => id)).size !== rules.length)
    throw new Error("HTTP rule ids must be unique");
  for (const { id, match, action } of rules) {
    if (!isBackend(match.path) || /[?#]/.test(match.path))
      throw new Error(`HTTP rule ${id}: use a backend pathname without query or fragment`);
    if (Object.keys(action).length === 0) throw new Error(`HTTP rule ${id}: missing action`);
    if (action.contentType !== undefined)
      NodeHttp.validateHeaderValue("content-type", action.contentType);
    if (
      action.truncateRequestAfterBytes !== undefined &&
      Object.keys(action).some((key) => key !== "delayMs" && key !== "truncateRequestAfterBytes")
    )
      throw new Error(`HTTP rule ${id}: request truncation cannot send a response`);
    if (
      action.body !== undefined &&
      (action.status === 204 ||
        action.status === 205 ||
        action.status === 304 ||
        match.method === "HEAD")
    )
      throw new Error(`HTTP rule ${id}: this response cannot have a body`);
  }
  return rules.map((rule) => ({
    rule,
    remaining: rule.times,
    path: methodMatches(rule.match.path),
    hits: 0,
  }));
}

export class HttpRules {
  private rules: ReturnType<typeof compileHttpRules> = [];

  replace(input: unknown) {
    this.rules = compileHttpRules(input);
  }

  get state() {
    return this.rules.map(({ rule, remaining, hits }) => ({ ...rule, remaining, hits }));
  }

  take(method: string, pathname: string) {
    const entry = this.rules.find(
      ({ rule, path, remaining }) =>
        remaining !== 0 &&
        (rule.match.method === undefined || rule.match.method === method) &&
        path.test(pathname),
    );
    if (entry === undefined) return undefined;
    if (entry.remaining !== undefined) entry.remaining--;
    entry.hits++;
    return entry;
  }
}

function truncateResponse(res: NodeHttp.ServerResponse, limit: number) {
  const write = res.write.bind(res);
  const end = res.end.bind(res);
  let remaining = limit;
  let truncated = false;
  const bytes = (data: Uint8Array | string, encoding?: BufferEncoding) =>
    typeof data === "string" ? Buffer.from(data, encoding) : data;
  const cut = (data: Uint8Array) => {
    truncated = true;
    // Do not send a final chunk or Content-Length-sized body: the client must see a failed transfer.
    res.flushHeaders();
    write(data, () => res.destroy());
    return false;
  };
  res.write = (
    data: Uint8Array | string,
    enc?: BufferEncoding | ((error?: Error | null) => void),
    cb?: (error?: Error | null) => void,
  ) => {
    if (truncated) return false;
    const value = bytes(data, typeof enc === "string" ? enc : undefined);
    if (value.length > remaining) return cut(value.subarray(0, remaining));
    remaining -= value.length;
    return write(value, typeof enc === "function" ? enc : cb);
  };
  res.end = (
    data?: Uint8Array | string | (() => void),
    enc?: BufferEncoding | (() => void),
    cb?: () => void,
  ) => {
    if (typeof data === "function") {
      cb = data;
      data = undefined;
    }
    if (typeof enc === "function") cb = enc;
    if (!truncated && data !== undefined)
      res.write(bytes(data, typeof enc === "string" ? enc : undefined));
    return truncated ? res : end(cb);
  };
}

function rejectOffline(req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse) {
  req.resume();
  res.writeHead(503, { "cache-control": "no-store", connection: "close" }).end();
  return true;
}

export function installHttpFaults(sim: Simulator, serverPort: number) {
  if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535)
    throw new Error("Simulator needs its dev server port");
  const stock: (this: NodeHttp.Server, event: string, ...args: unknown[]) => boolean =
    NodeHttp.Server.prototype.emit;
  NodeHttp.Server.prototype.emit = function (this: NodeHttp.Server, event, ...args: unknown[]) {
    if (event !== "request" || args.length !== 2) return stock.call(this, event, ...args);
    const [req, res] = args;
    if (
      !(req instanceof NodeHttp.IncomingMessage) ||
      !(res instanceof NodeHttp.ServerResponse) ||
      req.socket.localPort !== serverPort ||
      req.method === undefined ||
      req.url === undefined
    )
      return stock.call(this, event, ...args);
    const path = URL.parse(req.url, "http://sim.invalid")?.pathname;
    if (path === undefined || !isBackend(path)) return stock.call(this, event, ...args);
    if (sim.offlineUntil !== null) return rejectOffline(req, res);
    const entry = sim.httpRules.take(req.method, path);
    if (entry === undefined) return stock.call(this, event, ...args);
    const { rule, hits } = entry;
    // Paths may contain signed credentials. Receipts only carry the authored rule ID.
    sim.emit({ kind: "rule", rule: rule.id, hit: hits, note: "http" });
    const run = async () => {
      const { action } = rule;
      const abort = new AbortController();
      const close = () => abort.abort();
      res.once("close", close);
      try {
        if (action.delayMs)
          await NodeTimersPromises.setTimeout(action.delayMs, undefined, { signal: abort.signal });
        if (res.destroyed) return;
        if (sim.offlineUntil !== null) {
          rejectOffline(req, res);
          return;
        }
        if (action.truncateRequestAfterBytes !== undefined) {
          let remaining = action.truncateRequestAfterBytes;
          if (remaining > 0) {
            for await (const chunk of req.iterator({ destroyOnReturn: false })) {
              remaining = Math.max(0, remaining - (chunk as Uint8Array).length);
              if (remaining === 0) break;
            }
          }
          sim.emit({
            kind: "rule",
            rule: rule.id,
            hit: hits,
            note: "http request truncated",
            payload: { prefixBytes: action.truncateRequestAfterBytes - remaining },
          });
          req.socket.destroy();
          return;
        }
        if (action.truncateResponseAfterBytes !== undefined)
          truncateResponse(res, action.truncateResponseAfterBytes);
        if (
          action.status === undefined &&
          action.body === undefined &&
          action.contentType === undefined
        ) {
          stock.call(this, event, ...args);
        } else {
          req.resume();
          const data =
            action.body === undefined
              ? ""
              : typeof action.body === "string"
                ? action.body
                : JSON.stringify(action.body);
          res.writeHead(action.status ?? 200, {
            "cache-control": "no-store",
            "content-type":
              action.contentType ??
              (typeof action.body === "string" ? "text/plain; charset=utf-8" : "application/json"),
            "content-length": Buffer.byteLength(data),
          });
          res.end(req.method === "HEAD" ? undefined : data);
        }
      } finally {
        res.off("close", close);
      }
    };
    void run().catch(() => {
      if (!res.destroyed) res.destroy();
    });
    return true;
  };
}
