// @effect-diagnostics nodeBuiltinImport:off -- standalone runner test outside Effect workspace.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  DECOY_PREFIX,
  SecretRedactor,
  isDeniedAddress,
  planCredentials,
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
  body: (port: number, seen: Seen[]) => Promise<void>,
): Promise<void> {
  const seen: Seen[] = [];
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await body(typeof address === "object" && address ? address.port : 0, seen);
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
      { socketPath, path, method: body ? "POST" : "GET", headers },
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
  },
  body: (
    proxy: CredentialProxy,
    decoys: Record<string, string>,
    refused: string[],
  ) => Promise<void>,
): Promise<void> {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-cred-"));
  const plan = planCredentials({ env, github: options.github ?? false, proxyPort: 47823 });
  if (plan === undefined) throw new Error("expected a credential plan");
  const refused: string[] = [];
  const proxy = await startCredentialProxy({
    socketPath: NodePath.join(dir, "cred.sock"),
    bindings: plan.bindings,
    resolve: options.resolve ?? PUBLIC_ADDRESS,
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

describe("ops/kin/agent credential proxy", () => {
  it("plans decoys and proxied base URLs, and withholds every raw secret", () => {
    const plan = planCredentials({
      env: {
        ANTHROPIC_API_KEY: REAL_KEY,
        CLAUDE_CODE_OAUTH_TOKEN: "oauth-real",
        OPENAI_API_KEY: "openai-real",
        GH_TOKEN: "gh-real",
        TZ: "UTC",
      },
      github: false,
      proxyPort: 47823,
    })!;
    expect(plan.childEnv.ANTHROPIC_API_KEY).toMatch(new RegExp(`^${DECOY_PREFIX}`));
    expect(plan.childEnv.CLAUDE_CODE_OAUTH_TOKEN).toMatch(new RegExp(`^${DECOY_PREFIX}`));
    expect(plan.childEnv.ANTHROPIC_API_KEY).not.toBe(plan.childEnv.CLAUDE_CODE_OAUTH_TOKEN);
    expect(plan.childEnv.ANTHROPIC_BASE_URL).toBe("http://127.0.0.1:47823/p/api.anthropic.com");
    expect(plan.childEnv.OPENAI_BASE_URL).toBe("http://127.0.0.1:47823/p/api.openai.com/v1");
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
    const openai = plan.bindings.find((binding) => binding.envKey === "OPENAI_API_KEY")!;
    expect(openai.allowedHosts.has("api.anthropic.com")).toBe(false);
    expect(openai.allowedHosts.has("api.openai.com")).toBe(true);

    expect(planCredentials({ env: { TZ: "UTC" }, github: false, proxyPort: 1 })).toBeUndefined();
  });

  it("adds a configured public base URL host and refuses private or plain-http ones", () => {
    const plan = planCredentials({
      env: {
        ANTHROPIC_API_KEY: REAL_KEY,
        ANTHROPIC_BASE_URL: "https://gateway.example.com/anthropic/",
      },
      github: false,
      proxyPort: 47823,
    })!;
    expect(plan.childEnv.ANTHROPIC_BASE_URL).toBe(
      "http://127.0.0.1:47823/p/gateway.example.com/anthropic",
    );
    expect(plan.bindings[0]!.allowedHosts.has("gateway.example.com")).toBe(true);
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
          github: false,
          proxyPort: 1,
        }),
      ).toThrow();
    }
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
  });

  it("redacts a real secret echoed in response headers and a body split across chunks", async () => {
    await withUpstream(
      (seen, res) => {
        const echoed = String(seen.headers["x-api-key"]);
        res.writeHead(200, { "x-echo": `key=${echoed}`, "content-type": "text/plain" });
        const half = Math.floor(echoed.length / 2);
        res.write(`before ${echoed.slice(0, half)}`);
        setImmediate(() => res.end(`${echoed.slice(half)} after`));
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

  it("removes its socket when the run ends", async () => {
    await withProxy({ ANTHROPIC_API_KEY: REAL_KEY }, { upstreamPort: 1 }, async (proxy) => {
      expect(NodeFS.statSync(proxy.socketPath).mode & 0o777).toBe(0o600);
      await proxy.close();
      expect(NodeFS.existsSync(proxy.socketPath)).toBe(false);
    });
  });

  it("holds back only a tail that could start a secret", () => {
    const redactor = new SecretRedactor(["abcdef"]);
    expect(redactor.push(Buffer.from("data: x\n\n")).toString()).toBe("data: x\n\n");
    expect(redactor.push(Buffer.from("123abc")).toString()).toBe("123");
    expect(redactor.push(Buffer.from("def456")).toString()).toBe("[redacted]456");
    expect(redactor.push(Buffer.from("ab")).toString()).toBe("");
    expect(redactor.end().toString()).toBe("ab");
  });
});
