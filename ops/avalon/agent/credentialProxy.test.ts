// oxlint-disable effecttsgo/node-builtin-import -- standalone runner test outside Effect workspace.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { describe, expect, it } from "vite-plus/test";

import type { AgentProviderId } from "./protocol.ts";
import {
  DECOY_PREFIX,
  SecretRedactor,
  credentialProxyPort,
  foreignSecretKeys,
  isDeniedAddress,
  isHostInterfaceAddress,
  pinnedLookup,
  planCredentials,
  responseDecoders,
  startCredentialProxy,
  type CredentialProxy,
  type ResolveHost,
} from "./credentialProxy.ts";

const REAL_KEY = "sk-ant-real-key-0123456789abcdef";
const PUBLIC_ADDRESS: ResolveHost = async () => [{ address: "93.184.215.14", family: 4 }];

interface Seen {
  readonly url: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: string;
}

async function withUpstream(
  reply: (seen: Seen, res: NodeHttp.ServerResponse) => void,
  body: (port: number, seen: Seen[], connections: () => number) => Promise<void>,
): Promise<void> {
  const seen: Seen[] = [];
  let connections = 0;
  const server = NodeHttp.createServer((req, res) => {
    let text = "";
    req.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
    });
    req.on("end", () => {
      const entry = { url: req.url ?? "", headers: req.headers, body: text };
      seen.push(entry);
      reply(entry, res);
    });
  });
  server.on("connection", () => {
    connections++;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await body(typeof address === "object" && address ? address.port : 0, seen, () => connections);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function socketRequest(
  socketPath: string,
  path: string,
  headers: NodeHttp.OutgoingHttpHeaders,
  body = "",
): Promise<{ status: number; headers: NodeHttp.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = NodeHttp.request(
      { socketPath, path, method: body ? "POST" : "GET", headers, agent: false },
      (res) => {
        let text = "";
        res.on("data", (chunk: Buffer) => {
          text += chunk.toString("utf8");
        });
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function withProxy(
  env: Record<string, string>,
  options: {
    readonly upstreamPort: number;
    readonly resolve?: ResolveHost;
    readonly github?: boolean;
    readonly provider?: AgentProviderId;
    readonly networkInterfaces?: () => ReturnType<typeof NodeOS.networkInterfaces>;
  },
  body: (
    proxy: CredentialProxy,
    decoys: Record<string, string>,
    refused: string[],
  ) => Promise<void>,
): Promise<void> {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-cred-"));
  const plan = planCredentials({
    env,
    provider: options.provider ?? "claude",
    github: options.github ?? false,
    proxyPort: 27823,
  });
  if (plan.bindings.length === 0) throw new Error("expected a credential plan");
  const refused: string[] = [];
  const proxy = await startCredentialProxy({
    socketDir: dir,
    bindings: plan.bindings,
    resolve: options.resolve ?? PUBLIC_ADDRESS,
    networkInterfaces: options.networkInterfaces ?? (() => ({})),
    hostNames: new Set(),
    testUpstreamPort: options.upstreamPort,
    onRefused: (reason) => refused.push(reason),
  });
  try {
    await body(proxy, plan.childEnv as Record<string, string>, refused);
  } finally {
    await proxy.close();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}

describe("ops/avalon/agent credential proxy", () => {
  it("plans decoys and proxied base URLs, and withholds every raw secret", () => {
    const env = {
      ANTHROPIC_API_KEY: REAL_KEY,
      CLAUDE_CODE_OAUTH_TOKEN: "oauth-real",
      OPENAI_API_KEY: "openai-real",
      OPENCODE_API_KEY: "zen-real",
      GEMINI_API_KEY: "gemini-real",
      OPENAI_BASE_URL: "https://gateway.example.com/v1",
      GH_TOKEN: "gh-real",
      TZ: "UTC",
    };
    const plan = planCredentials({ env, provider: "claude", github: false, proxyPort: 27823 });
    expect(plan.childEnv.ANTHROPIC_API_KEY).toMatch(new RegExp(`^${DECOY_PREFIX}`));
    expect(plan.childEnv.CLAUDE_CODE_OAUTH_TOKEN).toMatch(new RegExp(`^${DECOY_PREFIX}`));
    expect(plan.childEnv.ANTHROPIC_API_KEY).not.toBe(plan.childEnv.CLAUDE_CODE_OAUTH_TOKEN);
    expect(plan.childEnv.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:27823/p/api.anthropic.com");
    // A Claude run holds no OpenAI sign-in at all, not even a decoy.
    expect(plan.childEnv.OPENAI_API_KEY).toBeUndefined();
    expect(plan.childEnv.OPENAI_BASE_URL).toBeUndefined();
    expect(plan.withheldKeys.has("OPENAI_BASE_URL")).toBe(true);
    expect(plan.bindings.map((binding) => binding.envKey).sort()).toEqual([
      "ANTHROPIC_API_KEY",
      "CLAUDE_CODE_OAUTH_TOKEN",
    ]);
    // A GitHub token is never passed on unless asked for.
    expect(plan.childEnv.GH_TOKEN).toBeUndefined();
    expect(plan.withheldKeys.has("GH_TOKEN")).toBe(true);
    for (const key of ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY"]) {
      expect(plan.withheldKeys.has(key)).toBe(true);
    }
    expect(JSON.stringify(plan.childEnv)).not.toContain(REAL_KEY);
    expect(JSON.stringify(plan.childEnv)).not.toContain("openai-real");
    expect(plan.withheldKeys.has("TZ")).toBe(false);

    const claude = plan.bindings.find((binding) => binding.envKey === "ANTHROPIC_API_KEY")!;
    expect([...claude.allowedHosts].sort()).toEqual(
      ["api.anthropic.com", "claude.ai", "platform.claude.com"].sort(),
    );

    const codex = planCredentials({ env, provider: "codex", github: false, proxyPort: 27823 });
    expect(codex.bindings.map((binding) => binding.envKey)).toEqual(["OPENAI_API_KEY"]);
    expect([...codex.bindings[0]!.allowedHosts]).toEqual(["gateway.example.com"]);
    expect(codex.childEnv.ANTHROPIC_API_KEY).toBeUndefined();
    expect(codex.withheldKeys.has("ANTHROPIC_API_KEY")).toBe(true);

    for (const [provider, key, header] of [
      ["antigravity", "GEMINI_API_KEY", "x-goog-api-key"],
      ["opencode", "OPENCODE_API_KEY", "authorization"],
    ] as const) {
      const account = planCredentials({ env, provider, github: false, proxyPort: 27823 });
      expect(account.bindings.map((binding) => binding.envKey)).toEqual([key]);
      expect(account.bindings[0]?.headerNames.has(header)).toBe(true);
      expect(account.childEnv[key]).not.toBe(env[key]);
    }

    const none = planCredentials({ env, provider: "none", github: false, proxyPort: 27823 });
    expect(none.bindings).toHaveLength(0);
    expect(none.childEnv).toEqual({});
    for (const key of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GH_TOKEN", "OPENAI_BASE_URL"]) {
      expect(none.withheldKeys.has(key)).toBe(true);
    }
    expect(none.withheldKeys.has("TZ")).toBe(false);

    // Without a proxy (macOS) the run's own provider's keys pass in; others never do.
    const foreign = foreignSecretKeys("claude", true);
    expect(foreign.has("OPENAI_API_KEY")).toBe(true);
    expect(foreign.has("ANTHROPIC_API_KEY")).toBe(false);
    expect(foreign.has("GH_TOKEN")).toBe(false);
    expect(foreignSecretKeys("claude", false).has("GH_TOKEN")).toBe(true);

    expect(
      planCredentials({ env: { TZ: "UTC" }, provider: "claude", github: false, proxyPort: 1 })
        .bindings,
    ).toHaveLength(0);
    expect(credentialProxyPort(3773)).toBe(27823);
    expect(credentialProxyPort(27823)).toBe(27824);
  });

  it("keeps a key to a configured public base URL host alone, and refuses private ones", () => {
    const plan = planCredentials({
      env: {
        ANTHROPIC_API_KEY: REAL_KEY,
        ANTHROPIC_BASE_URL: "https://gateway.example.com/anthropic/",
      },
      provider: "claude",
      github: false,
      proxyPort: 27823,
    });
    expect(plan.childEnv.ANTHROPIC_BASE_URL).toBe(
      "http://127.0.0.1:27823/p/gateway.example.com/anthropic",
    );
    expect([...plan.bindings[0]!.allowedHosts]).toEqual(["gateway.example.com"]);
    for (const bad of [
      "http://gateway.example.com",
      "https://10.0.0.5",
      "https://localhost",
      "https://user:pw@gateway.example.com",
      "https://gateway.example.com:8443",
      "https://intranet",
    ]) {
      expect(() =>
        planCredentials({
          env: { ANTHROPIC_API_KEY: REAL_KEY, ANTHROPIC_BASE_URL: bad },
          provider: "claude",
          github: false,
          proxyPort: 1,
        }),
      ).toThrow();
    }
  });

  it("routes OpenCode's default Zen endpoint through the proxy with only a decoy in the child", () => {
    const { childEnv, bindings } = planCredentials({
      provider: "opencode",
      github: false,
      proxyPort: 27823,
      env: { OPENCODE_API_KEY: REAL_KEY },
    });
    expect(childEnv.OPENCODE_BASE_URL).toBe("http://127.0.0.1:27823/p/opencode.ai/zen/v1");
    expect(childEnv.OPENCODE_API_KEY).toBe(bindings[0]?.decoy);
    expect(JSON.stringify(childEnv)).not.toContain(REAL_KEY);
  });

  it("puts the real secret on the wire only to an allowed host", async () => {
    await withUpstream(
      (_seen, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      },
      async (upstreamPort, seen) => {
        await withProxy(
          { ANTHROPIC_API_KEY: REAL_KEY },
          { upstreamPort },
          async (proxy, decoys) => {
            const res = await socketRequest(
              proxy.socketPath,
              "/p/api.anthropic.com/v1/messages?beta=true",
              { "x-api-key": decoys.ANTHROPIC_API_KEY!, "content-type": "application/json" },
              '{"model":"m"}',
            );
            expect(res.status).toBe(200);
            expect(res.body).toBe('{"ok":true}');
            expect(seen).toHaveLength(1);
            expect(seen[0]!.url).toBe("/v1/messages?beta=true");
            expect(seen[0]!.headers["x-api-key"]).toBe(REAL_KEY);
            expect(seen[0]!.headers.host).toBe("api.anthropic.com");
            expect(seen[0]!.body).toBe('{"model":"m"}');
          },
        );
      },
    );
  });

  it("refuses a decoy sent to any other host, and never sends the real secret there", async () => {
    await withUpstream(
      (_seen, res) => res.end("should not be reached"),
      async (upstreamPort, seen) => {
        await withProxy(
          { ANTHROPIC_API_KEY: REAL_KEY, GH_TOKEN: "gh-real-token-value" },
          { upstreamPort, github: true },
          async (proxy, decoys, refused) => {
            // A sign-in host of another binding: the Anthropic decoy may not go to GitHub.
            const toGithub = await socketRequest(proxy.socketPath, "/p/api.github.com/user", {
              authorization: `Bearer ${decoys.ANTHROPIC_API_KEY}`,
            });
            expect(toGithub.status).toBe(403);
            // A host no sign-in belongs to is not reachable through the proxy at all.
            const toEvil = await socketRequest(proxy.socketPath, "/p/evil.example.com/steal", {
              "x-api-key": decoys.ANTHROPIC_API_KEY!,
            });
            expect(toEvil.status).toBe(403);
            // The right host, but the decoy in a header it doesn't sign in with.
            const wrongHeader = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/v1", {
              "x-forward-to": decoys.ANTHROPIC_API_KEY!,
            });
            expect(wrongHeader.status).toBe(403);
            for (const local of ["localhost", "127.0.0.1", "169.254.169.254"]) {
              const res = await socketRequest(proxy.socketPath, `/p/${local}/`, {});
              expect(res.status).toBeGreaterThanOrEqual(400);
            }
            expect(seen).toHaveLength(0);
            expect(refused.length).toBeGreaterThan(0);
          },
        );
      },
    );
  });

  it("refuses an allowed host that resolves to a private, loopback or metadata address", async () => {
    for (const address of [
      "10.1.2.3",
      "127.0.0.1",
      "169.254.169.254",
      "::1",
      "::ffff:192.168.1.1",
    ]) {
      await withUpstream(
        (_seen, res) => res.end("no"),
        async (upstreamPort, seen) => {
          await withProxy(
            { ANTHROPIC_API_KEY: REAL_KEY },
            {
              upstreamPort,
              resolve: async () => [{ address, family: address.includes(":") ? 6 : 4 }],
            },
            async (proxy, decoys) => {
              const res = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/v1", {
                "x-api-key": decoys.ANTHROPIC_API_KEY!,
              });
              expect(res.status, address).toBe(403);
              expect(seen).toHaveLength(0);
            },
          );
        },
      );
    }
    expect(isDeniedAddress("93.184.215.14")).toBe(false);
    expect(isDeniedAddress("2606:4700::1111")).toBe(false);
    expect(isDeniedAddress("100.64.0.1")).toBe(true);
    expect(isDeniedAddress("fd00::1")).toBe(true);
    for (const address of [
      "::a00:1",
      "::ffff:0:a00:1",
      "2002:a00:1::1",
      "2001:10::1",
      "2001:20::1",
    ]) {
      expect(isDeniedAddress(address), address).toBe(true);
    }
  });

  it("refuses a name that resolves to one of this machine's own addresses", async () => {
    const interfaces = (): ReturnType<typeof NodeOS.networkInterfaces> => ({
      eth0: [
        {
          address: "93.184.215.14",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: "93.184.215.14/24",
        },
      ],
    });
    expect(isHostInterfaceAddress("93.184.215.14", interfaces())).toBe(true);
    expect(isHostInterfaceAddress("93.184.215.15", interfaces())).toBe(false);
    await withUpstream(
      (_seen, res) => res.end("no"),
      async (upstreamPort, seen) => {
        await withProxy(
          { ANTHROPIC_API_KEY: REAL_KEY },
          { upstreamPort, networkInterfaces: interfaces },
          async (proxy, decoys) => {
            const res = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/v1", {
              "x-api-key": decoys.ANTHROPIC_API_KEY!,
            });
            expect(res.status).toBe(403);
            expect(seen).toHaveLength(0);
          },
        );
      },
    );
  });

  it("pins every vetted address, and answers a single-address lookup with one", () => {
    const lookup = pinnedLookup([
      { address: "2606:4700::1111", family: 6 },
      { address: "93.184.215.14", family: 4 },
    ]);
    const calls: unknown[][] = [];
    lookup("api.anthropic.com", { all: true }, (...args: unknown[]) => calls.push(args));
    lookup("api.anthropic.com", {}, (...args: unknown[]) => calls.push(args));
    expect(calls[0]).toEqual([
      null,
      [
        { address: "2606:4700::1111", family: 6 },
        { address: "93.184.215.14", family: 4 },
      ],
    ]);
    expect(calls[1]).toEqual([null, "2606:4700::1111", 6]);
  });

  it("redacts a real secret echoed in response headers and a body split across chunks", async () => {
    await withUpstream(
      (seen, res) => {
        const echoed = String(seen.headers["x-api-key"]);
        res.writeHead(200, { "x-echo": `key=${echoed}`, "content-type": "text/plain" });
        const half = Math.floor(echoed.length / 2);
        res.write(`before ${echoed.slice(0, half)}`, () => res.end(`${echoed.slice(half)} after`));
      },
      async (upstreamPort, seen) => {
        await withProxy(
          { ANTHROPIC_API_KEY: REAL_KEY },
          { upstreamPort },
          async (proxy, decoys) => {
            const res = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/v1", {
              "x-api-key": decoys.ANTHROPIC_API_KEY!,
            });
            expect(seen[0]!.headers["x-api-key"]).toBe(REAL_KEY);
            expect(res.status).toBe(200);
            expect(res.headers["x-echo"]).toBe("key=[redacted]");
            expect(res.body).toBe("before [redacted] after");
            expect(JSON.stringify(res)).not.toContain(REAL_KEY);
          },
        );
      },
    );
  });

  it("swaps a GitHub decoy inside git's Basic sign-in only for GitHub's hosts", async () => {
    await withUpstream(
      (_seen, res) => res.end("ok"),
      async (upstreamPort, seen) => {
        await withProxy(
          { GH_TOKEN: "gh-real-token-value" },
          { upstreamPort, github: true },
          async (proxy, decoys) => {
            const basic = Buffer.from(`x-access-token:${decoys.GH_TOKEN}`).toString("base64");
            const res = await socketRequest(proxy.socketPath, "/p/github.com/o/r.git/info/refs", {
              authorization: `Basic ${basic}`,
            });
            expect(res.status).toBe(200);
            const sent = String(seen[0]!.headers.authorization);
            expect(Buffer.from(sent.slice("Basic ".length), "base64").toString()).toBe(
              "x-access-token:gh-real-token-value",
            );
            expect(decoys.GIT_CONFIG_VALUE_0).toBe("https://github.com/");
          },
        );
      },
    );
  });

  it("listens inside a private folder and removes it when the run ends", async () => {
    await withProxy({ ANTHROPIC_API_KEY: REAL_KEY }, { upstreamPort: 1 }, async (proxy) => {
      expect(NodeFS.statSync(proxy.socketPath).mode & 0o777).toBe(0o600);
      expect(NodeFS.statSync(NodePath.dirname(proxy.socketPath)).mode & 0o777).toBe(0o700);
      await proxy.close();
      expect(NodeFS.existsSync(NodePath.dirname(proxy.socketPath))).toBe(false);
    });
  });

  it("holds back only a tail that could start a secret", () => {
    const redactor = new SecretRedactor(["abcdef"]);
    expect(redactor.push(Buffer.from("data: x\n\n")).toString()).toBe("data: x\n\n");
    expect(redactor.push(Buffer.from("123abc")).toString()).toBe("123");
    expect(redactor.push(Buffer.from("def456")).toString()).toBe("[redacted]456");
    expect(redactor.push(Buffer.from("ab")).toString()).toBe("");
    expect(redactor.end().toString()).toBe("ab");

    // The longer secret wins even when the shorter one is listed first.
    const nested = new SecretRedactor(["abc", "abcdef"]);
    expect(nested.redactText("x abcdef y abc")).toBe("x [redacted] y [redacted]");
  });

  it("decodes only encodings it can read", () => {
    expect(responseDecoders(undefined)).toEqual([]);
    expect(responseDecoders("identity")).toEqual([]);
    expect(responseDecoders("gzip")).toHaveLength(1);
    expect(responseDecoders("deflate, br")).toHaveLength(2);
    expect(responseDecoders("zstd")).toBeUndefined();
    expect(responseDecoders("gzip, compress")).toBeUndefined();
  });

  it("redacts a secret echoed inside a gzip, deflate or brotli body, and refuses others", async () => {
    const encoders: Record<string, (input: Buffer) => Buffer> = {
      gzip: (input) => NodeZlib.gzipSync(input),
      deflate: (input) => NodeZlib.deflateSync(input),
      br: (input) => NodeZlib.brotliCompressSync(input),
    };
    for (const [encoding, encode] of Object.entries(encoders)) {
      await withUpstream(
        (seen, res) => {
          res.writeHead(200, { "content-encoding": encoding, "content-type": "text/plain" });
          res.end(encode(Buffer.from(`echo ${String(seen.headers["x-api-key"])} done`)));
        },
        async (upstreamPort) => {
          await withProxy(
            { ANTHROPIC_API_KEY: REAL_KEY },
            { upstreamPort },
            async (proxy, decoys) => {
              const res = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/v1", {
                "x-api-key": decoys.ANTHROPIC_API_KEY!,
              });
              expect(res.status, encoding).toBe(200);
              expect(res.headers["content-encoding"]).toBeUndefined();
              expect(res.body).toBe("echo [redacted] done");
            },
          );
        },
      );
    }
    await withUpstream(
      (seen, res) => {
        res.writeHead(200, { "content-encoding": "zstd" });
        res.end(`raw ${String(seen.headers["x-api-key"])}`);
      },
      async (upstreamPort) => {
        await withProxy(
          { ANTHROPIC_API_KEY: REAL_KEY },
          { upstreamPort },
          async (proxy, decoys) => {
            const res = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/v1", {
              "x-api-key": decoys.ANTHROPIC_API_KEY!,
            });
            expect(res.status).toBe(502);
            expect(res.body).not.toContain(REAL_KEY);
          },
        );
      },
    );
  });

  it("opens Basic only in authorization, only for GitHub tokens, and redacts what it sent", async () => {
    const realGh = "gh/real+token=value";
    await withUpstream(
      (seen, res) => {
        res.end(
          `auth=${String(seen.headers.authorization)} url=${encodeURIComponent(realGh)} raw=${realGh}`,
        );
      },
      async (upstreamPort, seen) => {
        await withProxy(
          { GH_TOKEN: realGh, ANTHROPIC_AUTH_TOKEN: "anthropic-auth-real" },
          { upstreamPort, github: true },
          async (proxy, decoys) => {
            const basic = Buffer.from(`x-access-token:${decoys.GH_TOKEN}`).toString("base64");
            const res = await socketRequest(proxy.socketPath, "/p/github.com/o/r.git/info/refs", {
              authorization: `Basic ${basic}`,
            });
            expect(res.status).toBe(200);
            const sentBasic = String(seen[0]!.headers.authorization).slice("Basic ".length);
            expect(res.body).toBe("auth=Basic [redacted] url=[redacted] raw=[redacted]");
            expect(res.body).not.toContain(sentBasic);

            // An Anthropic decoy may not ride inside Basic, even to Anthropic's own host.
            const anthropicBasic = Buffer.from(`u:${decoys.ANTHROPIC_AUTH_TOKEN}`).toString(
              "base64",
            );
            const inBasic = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/v1", {
              authorization: `Basic ${anthropicBasic}`,
            });
            expect(inBasic.status).toBe(403);
            // Basic is not opened in any other header: the decoy goes out still a decoy.
            const otherHeader = await socketRequest(proxy.socketPath, "/p/github.com/x", {
              "x-other": `Basic ${basic}`,
            });
            expect(otherHeader.status).toBe(200);
            expect(seen.at(-1)!.headers["x-other"]).toBe(`Basic ${basic}`);
            expect(seen).toHaveLength(2);
          },
        );
      },
    );
  });

  it("refuses a malformed host with 400 and never echoes an internal error", async () => {
    await withUpstream(
      (_seen, res) => res.end("no"),
      async (upstreamPort, seen) => {
        await withProxy({ ANTHROPIC_API_KEY: REAL_KEY }, { upstreamPort }, async (proxy) => {
          const res = await socketRequest(proxy.socketPath, "/p/api.anthropic%ZZ.com/v1", {});
          expect(res.status).toBe(400);
        });
        await withProxy(
          { ANTHROPIC_API_KEY: REAL_KEY },
          {
            upstreamPort,
            networkInterfaces: () => {
              throw new Error(`boom ${REAL_KEY}`);
            },
          },
          async (proxy, decoys, refused) => {
            const res = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/v1", {
              "x-api-key": decoys.ANTHROPIC_API_KEY!,
            });
            expect(res.status).toBe(500);
            expect(res.body).not.toContain(REAL_KEY);
            expect(refused.join("\n")).not.toContain(REAL_KEY);
          },
        );
        expect(seen).toHaveLength(0);
      },
    );
  });

  it("never calls upstream once the run ended while the name resolved", async () => {
    await withUpstream(
      (_seen, res) => res.end("no"),
      async (upstreamPort, seen, connections) => {
        let release!: () => void;
        const resolving = new Promise<void>((resolve) => {
          release = resolve;
        });
        let asked!: () => void;
        const wasAsked = new Promise<void>((resolve) => {
          asked = resolve;
        });
        await withProxy(
          { ANTHROPIC_API_KEY: REAL_KEY },
          {
            upstreamPort,
            resolve: async (host) => {
              asked();
              await resolving;
              return PUBLIC_ADDRESS(host);
            },
          },
          async (proxy, decoys) => {
            const req = NodeHttp.request({
              socketPath: proxy.socketPath,
              path: "/p/api.anthropic.com/v1",
              headers: { "x-api-key": decoys.ANTHROPIC_API_KEY! },
              agent: false,
            });
            req.on("error", () => {});
            req.end();
            await wasAsked;
            await proxy.close();
            release();
            await resolving;
            // Had the proxy gone on, its connection would be accepted before this one.
            await new Promise<void>((resolve, reject) => {
              NodeHttp.get(
                { host: "127.0.0.1", port: upstreamPort, path: "/probe", agent: false },
                (res) => res.resume().on("end", resolve),
              ).on("error", reject);
            });
            expect(connections()).toBe(1);
          },
        );
        expect(seen.map((entry) => entry.url)).toEqual(["/probe"]);
      },
    );
  });

  it("streams a large body with backpressure, survives a caller hanging up, and reuses sockets", async () => {
    const chunk = "x".repeat(64 * 1024 - REAL_KEY.length);
    await withUpstream(
      (seen, res) => {
        if (seen.url === "/big") {
          res.writeHead(200, { "content-type": "text/plain" });
          let left = 64;
          const writeMore = (): void => {
            while (left > 0) {
              left--;
              const more = res.write(`${chunk}${String(seen.headers["x-api-key"])}`);
              if (!more) {
                res.once("drain", writeMore);
                return;
              }
            }
            res.end();
          };
          writeMore();
          return;
        }
        if (seen.url === "/forever") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write("data: first\n\n");
          return;
        }
        res.end("small");
      },
      async (upstreamPort, _seen, connections) => {
        await withProxy(
          { ANTHROPIC_API_KEY: REAL_KEY },
          { upstreamPort },
          async (proxy, decoys) => {
            const headers = { "x-api-key": decoys.ANTHROPIC_API_KEY! };
            const big = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/big", headers);
            expect(big.status).toBe(200);
            expect(big.body.length).toBe(64 * (chunk.length + "[redacted]".length));
            expect(big.body).not.toContain(REAL_KEY);

            // Event streams reach the caller before the upstream answer ends; then it hangs up.
            await new Promise<void>((resolve) => {
              const req = NodeHttp.request(
                {
                  socketPath: proxy.socketPath,
                  path: "/p/api.anthropic.com/forever",
                  headers,
                  agent: false,
                },
                (res) => {
                  res.once("data", (data: Buffer) => {
                    expect(data.toString()).toBe("data: first\n\n");
                    req.destroy();
                    resolve();
                  });
                },
              );
              req.on("error", () => {});
              req.end();
            });

            const before = connections();
            const first = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/a", headers);
            const second = await socketRequest(proxy.socketPath, "/p/api.anthropic.com/b", headers);
            expect([first.body, second.body]).toEqual(["small", "small"]);
            // Finished answers leave their upstream socket open for the next request.
            expect(connections() - before).toBeLessThanOrEqual(1);
          },
        );
      },
    );
  });

  it("refuses prototype keys and deeply stacked encodings in Content-Encoding", () => {
    expect(responseDecoders("__proto__")).toBeUndefined();
    expect(responseDecoders("constructor")).toBeUndefined();
    expect(responseDecoders("toString")).toBeUndefined();
    expect(responseDecoders("gzip, gzip, gzip, gzip")).toBeUndefined();
    expect(responseDecoders("gzip, br")?.length).toBe(2);
  });
});
