// oxlint-disable effecttsgo/node-builtin-import -- exercises the fake device's artifact contract.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  agentDevice,
  cachePoseSettings,
  invokeAgentDevice,
  parseDeviceArgv,
} from "./agent-device.ts";
import { type CaptureDevice, phoneSizes, runPhone } from "./phone.ts";
import type { SimScenario } from "../types.ts";

const scenario: SimScenario = {
  id: "fake-phone",
  title: "Fake phone",
  covers: [],
  as: "teammate",
  open: { phone: "kin-test://chat/demo" },
  settle: { text: "Reply ready" },
  motion: true,
  steps: [
    { do: "tap", target: "Compose" },
    { do: "type", target: "Message", value: "Read this" },
    { do: "scroll", value: "-60" },
    { do: "wait", target: "Send" },
  ],
};

function fakeDevice(log: unknown[][], failTap?: Error): CaptureDevice {
  const record = (...args: unknown[]) => {
    log.push(args);
    return Promise.resolve();
  };
  return {
    open: (link) => record("open", link),
    findText: (target) => record("find-text", target),
    longpress: (target, ms) => record("longpress", target, ms),
    tap: async (target) => {
      await record("tap", target);
      if (failTap) throw failTap;
    },
    type: (value, target) => record("type", value, target),
    screenshot: async (path) => {
      await record("shot", NodePath.basename(path));
      await NodeFSP.writeFile(path, "fake screenshot");
    },
    record: async (path) => {
      await record("record", NodePath.basename(path));
      return async () => {
        await record("record-stop");
        await NodeFSP.writeFile(path, "fake video");
      };
    },
    setAppearance: (theme) => record("appearance", theme),
    setTextSize: (size) => record("text-size", size),
    settle: (settle) => record("settle", settle),
    scroll: (pixels) => record("scroll", pixels),
  };
}

describe("phone capture with an injected device", () => {
  it("runs the same scenario in all four variants without skipping waits or measurement", async () => {
    await using root = await NodeFSP.mkdtempDisposable(
      NodePath.join(NodeOS.tmpdir(), "simcap-test-"),
    );
    for (const theme of ["light", "dark"] as const) {
      for (const size of phoneSizes) {
        const calls: unknown[][] = [];
        const out = NodePath.join(root.path, `${theme}-${size}`);
        const kit = await runPhone({
          device: fakeDevice(calls),
          scenario,
          theme,
          size,
          out,
          prepare: async () => {
            calls.push(["pair", scenario.as]);
          },
          measure: async () => {
            calls.push(["measure"]);
            return { version: 1, surface: "phone", details: { smallTargets: 4 } };
          },
        });
        expect(calls).toEqual([
          ["appearance", theme],
          ["text-size", size],
          ["pair", "teammate"],
          ["open", scenario.open.phone],
          ["record", "video.mp4"],
          ["tap", "Compose"],
          ["type", "Read this", "Message"],
          ["scroll", -60],
          ["settle", { text: "Send" }],
          ["settle", { text: "Reply ready" }],
          ["shot", "shot.png"],
          ["record-stop"],
          ["measure"],
        ]);
        expect(kit).toEqual({ version: 1, surface: "phone", details: { smallTargets: 4 } });
        expect(JSON.parse(await NodeFSP.readFile(NodePath.join(out, "kit.json"), "utf8"))).toEqual(
          kit,
        );
        expect(await NodeFSP.readdir(NodePath.join(out, "motion"))).toEqual([
          "motion.json",
          "video.mp4",
        ]);
      }
    }
  });

  it("stops recording when an action fails and leaves no successful shot or kit", async () => {
    await using out = await NodeFSP.mkdtempDisposable(
      NodePath.join(NodeOS.tmpdir(), "simcap-test-"),
    );
    const calls: unknown[][] = [];
    await expect(
      runPhone({
        device: fakeDevice(calls, new Error("tap refused")),
        scenario,
        theme: "dark",
        size: "largest",
        out: out.path,
      }),
    ).rejects.toThrow("tap refused");
    expect(calls.at(-1)).toEqual(["record-stop"]);
    expect(await NodeFSP.readdir(out.path)).toEqual(["motion"]);
  });
});

it("passes the exact device target argv and keeps a path containing spaces as one argument", async () => {
  const launcher = "/private/tmp/launcher with spaces";
  const target = ["--session", "simcap-fake", "--config", "/private/tmp/fake session.json"];
  const argv = parseDeviceArgv(JSON.stringify([launcher, ...target]));
  const calls: unknown[][] = [];
  const device = agentDevice(argv, "com.example.dev", async (cmd, args) => {
    calls.push([cmd, args]);
  });
  await device.setTextSize("largest");
  await device.open("kin-test://home");
  await device.type("x y", "label=Name");
  expect(calls).toEqual([
    [
      launcher,
      ["settings", "text-size", "accessibility-extra-extra-extra-large", ...target, "--json"],
    ],
    [launcher, ["open", "com.example.dev", "kin-test://home", ...target, "--json"]],
    [launcher, ["fill", "label=Name", "x y", ...target, "--json"]],
  ]);
});

it("does not expose the invoked command's link on process failure", async () => {
  await expect(
    invokeAgentDevice(process.execPath, [
      "-e",
      "process.stderr.write(process.argv[1]); process.exit(9);",
      "private-pairing-token",
    ]),
  ).rejects.toThrow(/^agent-device -e exited with 9$/);
});

it("resolves a scenario link after setup and runs live control after native steps", async () => {
  await using out = await NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "simcap-test-"));
  const calls: unknown[][] = [];
  await runPhone({
    device: fakeDevice(calls),
    scenario: { ...scenario, motion: false, settle: { ms: 0 } },
    theme: "light",
    size: "normal",
    out: out.path,
    prepare: async () => {
      calls.push(["prepare"]);
    },
    link: async () => {
      calls.push(["resolve"]);
      return "kin-test://kin/fixture";
    },
    steps: [
      { do: "longpress", target: 'label="Message"', ms: 700 },
      { do: "find-text", target: "Paper proof" },
    ],
    afterSteps: async () => {
      calls.push(["fault"]);
    },
    verify: async () => {
      calls.push(["verify"]);
    },
  });
  expect(calls).toEqual([
    ["appearance", "light"],
    ["text-size", "normal"],
    ["prepare"],
    ["resolve"],
    ["open", "kin-test://kin/fixture"],
    ["longpress", 'label="Message"', 700],
    ["find-text", "Paper proof"],
    ["fault"],
    ["settle", { ms: 0 }],
    ["verify"],
    ["shot", "shot.png"],
  ]);
});

it("reapplies the measured pose after invalidation but does not repeat unchanged device settings", async () => {
  const calls: unknown[][] = [];
  const { device, reset } = cachePoseSettings(fakeDevice(calls));
  await device.setAppearance("light");
  await device.setTextSize("normal");
  await device.setAppearance("light");
  await device.setTextSize("normal");
  await device.setAppearance("dark");
  reset();
  await device.setAppearance("dark");
  await device.setTextSize("normal");
  expect(calls).toEqual([
    ["appearance", "light"],
    ["text-size", "normal"],
    ["appearance", "dark"],
    ["appearance", "dark"],
    ["text-size", "normal"],
  ]);
});

it("uses a fresh pinned AX reference for a unique partial label", async () => {
  const calls: unknown[][] = [];
  const rect = { x: 30, y: 250, width: 180, height: 34 };
  const matched = {
    type: "Other",
    label: "Agent. A sample message. 3:30 pm.",
    rect,
    ref: "e7",
    hittable: true,
  };
  const device = agentDevice(["agent-device"], "com.example.dev", async (_, args) => {
    calls.push([...args]);
    if (args[0] === "snapshot") return { refsGeneration: 2, nodes: [matched] };
  });
  await device.longpress?.("ax-contains:A sample message");
  expect(calls).toEqual([
    ["snapshot", "--json"],
    ["longpress", "@e7~s2", "650", "--json"],
  ]);
  await expect(device.tap("ax-contains:Not present")).rejects.toThrow("No actionable phone label");
});

it("scrolls past an AX label that is present but cannot be tapped", async () => {
  const calls: string[] = [];
  let scrolled = false;
  const row = {
    type: "Button",
    label: "Arjun Rao",
    rect: { x: 30, y: 250, width: 180, height: 34 },
    ref: "e7",
  };
  const device = agentDevice(["agent-device"], "com.example.dev", async (_, args) => {
    calls.push(args[0]!);
    if (args[0] === "scroll") scrolled = true;
    if (args[0] === "snapshot") return { nodes: [{ ...row, hittable: scrolled }] };
  });
  await device.scroll(340, "ax-contains:Arjun Rao");
  expect(calls).toEqual(["snapshot", "scroll", "snapshot"]);
});

it("chooses the duplicate row below its own section title, not the preceding section", async () => {
  const calls: unknown[][] = [];
  const rect = (y: number) => ({ x: 30, y, width: 180, height: 34 });
  const wrong = { type: "Button", label: "Add address", rect: rect(220), ref: "e3" };
  const heading = { type: "StaticText", label: "Billing senders", rect: rect(400), ref: "e6" };
  const right = { ...wrong, rect: rect(444), ref: "e7" };
  const device = agentDevice(["agent-device"], "com.example.dev", async (_, args) => {
    calls.push([...args]);
    if (args[0] === "snapshot") return { refsGeneration: 2, nodes: [wrong, heading, right] };
  });
  await device.tap('ax-below:["Add address","Billing senders"]');
  expect(calls).toEqual([
    ["snapshot", "--json"],
    ["press", "@e7~s2", "--json"],
  ]);
  await expect(device.tap('ax-below:["Add address","Unknown section"]')).rejects.toThrow(
    "No unique visible phone section",
  );
});

it("uses the action descended from the alert and leaves the duplicate background row alone", async () => {
  const calls: unknown[][] = [];
  const rect = { x: 30, y: 250, width: 180, height: 34 };
  const action = { type: "Button", label: "Clear chat", rect };
  const nodes = [
    { ...action, index: 4, parentIndex: 2, ref: "e5" },
    { type: "Group", label: "Clear this chat?", rect, index: 6, parentIndex: 0, ref: "e7" },
    { type: "StaticText", label: "Clear this chat?", rect, index: 7, parentIndex: 6, ref: "e8" },
    { type: "Other", rect, index: 8, parentIndex: 6, ref: "e9" },
    { ...action, index: 9, parentIndex: 8, ref: "e10" },
  ];
  const device = agentDevice(["agent-device"], "com.example.dev", async (_, args) => {
    calls.push([...args]);
    if (args[0] === "snapshot") return { refsGeneration: 2, nodes };
  });
  await device.tap('ax-within:["Clear chat","Clear this chat?"]');
  expect(calls).toEqual([
    ["snapshot", "--json"],
    ["press", "@e10~s2", "--json"],
  ]);
});

it("targets the header action rather than the matching empty-state action", async () => {
  const calls: unknown[][] = [];
  const rect = { x: 0, y: 62, width: 402, height: 54 };
  const action = { type: "Button", label: "New agent", rect };
  const device = agentDevice(["agent-device"], "com.example.dev", async (_, args) => {
    calls.push([...args]);
    if (args[0] === "snapshot")
      return {
        refsGeneration: 2,
        nodes: [
          {
            type: "NavigationBar",
            identifier: "Agents",
            rect,
            index: 1,
            parentIndex: 0,
            ref: "e2",
          },
          { ...action, index: 2, parentIndex: 1, ref: "e3" },
          { ...action, index: 10, parentIndex: 5, ref: "e11" },
        ],
      };
  });
  await device.tap('ax-within:["New agent","Agents"]');
  expect(calls).toEqual([
    ["snapshot", "--json"],
    ["press", "@e3~s2", "--json"],
  ]);
});
