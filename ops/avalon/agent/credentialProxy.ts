// oxlint-disable effecttsgo/node-builtin-import -- standalone runner outside Effect runtime.
// Host-side credential proxy: the sandboxed agent holds only per-run decoys, and the real sign-in
// is put on the wire here, for the hosts that sign-in belongs to, and nowhere else.
import * as NodeCrypto from "node:crypto";
import * as NodeDns from "node:dns";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import * as NodeZlib from "node:zlib";

import {
  DENIED_RESOLVED_ADDRESSES,
  classifyHost,
  decide,
  hostNamesForMachine,
} from "./internetRule.ts";
import type { AgentProviderId } from "./protocol.ts";
import { PROVIDER_SECRETS } from "./providers.ts";

export const DECOY_PREFIX = "avalon-decoy-";
export const GITHUB_HOSTS: ReadonlyArray<string> = ["github.com", "api.github.com"];
export const GITHUB_SECRET_KEYS: ReadonlyArray<string> = ["GH_TOKEN", "GITHUB_TOKEN"];
const REDACTED = "[redacted]";
/**
 * Where the proxy listens on the sandbox's own loopback; that loopback is private to the run.
 * Below Linux's default ephemeral range (32768-60999), so no outgoing connection takes it first.
 */
const DEFAULT_PROXY_PORT = 27_823;

export interface SecretBinding {
  readonly envKey: string;
  readonly decoy: string;
  readonly realValue: string;
  readonly allowedHosts: ReadonlySet<string>;
  readonly headerNames: ReadonlySet<string>;
  /** git signs in with Basic user:password; only GitHub tokens may be found inside one. */
  readonly basicAuth: boolean;
}

export interface CredentialPlan {
  /** Empty when the request carries no secret the proxy handles: then no proxy is started. */
  readonly bindings: ReadonlyArray<SecretBinding>;
  /** What the child gets in place of the request's own values: decoys and rewritten base URLs. */
  readonly childEnv: Readonly<Record<string, string>>;
  /** Request keys left out of the child's environment. */
  readonly withheldKeys: ReadonlySet<string>;
}

/**
 * Sign-in keys a run of `provider` must never hold, even as a decoy: other providers' keys, and
 * GitHub's unless the request asks for them. Used as is where there is no proxy (macOS).
 */
export function foreignSecretKeys(provider: AgentProviderId, github: boolean): Set<string> {
  const keys = new Set<string>(github ? [] : GITHUB_SECRET_KEYS);
  for (const family of PROVIDER_SECRETS) {
    if (family.provider === provider) continue;
    for (const key of Object.keys(family.keys)) keys.add(key);
    keys.add(family.baseUrlKey);
  }
  return keys;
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
 * Decides which request env values become decoys. Only the run's own provider's sign-ins are
 * bound; every other provider's are withheld. GitHub tokens are proxied only when asked.
 */
export function planCredentials(input: {
  readonly env: Readonly<Record<string, string>>;
  readonly provider: AgentProviderId;
  readonly github: boolean;
  readonly proxyPort: number;
}): CredentialPlan {
  const bindings: SecretBinding[] = [];
  const childEnv: Record<string, string> = {};
  const withheld = new Set<string>(GITHUB_SECRET_KEYS);
  const proxyOrigin = `http://127.0.0.1:${input.proxyPort}`;

  for (const family of PROVIDER_SECRETS) {
    const present = Object.keys(family.keys).filter((key) => (input.env[key] ?? "") !== "");
    for (const key of Object.keys(family.keys)) withheld.add(key);
    const own = family.provider === input.provider;
    if (!own) withheld.add(family.baseUrlKey);
    if (!own || present.length === 0) continue;
    withheld.add(family.baseUrlKey);
    const configured = input.env[family.baseUrlKey];
    const custom = configured !== undefined && configured !== "";
    const upstream = parseUpstreamBaseUrl(
      family.baseUrlKey,
      custom ? configured : family.defaultBaseUrl,
    );
    // A configured gateway gets the key, and the vendor's own hosts no longer do.
    const allowedHosts = new Set(custom ? [upstream.host] : [...family.hosts, upstream.host]);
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
        basicAuth: false,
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
        basicAuth: true,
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

  return { bindings, childEnv, withheldKeys: withheld };
}

const ALWAYS_DENIED = [
  "0.0.0.0/8",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "255.255.255.255/32",
  // IPv4-compatible and IPv4-translated (SIIT) forms, which carry an IPv4 address inside.
  "::/96",
  "::1/128",
  "::ffff:0:0:0/96",
  // 6to4, ORCHIDv1 and ORCHIDv2.
  "2002::/16",
  "2001:10::/28",
  "2001:20::/28",
  "2001::/32",
  "fe80::/10",
  "ff00::/8",
  "64:ff9b::/96",
  "64:ff9b:1::/48",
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

/** Any address on this machine's own interfaces, which a public name must never resolve to. */
export function isHostInterfaceAddress(
  address: string,
  interfaces: ReturnType<typeof NodeOS.networkInterfaces>,
): boolean {
  const family = NodeNet.isIP(address);
  if (family === 0) return true;
  const own = new NodeNet.BlockList();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      own.addAddress(entry.address, entry.family === "IPv6" ? "ipv6" : "ipv4");
    }
  }
  return own.check(address, family === 6 ? "ipv6" : "ipv4");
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
    // Longest first, so a secret inside a longer one never leaves the rest of the longer one.
    this.secrets = [...new Set(secrets)]
      .filter((secret) => secret.length > 0)
      .map((secret) => Buffer.from(secret, "utf8").toString("latin1"))
      .sort((a, b) => b.length - a.length);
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

class RedactStream extends NodeStream.Transform {
  private readonly redactor: SecretRedactor;

  constructor(redactor: SecretRedactor) {
    super();
    this.redactor = redactor;
  }

  override _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: NodeStream.TransformCallback,
  ): void {
    const out = this.redactor.push(chunk);
    callback(null, out.length > 0 ? out : undefined);
  }

  override _flush(callback: NodeStream.TransformCallback): void {
    const rest = this.redactor.end();
    callback(null, rest.length > 0 ? rest : undefined);
  }
}

const MAX_CONTENT_CODINGS = 3;

const DECODERS: ReadonlyMap<string, () => NodeStream.Transform> = new Map([
  ["gzip", () => NodeZlib.createGunzip()],
  ["x-gzip", () => NodeZlib.createGunzip()],
  ["deflate", () => NodeZlib.createInflate()],
  ["br", () => NodeZlib.createBrotliDecompress()],
]);

/**
 * The decoders that undo a response's content-encoding, in the order to apply them, so the
 * redactor sees plain bytes. Undefined for an encoding it can't read.
 */
export function responseDecoders(
  contentEncoding: string | undefined,
): Array<() => NodeStream.Transform> | undefined {
  const codings = (contentEncoding ?? "")
    .split(",")
    .map((coding) => coding.trim().toLowerCase())
    .filter((coding) => coding !== "" && coding !== "identity");
  if (codings.length > MAX_CONTENT_CODINGS) return undefined;
  const decoders: Array<() => NodeStream.Transform> = [];
  for (const coding of codings.reverse()) {
    const decoder = DECODERS.get(coding);
    if (decoder === undefined) return undefined;
    decoders.push(decoder);
  }
  return decoders;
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
  /** The proxy makes its own 0700 folder here and listens on a socket inside it. */
  readonly socketDir: string;
  readonly bindings: ReadonlyArray<SecretBinding>;
  readonly resolve?: ResolveHost | undefined;
  readonly networkInterfaces?: (() => ReturnType<typeof NodeOS.networkInterfaces>) | undefined;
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

type SwapResult =
  | {
      readonly ok: true;
      readonly value: string;
      /** Encoded forms of real secrets this value now carries, for the response redactor. */
      readonly wire: ReadonlyArray<string>;
    }
  | { readonly ok: false };

function swapDecoys(
  bindings: ReadonlyArray<SecretBinding>,
  headerName: string,
  value: string,
  host: string,
): SwapResult {
  const swapIn = (text: string, inBasic: boolean): SwapResult => {
    let out = text;
    for (const binding of bindings) {
      if (!out.includes(binding.decoy)) continue;
      if (
        !binding.allowedHosts.has(host) ||
        !binding.headerNames.has(headerName) ||
        (inBasic && !binding.basicAuth)
      ) {
        return { ok: false };
      }
      out = out.split(binding.decoy).join(binding.realValue);
    }
    return { ok: true, value: out, wire: [] };
  };
  // git signs in with Basic: a GitHub decoy sits inside the base64 user:password pair.
  const basic =
    headerName === "authorization" ? /^basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(value) : null;
  if (basic) {
    const decoded = Buffer.from(basic[1]!, "base64").toString("utf8");
    if (bindings.some((binding) => decoded.includes(binding.decoy))) {
      const swapped = swapIn(decoded, true);
      if (!swapped.ok) return swapped;
      const encoded = Buffer.from(swapped.value, "utf8").toString("base64");
      return { ok: true, value: `Basic ${encoded}`, wire: [encoded] };
    }
  }
  return swapIn(value, false);
}

/** Every form of a real secret that a response might echo back. */
function echoForms(realValue: string): string[] {
  const encoded = encodeURIComponent(realValue);
  return encoded === realValue ? [realValue] : [realValue, encoded];
}

type Resolved = ReadonlyArray<{ readonly address: string; readonly family: number }>;

/** Connects only to the addresses checked before the request, never a second answer from DNS. */
export function pinnedLookup(addresses: Resolved): NodeNet.LookupFunction {
  return (_hostname, opts, callback) => {
    if (opts.all === true) {
      callback(
        null,
        addresses.map((entry) => ({ address: entry.address, family: entry.family })),
      );
      return;
    }
    const first = addresses[0]!;
    callback(null, first.address, first.family);
  };
}

const NO_BODY_STATUS = new Set([204, 304]);

export async function startCredentialProxy(
  options: CredentialProxyOptions,
): Promise<CredentialProxy> {
  // Mutable copies, emptied on close so no secret outlives the run in this process's maps.
  const bindings: SecretBinding[] = [...options.bindings];
  const reachable = new Set(bindings.flatMap((binding) => [...binding.allowedHosts]));
  const resolve = options.resolve ?? defaultResolve;
  const hostNames = options.hostNames ?? hostNamesForMachine(NodeOS.hostname());
  const networkInterfaces = options.networkInterfaces ?? NodeOS.networkInterfaces;
  const httpsAgent = new NodeHttps.Agent({ keepAlive: true });
  const httpAgent = new NodeHttp.Agent({ keepAlive: true });
  let closed = false;

  const refuse = (res: NodeHttp.ServerResponse, status: number, reason: string): void => {
    options.onRefused?.(reason);
    if (res.headersSent || res.destroyed) {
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
    let upstreamReq: NodeHttp.ClientRequest | undefined;
    res.on("close", () => {
      // Only a response cut short abandons the upstream call; a finished one leaves its socket
      // to the agent for the next request.
      if (!res.writableEnded) upstreamReq?.destroy();
    });

    const match = /^\/p\/([^/?#]+)(.*)$/s.exec(req.url ?? "");
    const host = match ? classifyHost(match[1]!) : undefined;
    if (!match || host?.kind !== "domain") {
      return refuse(res, 400, "use /p/<host>/<path>");
    }
    const target = host.host;
    const verdict = decide({ host: target, port: 443 }, { hostNames });
    if (verdict !== true) return refuse(res, 403, `${target}: ${verdict.reason}`);
    if (!reachable.has(target)) return refuse(res, 403, `${target} is not a sign-in host`);
    const rest = match[2]!.startsWith("/") ? match[2]! : `/${match[2]!}`;

    const wireSecrets = bindings.flatMap((binding) => echoForms(binding.realValue));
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
        wireSecrets.push(...swapped.wire);
      }
      headers[name] = out.length === 1 ? out[0]! : out;
    }
    headers.host = target;
    headers["accept-encoding"] = "identity";
    if (req.headers["content-length"] !== undefined) {
      headers["content-length"] = req.headers["content-length"];
    }

    let addresses: Resolved;
    try {
      addresses = await resolve(target);
    } catch {
      return refuse(res, 502, `${target} did not resolve`);
    }
    // The run may have ended, or its caller hung up, while the name resolved.
    if (closed || req.destroyed || res.destroyed || req.socket.destroyed) {
      res.destroy();
      return;
    }
    const interfaces = networkInterfaces();
    if (
      addresses.length === 0 ||
      addresses.some(
        (entry) =>
          isDeniedAddress(entry.address) || isHostInterfaceAddress(entry.address, interfaces),
      )
    ) {
      return refuse(res, 403, `${target} resolves to an address that is not reachable`);
    }

    const redactor = new SecretRedactor(wireSecrets);
    const onResponse = (upstream: NodeHttp.IncomingMessage): void => {
      const status = upstream.statusCode ?? 502;
      const hasBody = req.method !== "HEAD" && !NO_BODY_STATUS.has(status);
      const encoding = upstream.headers["content-encoding"];
      const decoders = hasBody ? responseDecoders(encoding) : [];
      if (decoders === undefined) {
        upstream.destroy();
        return refuse(res, 502, `${target} answered in an encoding the proxy can't read`);
      }
      const outHeaders: Record<string, string | string[]> = {};
      for (const [name, values] of Object.entries(upstream.headersDistinct)) {
        if (values === undefined || HOP_BY_HOP.has(name)) continue;
        if (name === "content-encoding") continue;
        const redacted = values.map((value) => redactor.redactText(value));
        outHeaders[name] = redacted.length === 1 ? redacted[0]! : redacted;
      }
      res.writeHead(status, outHeaders);
      // Streamed answers (server-sent events) must reach the agent without waiting for a body.
      res.flushHeaders();
      NodeStream.pipeline(
        [upstream, ...decoders.map((make) => make()), new RedactStream(redactor), res],
        (err) => {
          if (err) res.destroy();
        },
      );
    };

    const request = {
      method: req.method,
      path: rest,
      headers,
    };
    upstreamReq =
      options.testUpstreamPort !== undefined
        ? NodeHttp.request(
            {
              ...request,
              host: "127.0.0.1",
              port: options.testUpstreamPort,
              agent: httpAgent,
            },
            onResponse,
          )
        : NodeHttps.request(
            {
              ...request,
              host: target,
              servername: target,
              port: 443,
              agent: httpsAgent,
              lookup: pinnedLookup(addresses),
            },
            onResponse,
          );
    const sent = upstreamReq;
    sent.on("error", (err: NodeJS.ErrnoException) =>
      refuse(res, 502, `${target}: ${err.code ?? "the connection failed"}`),
    );
    req.on("error", () => sent.destroy());
    req.pipe(sent);
  };

  // A private folder, so the socket is never reachable by anyone else even before its chmod.
  const socketDir = NodeFS.mkdtempSync(NodePath.join(options.socketDir, "cred-"));
  NodeFS.chmodSync(socketDir, 0o700);
  const socketPath = NodePath.join(socketDir, "cred.sock");
  const server = NodeHttp.createServer((req, res) => {
    // A caller that hangs up mid-request must never take the runner down with it.
    req.on("error", () => {});
    res.on("error", () => {});
    handle(req, res).catch((err: unknown) => {
      // Never echo the error itself: it may carry a request's headers.
      options.onRefused?.(`internal error (${err instanceof Error ? err.name : "unknown"})`);
      refuse(res, 500, "internal error");
    });
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.off("error", reject);
      resolveListen();
    });
  });
  NodeFS.chmodSync(socketPath, 0o600);

  return {
    socketPath,
    close: async () => {
      if (closed) return;
      closed = true;
      bindings.length = 0;
      reachable.clear();
      server.closeAllConnections();
      httpsAgent.destroy();
      httpAgent.destroy();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      NodeFS.rmSync(socketDir, { recursive: true, force: true });
    },
  };
}
