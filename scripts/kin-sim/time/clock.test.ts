// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- clock fixture replay.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { describe, expect, it } from "vite-plus/test";
import { instanceOf, ROOT } from "../../kin-verify/instance.ts";
import { browserTime, fixBrowserDate } from "../capture/browser-clock.ts";
import { withPhoneClock } from "./phone-clock.ts";
import { clockFile, scopedDate, writeEpoch } from "./server-clock.ts";

const before = "2026-11-01T08:59:00.000Z";
const after = "2026-11-01T09:01:00.000Z";

describe("scenario time", () => {
  it("validates dates, timezone and locale rather than silently falling back", () => {
    expect(
      browserTime({ at: before, timeZone: "America/Los_Angeles", locale: "ar-AE" }, "UTC"),
    ).toEqual({
      epoch: Date.parse(before),
      context: { timezoneId: "America/Los_Angeles", locale: "ar-AE" },
    });
    expect(() => browserTime({ at: "2026-02-30T00:00:00.000Z" }, "UTC")).toThrow("canonical");
    expect(() => browserTime({ timeZone: "Middle Earth" }, "UTC")).toThrow(RangeError);
    expect(() => browserTime({ locale: "en_US" }, "UTC")).toThrow(RangeError);
  });

  it("reads a replacement server epoch through Date, but doesn't change explicit dates", async () => {
    await using dir = await NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "kin-time-"));
    await writeEpoch(dir.path, Date.parse(before), 100);
    let now = 100;
    const date = scopedDate(clockFile(dir.path), Date, () => now);
    expect(new date().toISOString()).toBe(before);
    now += 250;
    expect(date.now()).toBe(Date.parse(before) + 250);
    await writeEpoch(dir.path, Date.parse(after), now);
    expect(date.now()).toBe(Date.parse(after));
    expect(new date(0).getTime()).toBe(0);
    expect(date.UTC(1970, 0, 1)).toBe(0);
    expect(new date()).toBeInstanceOf(Date);
    expect(date()).toBe(new Date(after).toString());
  });

  it("installs the clock in the branded server tree and the isolated checkout CLI only", async () => {
    await using instanceDir = await NodeFSP.mkdtempDisposable(
      NodePath.join(NodeOS.tmpdir(), "clock-"),
    );
    await using app = await NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "branded-"));
    const { name, home, meta } = instanceOf("clock-fixture", instanceDir.path);
    await NodeFSP.mkdir(meta, { recursive: true });
    await writeEpoch(meta, Date.parse("2040-11-01T08:59:00.000Z"));
    const branded = NodePath.join(app.path, "apps/server/src/bin.ts");
    const checkout = NodePath.join(ROOT, "apps/server/src/bin.ts");
    const preload = new URL("./server-preload.ts", import.meta.url).href;
    const run = (args: ReadonlyArray<string>, testHome = home) =>
      NodeChildProcess.spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `process.argv = [process.execPath, ...${JSON.stringify(args)}];
          await import(${JSON.stringify(preload)});
          process.stdout.write(String(new Date().getUTCFullYear()));`,
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            KIN_SIM_SCENARIO_TIME: "1",
            KIN_SIM_INSTANCE: name,
            KIN_SIM_CHECKOUT_ROOT: instanceDir.path,
            KIN_SIM_APP_ROOT: app.path,
            T3CODE_DEV_INSTANCE: `kin-verify-${name}`,
            T3CODE_HOME: testHome,
            KIN_VERIFY_DIR: meta,
          },
        },
      );
    const verifyEntry = NodePath.join(app.path, "apps/server/scripts/kin-verify-server.ts");
    const verify = run([verifyEntry]);
    expect(verify.status, verify.stderr).toBe(0);
    expect(verify.stdout).toBe("2040");
    expect(run([verifyEntry], app.path).stderr).toContain(
      "requires the named isolated simulator home",
    );
    const server = run([branded]);
    expect(server.status, server.stderr).toBe(0);
    expect(server.stdout).toBe("2040");
    const cli = run([checkout, "pair", "--base-dir", home], "");
    expect(cli.status, cli.stderr).toBe(0);
    expect(cli.stdout).toBe("2040");
    const wrongHome = run([branded], app.path);
    expect(wrongHome.status).not.toBe(0);
    expect(wrongHome.stderr).toContain("requires the named isolated simulator home");
  });

  it("updates the Hermes Date across a fold, preserves the recorded Fabric tree, and restores on failure", async () => {
    const tree: unknown = JSON.parse(
      await NodeFSP.readFile(new URL("../kit/phone/fixtures/tree.json", import.meta.url), "utf8"),
    );
    const realm = { tree };
    const evaluate = async (_port: number, expression: string, target: string) => {
      expect(target).toBe("fixture-hermes");
      return NodeVM.runInNewContext(expression, realm) as unknown;
    };
    await expect(
      withPhoneClock(
        8081,
        "fixture-hermes",
        { at: before },
        async (advance) => {
          expect(NodeVM.runInNewContext("new Date().toISOString()", realm)).toBe(before);
          await advance(after);
          expect(NodeVM.runInNewContext("new Date().toISOString()", realm)).toBe(after);
          expect(NodeVM.runInNewContext("Date.parse('1970-01-01T00:00:00Z')", realm)).toBe(0);
          expect(NodeVM.runInNewContext("tree", realm)).toEqual(tree);
          throw new Error("capture aborted");
        },
        evaluate,
      ),
    ).rejects.toThrow("capture aborted");
    expect(NodeVM.runInNewContext("Date.now()", realm)).not.toBe(Date.parse(after));
    expect(NodeVM.runInNewContext(fixBrowserDate(Date.parse(before)) + "; Date.now()", realm)).toBe(
      Date.parse(before),
    );
  });
});
