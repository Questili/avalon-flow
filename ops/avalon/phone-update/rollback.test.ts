// oxlint-disable effecttsgo/node-builtin-import -- exercises the standalone tool with real files outside the workspace runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it, vi } from "vite-plus/test";

import { writeRollbackFeed } from "./rollback.ts";

it("stages a signed directive only for the selected installed update", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "avalon-rollback-test-"));
  try {
    const previous = NodePath.join(root, "previous");
    const output = NodePath.join(root, "next");
    const channel = "production";
    const runtimeVersion = "native-a";
    const platform = "android";
    const commit = "0123456789abcdef0123456789abcdef01234567";
    const createdAt = "2026-12-07T12:00:00.000Z";
    const url = "https://updates.example.test/manifest";
    const stage = (dir: string, path: string) => NodePath.join(dir, ".vercel/output", path);
    const ini = async (path: string, value: string) => {
      const file = stage(previous, path);
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(file, value);
    };

    const previousManifest = "bad update";
    const manifest = `static/${channel}/${runtimeVersion}/${platform}/manifest`;
    const prior = {
      channel,
      runtimeVersion,
      platform,
      commit,
      createdAt: "2026-12-06T12:00:00.000Z",
      manifestHash: NodeCrypto.createHash("sha256").update(previousManifest).digest("hex"),
    };
    const other = { ...prior, channel: "preview" };
    const config = JSON.stringify({
      version: 3,
      routes: [
        {
          src: "^/manifest$",
          dest: `/${channel}/${runtimeVersion}/${platform}/manifest`,
          has: [
            { type: "header", key: "expo-protocol-version", value: "^1$" },
            { type: "header", key: "expo-channel-name", value: `^${channel}$` },
            { type: "header", key: "expo-runtime-version", value: `^${runtimeVersion}$` },
            { type: "header", key: "expo-platform", value: `^${platform}$` },
          ],
          headers: { "content-type": "multipart/mixed; boundary=feed-boundary" },
        },
      ],
    });
    await ini(manifest, previousManifest);
    await ini("static/preview/native-a/android/manifest", "unaffected update");
    await ini("static/assets/bundle", "previously downloaded asset");
    await ini("config.json", config);
    await ini(
      "static/index.json",
      JSON.stringify({
        url,
        version: 1,
        updates: [prior, other],
        assets: {},
      }),
    );
    const sign = vi.fn((_payload: Buffer) => Buffer.from("test signature, not a key"));
    const options = {
      output,
      previous,
      url,
      channel,
      runtimeVersion,
      platform,
      commit,
      createdAt,
      sign,
    };

    await expect(
      writeRollbackFeed({ ...options, runtimeVersion: "wrong-runtime" }),
    ).rejects.toThrow("no unique update");
    await expect(writeRollbackFeed({ ...options, createdAt: prior.createdAt })).rejects.toThrow(
      "must be later",
    );
    expect(sign).not.toHaveBeenCalled();

    const result = await writeRollbackFeed(options);
    const response = await NodeFSP.readFile(stage(output, manifest), "utf8");
    const [headers, tail] = response.split("\r\n\r\n");
    const payload = JSON.stringify({
      type: "rollBackToEmbedded",
      parameters: { commitTime: createdAt },
    });
    expect(headers).toContain('content-disposition: form-data; name="directive"');
    expect(headers).toContain('keyid="main", alg="rsa-v1_5-sha256"');
    expect(tail).toBe(`${payload}\r\n--feed-boundary--\r\n`);
    expect(sign).toHaveBeenCalledExactlyOnceWith(Buffer.from(payload));
    expect(result.manifestHash).toBe(
      NodeCrypto.createHash("sha256").update(response).digest("hex"),
    );
    expect(
      JSON.parse(await NodeFSP.readFile(stage(output, "static/index.json"), "utf8")).updates,
    ).toEqual([expect.objectContaining({ directive: "rollBackToEmbedded", platform }), other]);
    expect(await NodeFSP.readFile(stage(previous, manifest), "utf8")).toBe(previousManifest);
    expect(await NodeFSP.readFile(stage(output, "config.json"), "utf8")).toBe(config);
    expect(
      await NodeFSP.readFile(stage(output, "static/preview/native-a/android/manifest"), "utf8"),
    ).toBe("unaffected update");
    expect(await NodeFSP.readFile(stage(output, "static/assets/bundle"), "utf8")).toBe(
      "previously downloaded asset",
    );
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});
