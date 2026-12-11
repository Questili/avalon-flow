// @effect-diagnostics nodeBuiltinImport:off -- standalone runner outside Effect runtime.
// Host-side credential proxy: the sandboxed agent holds only per-run decoys, and the real sign-in
// is put on the wire here, for the hosts that sign-in belongs to, and nowhere else.
import * as NodeCrypto from "node:crypto";
import * as NodeDns from "node:dns";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";

import {
  DENIED_RESOLVED_ADDRESSES,
  classifyHost,
  decide,
  hostNamesForMachine,
} from "./internetRule.ts";
import { PROVIDER_SECRETS } from "./providers.ts";

export const DECOY_PREFIX = "kin-decoy-";
export const GITHUB_HOSTS: ReadonlyArray<string> = ["github.com", "api.github.com"];
export const GITHUB_SECRET_KEYS: ReadonlyArray<string> = ["GH_TOKEN", "GITHUB_TOKEN"];
const REDACTED = "[redacted]";
/** Where the proxy listens on the sandbox's own loopback; that loopback is private to the run. */
const DEFAULT_PROXY_PORT = 47_823;

export interface SecretBinding {
  readonly envKey: string;
  readonly decoy: string;
  readonly realValue: string;
  readonly allowedHosts: ReadonlySet<string>;
  readonly headerNames: ReadonlySet<string>;
}

export interface CredentialPlan {
  readonly bindings: ReadonlyArray<SecretBinding>;
  /** What the child gets in place of the request's own values: decoys and rewritten base URLs. */
  readonly childEnv: Readonly<Record<string, string>>;
  /** Request keys left out of the child's environment. */
  readonly withheldKeys: ReadonlySet<string>;
}

export function credentialProxyPort(mcpPort: number): number {
  return mcpPort === DEFAULT_PROXY_PORT ? DEFAULT_PROXY_PORT + 1 : DEFAULT_PROXY_PORT;
}

export function makeDecoy(): string {
  return `${DECOY_PREFIX}${NodeCrypto.randomBytes(24).toString("base64url")}`;
}

/** An explicitly configured base URL must be plain https to a public host name on 443. */
function parseUpstreamBaseUrl(
  key: string,
  raw: string,
): { readonly host: string; readonly path: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${key} is not a valid URL`);
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
    throw new Error(`${key} must be an https URL without a user name or password`);
  }
  if (url.port !== "" && url.port !== "443") {
    throw new Error(`${key} must use the standard https port`);
  }
  const classified = classifyHost(url.hostname);
  if (classified.kind !== "domain" || !classified.host.includes(".")) {
    throw new Error(`${key} must name a public host, not an address or a local name`);
  }
  if (url.search !== "" || url.hash !== "") {
    throw new Error(`${key} must not carry a query or fragment`);
  }
  return { host: classified.host, path: url.pathname.replace(/\/+$/, "") };
}

/**
 * Decides which request env values become decoys. Returns undefined when the request carries no
 * secret the proxy handles, so no proxy is started. GitHub tokens are proxied only when asked.
 */
export function planCredentials(input: {
  readonly env: Readonly<Record<string, string>>;
  readonly github: boolean;
  readonly proxyPort: number;
}): CredentialPlan | undefined {
  const bindings: SecretBinding[] = [];
  const childEnv: Record<string, string> = {};
  const withheld = new Set<string>(GITHUB_SECRET_KEYS);
  const proxyOrigin = `http://127.0.0.1:${input.proxyPort}`;

  for (const family of PROVIDER_SECRETS) {
    const present = Object.keys(family.keys).filter((key) => (input.env[key] ?? "") !== "");
    for (const key of Object.keys(family.keys)) withheld.add(key);
    if (present.length === 0) continue;
    const configured = input.env[family.baseUrlKey];
    const upstream = parseUpstreamBaseUrl(
      family.baseUrlKey,
      configured !== undefined && configured !== "" ? configured : family.defaultBaseUrl,
    );
    const allowedHosts = new Set([...family.hosts, upstream.host]);
    withheld.add(family.baseUrlKey);
    childEnv[family.baseUrlKey] = `${proxyOrigin}/p/${upstream.host}${upstream.path}`;
    for (const key of present) {
      const decoy = makeDecoy();
      childEnv[key] = decoy;
      bindings.push({
        envKey: key,
        decoy,
        realValue: input.env[key]!,
        allowedHosts,
        headerNames: new Set([family.keys[key]!]),
      });
    }
  }

  if (input.github) {
    const allowedHosts = new Set(GITHUB_HOSTS);
    let gitDecoy: string | undefined;
    for (const key of GITHUB_SECRET_KEYS) {
      const value = input.env[key];
      if (value === undefined || value === "") continue;
      const decoy = makeDecoy();
      gitDecoy ??= decoy;
      childEnv[key] = decoy;
      bindings.push({
        envKey: key,
        decoy,
        realValue: value,
        allowedHosts,
        headerNames: new Set(["authorization"]),
      });
    }
    if (gitDecoy !== undefined) {
      // git over https to github.com goes through the proxy, signed in with the decoy.
      const basic = Buffer.from(`x-access-token:${gitDecoy}`, "utf8").toString("base64");
      const proxied = `${proxyOrigin}/p/github.com/`;
      childEnv.GIT_CONFIG_COUNT = "2";
      childEnv.GIT_CONFIG_KEY_0 = `url.${proxied}.insteadOf`;
      childEnv.GIT_CONFIG_VALUE_0 = "https://github.com/";
      childEnv.GIT_CONFIG_KEY_1 = `http.${proxied}.extraHeader`;
      childEnv.GIT_CONFIG_VALUE_1 = `Authorization: Basic ${basic}`;
    }
  }

  if (bindings.length === 0) return undefined;
  return { bindings, childEnv, withheldKeys: withheld };
}

const ALWAYS_DENIED = [
  "0.0.0.0/8",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "255.255.255.255/32",
  "::/128",
  "::1/128",
  "fe80::/10",
  "ff00::/8",
  "64:ff9b::/96",
];

function buildBlockList(): NodeNet.BlockList {
  const list = new NodeNet.BlockList();
  for (const cidr of [...ALWAYS_DENIED, ...DENIED_RESOLVED_ADDRESSES]) {
    const slash = cidr.indexOf("/");
    const address = cidr.slice(0, slash);
    const prefix = Number(cidr.slice(slash + 1));
    list.addSubnet(address, prefix, NodeNet.isIP(address) === 6 ? "ipv6" : "ipv4");
  }
  return list;
}

const BLOCK_LIST = buildBlockList();

/** Private, loopback, link-local, metadata and the other ranges the sandbox also refuses. */
export function isDeniedAddress(address: string): boolean {
  const family = NodeNet.isIP(address);
  if (family === 0) return true;
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return isDeniedAddress(mapped[1]!);
    if (/^::ffff:/i.test(address)) return true;
  }
  return BLOCK_LIST.check(address, family === 6 ? "ipv6" : "ipv4");
}

export type ResolveHost = (
  host: string,
) => Promise<ReadonlyArray<{ readonly address: string; readonly family: number }>>;

const defaultResolve: ResolveHost = (host) =>
  NodeDns.promises.lookup(host, { all: true, verbatim: true });

/**
 * Replaces each real secret in a stream with a marker. Holds back only a tail that could be the
 * start of a secret, so streamed events are not delayed when nothing matches.
 */
export class SecretRedactor {
  private held = "";
  private readonly secrets: ReadonlyArray<string>;

  constructor(secrets: ReadonlyArray<string>) {
    this.secrets = secrets
      .filter((secret) => secret.length > 0)
      .map((secret) => Buffer.from(secret, "utf8").toString("latin1"));
  }

  redactText(text: string): string {
    let out = text;
    for (const secret of this.secrets) out = out.split(secret).join(REDACTED);
    return out;
  }

  push(chunk: Buffer): Buffer {
    const text = this.redactText(this.held + chunk.toString("latin1"));
    let hold = 0;
    for (const secret of this.secrets) {
      for (let k = Math.min(secret.length - 1, text.length); k > hold; k--) {
        if (text.endsWith(secret.slice(0, k))) {
          hold = k;
          break;
        }
      }
    }
    this.held = text.slice(text.length - hold);
    return Buffer.from(text.slice(0, text.length - hold), "latin1");
  }

  end(): Buffer {
    const rest = this.held;
    this.held = "";
    return Buffer.from(rest, "latin1");
  }
}

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "accept-encoding",
  "content-length",
]);

export interface CredentialProxyOptions {
  readonly socketPath: string;
  readonly bindings: ReadonlyArray<SecretBinding>;
  readonly resolve?: ResolveHost | undefined;
  readonly hostNames?: ReadonlySet<string> | undefined;
  /**
   * Tests only: connect over plain http to this loopback port instead of the vetted address on
   * 443. The host and resolved-address checks still run first.
   */
  readonly testUpstreamPort?: number | undefined;
  readonly onRefused?: ((message: string) => void) | undefined;
}

export interface CredentialProxy {
  readonly socketPath: string;
  readonly close: () => Promise<void>;
}

type SwapResult = { readonly ok: true; readonly value: string } | { readonly ok: false };

function swapDecoys(
  bindings: ReadonlyArray<SecretBinding>,
  headerName: string,
  value: string,
  host: string,
): SwapResult {
  const swapIn = (text: string): SwapResult => {
    let out = text;
    for (const binding of bindings) {
      if (!out.includes(binding.decoy)) continue;
      if (!binding.allowedHosts.has(host) || !binding.headerNames.has(headerName)) {
        return { ok: false };
      }
      out = out.split(binding.decoy).join(binding.realValue);
    }
    return { ok: true, value: out };
  };
  // git signs in with Basic: the decoy sits inside the base64 user:password pair.
  const basic = /^basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(value);
  if (basic) {
    const decoded = Buffer.from(basic[1]!, "base64").toString("utf8");
    if (bindings.some((binding) => decoded.includes(binding.decoy))) {
      const swapped = swapIn(decoded);
      if (!swapped.ok) return swapped;
      return { ok: true, value: `Basic ${Buffer.from(swapped.value, "utf8").toString("base64")}` };
    }
  }
  return swapIn(value);
}

export async function startCredentialProxy(
  options: CredentialProxyOptions,
): Promise<CredentialProxy> {
  // Mutable copies, emptied on close so no secret outlives the run in this process's maps.
  const bindings: SecretBinding[] = [...options.bindings];
  const reachable = new Set(bindings.flatMap((binding) => [...binding.allowedHosts]));
  const resolve = options.resolve ?? defaultResolve;
  const hostNames = options.hostNames ?? hostNamesForMachine(NodeOS.hostname());

  const refuse = (res: NodeHttp.ServerResponse, status: number, reason: string): void => {
    options.onRefused?.(reason);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
    res.end(`Avalon Flow credential proxy: ${reason}\n`);
  };

  const handle = async (
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
  ): Promise<void> => {
    const match = /^\/p\/([^/?#]+)(.*)$/s.exec(req.url ?? "");
    const host = match ? classifyHost(decodeURIComponent(match[1]!)) : undefined;
    if (!match || host?.kind !== "domain") {
      return refuse(res, 400, "use /p/<host>/<path>");
    }
    const target = host.host;
    const verdict = decide({ host: target, port: 443 }, { hostNames });
    if (verdict !== true) return refuse(res, 403, `${target}: ${verdict.reason}`);
    if (!reachable.has(target)) return refuse(res, 403, `${target} is not a sign-in host`);
    const rest = match[2]!.startsWith("/") ? match[2]! : `/${match[2]!}`;

    const headers: Record<string, string | string[]> = {};
    for (const [name, values] of Object.entries(req.headersDistinct)) {
      if (values === undefined || HOP_BY_HOP.has(name)) continue;
      const out: string[] = [];
      for (const value of values) {
        const swapped = swapDecoys(bindings, name, value, target);
        if (!swapped.ok) {
          return refuse(res, 403, `a sign-in may not be sent to ${target} in ${name}`);
        }
        out.push(swapped.value);
      }
      headers[name] = out.length === 1 ? out[0]! : out;
    }
    headers.host = target;
    headers["accept-encoding"] = "identity";
    if (req.headers["content-length"] !== undefined) {
      headers["content-length"] = req.headers["content-length"];
    }

    let addresses: ReadonlyArray<{ readonly address: string; readonly family: number }>;
    try {
      addresses = await resolve(target);
    } catch {
      return refuse(res, 502, `${target} did not resolve`);
    }
    if (addresses.length === 0 || addresses.some((entry) => isDeniedAddress(entry.address))) {
      return refuse(res, 403, `${target} resolves to an address that is not reachable`);
    }
    const vetted = addresses[0]!;

    const redactor = new SecretRedactor(bindings.map((binding) => binding.realValue));
    const onResponse = (upstream: NodeHttp.IncomingMessage): void => {
      const outHeaders: Record<string, string | string[]> = {};
      for (const [name, values] of Object.entries(upstream.headersDistinct)) {
        if (values === undefined || HOP_BY_HOP.has(name)) continue;
        const redacted = values.map((value) => redactor.redactText(value));
        outHeaders[name] = redacted.length === 1 ? redacted[0]! : redacted;
      }
      res.writeHead(upstream.statusCode ?? 502, outHeaders);
      upstream.on("data", (chunk: Buffer) => {
        const out = redactor.push(chunk);
        if (out.length > 0) res.write(out);
      });
      upstream.on("end", () => res.end(redactor.end()));
      upstream.on("error", () => res.destroy());
    };

    const upstreamReq =
      options.testUpstreamPort !== undefined
        ? NodeHttp.request(
            {
              host: "127.0.0.1",
              port: options.testUpstreamPort,
              method: req.method,
              path: rest,
              headers,
            },
            onResponse,
          )
        : NodeHttps.request(
            {
              host: target,
              servername: target,
              port: 443,
              method: req.method,
              path: rest,
              headers,
              // Connect to the address checked above, never a second answer from DNS.
              lookup: (_hostname, _opts, callback) =>
                callback(null, [{ address: vetted.address, family: vetted.family }]),
            },
            onResponse,
          );
    upstreamReq.on("error", (err) => refuse(res, 502, `${target}: ${err.message}`));
    res.on("close", () => upstreamReq.destroy());
    req.pipe(upstreamReq);
  };

  const server = NodeHttp.createServer((req, res) => {
    handle(req, res).catch((err: unknown) =>
      refuse(res, 500, err instanceof Error ? err.message : String(err)),
    );
  });
  try {
    NodeFS.rmSync(options.socketPath, { force: true });
  } catch {
    // Nothing there.
  }
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(options.socketPath, () => {
      server.off("error", reject);
      resolveListen();
    });
  });
  NodeFS.chmodSync(options.socketPath, 0o600);

  let closed = false;
  return {
    socketPath: options.socketPath,
    close: async () => {
      if (closed) return;
      closed = true;
      bindings.length = 0;
      reachable.clear();
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      NodeFS.rmSync(options.socketPath, { force: true });
    },
  };
}
