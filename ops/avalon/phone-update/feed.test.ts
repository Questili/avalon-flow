// oxlint-disable effecttsgo/node-builtin-import -- exercises the standalone tool with real files outside the workspace runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it, vi } from "vite-plus/test";

import { buildFeed } from "./feed.ts";

const url = "https://updates.example.test/manifest";
const commit = "0123456789abcdef0123456789abcdef01234567";
const config = {
  updates: {
    enabled: true,
    url,
    requestHeaders: { "expo-channel-name": "production" },
    codeSigningCertificate: "phone-update-certificate.cer",
    codeSigningMetadata: { keyid: "test-key", alg: "rsa-v1_5-sha256" },
  },
};

type Route = {
  src: string;
  dest?: string;
  status?: number;
  headers: Record<string, string>;
  has?: { type: string; key: string; value: string }[];
};

function replay(routes: Route[], path: string, request: Record<string, string> = {}) {
  for (const route of routes) {
    const src = new RegExp(route.src);
    if (
      src.test(path) &&
      (!route.has ||
        route.has.every(
          ({ type, key, value }) =>
            type === "header" && request[key] !== undefined && new RegExp(value).test(request[key]),
        ))
    ) {
      return {
        ...route,
        status: route.status ?? 200,
        file: route.dest === undefined ? undefined : path.replace(src, route.dest),
      };
    }
  }
  throw new Error("No Vercel route matched this request.");
}

function request(platform: string, runtime: string, channel?: string) {
  return {
    "expo-protocol-version": "1",
    "expo-platform": platform,
    "expo-runtime-version": runtime,
    ...(channel === undefined ? {} : { "expo-channel-name": channel }),
    "expo-expect-signature": 'sig, keyid="test-key", alg="rsa-v1_5-sha256"',
    accept: "multipart/mixed,application/expo+json,application/json",
  };
}

function parseMultipart(bytes: Buffer, contentType: string) {
  const boundary = /^multipart\/mixed; boundary=([\w-]+)$/.exec(contentType)?.[1];
  expect(boundary).toBeTruthy();
  const start = Buffer.from(`--${boundary}\r\n`);
  const end = Buffer.from(`\r\n--${boundary}--\r\n`);
  const bodyStart = bytes.indexOf("\r\n\r\n") + 4;
  expect(bodyStart).toBeGreaterThan(start.length);
  expect(bytes.subarray(0, start.length)).toEqual(start);
  expect(bytes.subarray(-end.length)).toEqual(end);
  expect(bytes.indexOf(end)).toBe(bytes.length - end.length);
  const headers = Object.fromEntries(
    bytes
      .toString("utf8", start.length, bodyStart - 4)
      .split("\r\n")
      .map((line) => line.split(": ", 2)),
  );
  expect(headers["content-disposition"]).toBe('form-data; name="manifest"');
  expect(headers["content-type"]).toBe("application/json");
  expect(headers["expo-signature"]).toMatch(
    /^sig="[A-Za-z0-9+/=]+", keyid="test-key", alg="rsa-v1_5-sha256"$/,
  );
  const signature = Buffer.from(
    /^sig="(.*?)"/.exec(headers["expo-signature"] ?? "")?.[1] ?? "",
    "base64",
  );
  return { body: bytes.subarray(bodyStart, -end.length), signature };
}

async function makeFixture() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "avalon-phone-feed-test-"));
  const ios = Buffer.from("iOS Hermes fixture");
  const android = Buffer.from("Android Hermes fixture");
  const icon = Buffer.from("PNG fixture");
  const exported = NodePath.join(root, "export");
  try {
    for (const [path, contents] of [
      [
        "metadata.json",
        JSON.stringify({
          version: 0,
          bundler: "metro",
          fileMetadata: {
            ios: { bundle: "bundles/ios.hbc", assets: [{ path: "assets/icon", ext: "png" }] },
            android: {
              bundle: "bundles/android.hbc",
              assets: [{ path: "assets/icon", ext: "png" }],
            },
          },
        }),
      ],
      ["bundles/ios.hbc", ios],
      ["bundles/android.hbc", android],
      ["assets/icon", icon],
    ] as const) {
      const target = NodePath.join(exported, path);
      await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
      await NodeFSP.writeFile(target, contents);
    }
    const keys = NodePath.join(root, "throwaway-keys");
    const certificates = NodePath.join(root, "throwaway-certificates");
    NodeChildProcess.execFileSync(
      process.execPath,
      [
        NodePath.resolve(
          import.meta.dirname,
          "../../../apps/mobile/node_modules/expo-updates/bin/cli.js",
        ),
        "codesigning:generate",
        "--key-output-directory",
        keys,
        "--certificate-output-directory",
        certificates,
        "--certificate-validity-duration-years",
        "1",
        "--certificate-common-name",
        "Test Feed",
      ],
      { cwd: root, stdio: "ignore" },
    );
    const options = {
      exported,
      url,
      channel: "production",
      commit,
      appConfig: config,
      publicConfig: {
        name: "Test Café",
        plugins: ["not for OTA"],
        android: { googleServicesFile: "/private/fake" },
        extra: { observability: { tracesToken: {} } },
      },
      privateKey: await NodeFSP.readFile(NodePath.join(keys, "private-key.pem")),
      certificate: await NodeFSP.readFile(NodePath.join(certificates, "certificate.pem")),
    };
    return { root, ios, android, icon, options };
  } catch (error) {
    await NodeFSP.rm(root, { recursive: true, force: true });
    throw error;
  }
}

const output = (dir: string) => NodePath.join(dir, ".vercel", "output");

it("signs both manifest bodies and serves immutable, verifiable assets by client headers", async () => {
  const { root, options, ios, android, icon } = await makeFixture();
  try {
    const dir = NodePath.join(root, "release");
    const runtimes = [
      ["ios", "native-a"],
      ["android", "native-b"],
    ] as const;
    const index = await buildFeed({ ...options, output: dir, runtimes });
    const { version, routes } = JSON.parse(
      await NodeFSP.readFile(NodePath.join(output(dir), "config.json"), "utf8"),
    );
    expect(version).toBe(3);
    const disk = (path: string) => NodePath.join(output(dir), "static", path);
    expect(await NodeFSP.readdir(disk("assets"))).toHaveLength(3);
    const cert = new NodeCrypto.X509Certificate(options.certificate);
    for (const [platform, runtime] of runtimes) {
      const route = replay(routes, "/manifest", request(platform, runtime, "production"));
      expect(route.status).toBe(200);
      expect(route.file).toBe(`/production/${runtime}/${platform}/manifest`);
      expect(route.headers["expo-protocol-version"]).toBe("1");
      expect(route.headers["expo-sfv-version"]).toBe("0");
      expect(route.headers["cache-control"]).toContain("no-store");
      const bytes = await NodeFSP.readFile(disk(route.file!));
      const { body, signature } = parseMultipart(bytes, route.headers["content-type"]!);
      expect(NodeCrypto.verify("RSA-SHA256", body, cert.publicKey, signature)).toBe(true);
      expect(
        NodeCrypto.verify(
          "RSA-SHA256",
          Buffer.concat([body, Buffer.from("\n")]),
          cert.publicKey,
          signature,
        ),
      ).toBe(false);
      const manifest = JSON.parse(body.toString("utf8"));
      expect(manifest.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(manifest.runtimeVersion).toBe(runtime);
      expect(manifest.metadata).toEqual({});
      expect(manifest.extra.expoClient).toEqual({
        name: "Test Café",
        android: {},
        extra: { observability: {} },
      });
      expect(index.updates).toContainEqual(
        expect.objectContaining({
          platform,
          runtimeVersion: runtime,
          id: manifest.id,
          createdAt: manifest.createdAt,
          commit,
        }),
      );
      expect(manifest.assets).toHaveLength(1);
      for (const [asset, expected, contentType, ext] of [
        [
          manifest.launchAsset,
          platform === "ios" ? ios : android,
          "application/javascript",
          undefined,
        ],
        [manifest.assets[0], icon, "image/png", ".png"],
      ] as const) {
        const path = new URL(asset.url).pathname;
        const assetRoute = replay(routes, path);
        expect(assetRoute.file).toBe(path);
        expect(assetRoute.headers["content-type"]).toBe(contentType);
        expect(assetRoute.headers["cache-control"]).toContain("immutable");
        const downloaded = await NodeFSP.readFile(disk(assetRoute.file!));
        const hash = NodeCrypto.createHash("sha256").update(downloaded).digest();
        expect(path).toBe(`/assets/${hash.toString("hex")}`);
        expect(asset.hash).toBe(hash.toString("base64url"));
        expect(asset.key).toBe(NodeCrypto.createHash("md5").update(downloaded).digest("hex"));
        expect(asset.fileExtension).toBe(ext);
        expect(index.assets[hash.toString("hex")]?.size).toBe(expected.length);
        expect(downloaded).toEqual(expected);
      }
    }
    for (const headers of [request("ios", "unknown", "production"), request("ios", "native-a")]) {
      const miss = replay(routes, "/manifest", headers);
      expect(miss.status).toBe(204);
      expect(miss.file).toBeUndefined();
      expect(miss.headers["expo-protocol-version"]).toBe("1");
      expect(miss.headers["content-type"]).toBeUndefined();
    }
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});

it("carries other runtimes and old immutable assets from a previous local or HTTPS deployment", async () => {
  const { root, options } = await makeFixture();
  try {
    const first = NodePath.join(root, "first");
    const second = NodePath.join(root, "second");
    const third = NodePath.join(root, "third");
    const firstIndex = await buildFeed({
      ...options,
      output: first,
      runtimes: [
        ["ios", "old"],
        ["android", "old"],
      ],
    });
    await NodeFSP.writeFile(
      NodePath.join(options.exported, "bundles/ios.hbc"),
      "replacement fixture",
    );
    const secondIndex = await buildFeed({
      ...options,
      output: second,
      previous: first,
      runtimes: [["ios", "new"]],
    });
    const oldPath = "production/old/ios/manifest";
    expect(secondIndex.updates).toEqual(expect.arrayContaining(firstIndex.updates));
    expect(secondIndex.updates).toHaveLength(3);
    expect(secondIndex.assets).toMatchObject(firstIndex.assets);
    expect(Object.keys(secondIndex.assets)).toHaveLength(4);
    const { routes } = JSON.parse(
      await NodeFSP.readFile(NodePath.join(output(second), "config.json"), "utf8"),
    );
    expect(replay(routes, "/manifest", request("ios", "old", "production")).file).toBe(
      `/${oldPath}`,
    );
    expect(await NodeFSP.readFile(NodePath.join(output(second), "static", oldPath))).toEqual(
      await NodeFSP.readFile(NodePath.join(output(first), "static", oldPath)),
    );
    const readFromDeployment = vi.fn(async (address: Parameters<typeof fetch>[0]) => {
      if (!(address instanceof URL)) throw new Error("Expected a feed URL.");
      expect(address.origin).toBe("https://updates.example.test");
      return new Response(
        await NodeFSP.readFile(NodePath.join(output(second), "static", address.pathname)),
      );
    });
    using _fetch = vi.spyOn(globalThis, "fetch").mockImplementation(readFromDeployment);
    const thirdIndex = await buildFeed({
      ...options,
      output: third,
      previous: "https://updates.example.test",
      runtimes: [["ios", "old"]],
    });
    expect(readFromDeployment).toHaveBeenCalled();
    expect(thirdIndex.updates).toHaveLength(3);
    expect(thirdIndex.updates.map(({ id }) => id)).not.toContain(firstIndex.updates[0]?.id);
    expect(thirdIndex.updates.map(({ id }) => id)).toContain(firstIndex.updates[1]?.id);
    expect(thirdIndex.assets).toEqual(secondIndex.assets);
    await NodeFSP.writeFile(
      NodePath.join(output(second), "static", "assets", Object.keys(secondIndex.assets)[0]!),
      "tampered",
    );
    await expect(
      buildFeed({
        ...options,
        output: NodePath.join(root, "corrupt"),
        previous: second,
        runtimes: [["ios", "new"]],
      }),
    ).rejects.toThrow("Previous asset does not match the index");
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});

it("refuses a wrong signing key or an ingest token before writing public output", async () => {
  const { root, options } = await makeFixture();
  try {
    const base = {
      ...options,
      output: NodePath.join(root, "release"),
      runtimes: [["ios", "native"]] as const,
    };
    const { privateKey } = NodeCrypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    await expect(
      buildFeed({
        ...base,
        privateKey: Buffer.from(privateKey),
      }),
    ).rejects.toThrow("The RSA private key does not match the update certificate.");
    await expect(
      buildFeed({
        ...base,
        publicConfig: { extra: { observability: { tracesToken: "fixture-not-for-publishing" } } },
      }),
    ).rejects.toThrow("Remove the mobile telemetry ingest token");
    expect(await NodeFSP.readdir(root)).not.toContain("release");
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});
