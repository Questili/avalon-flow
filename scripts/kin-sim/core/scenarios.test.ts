// oxlint-disable effecttsgo/node-builtin-import -- disposable scenario and synth fixture modules.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";
import type { SimHandle } from "../types.ts";
import { applyScenario, listScenarios } from "./scenarios.ts";
import { makeSynthPlug } from "./synth-plug.ts";
import { Simulator } from "./state.ts";

it("imports a nested scenario, applies fixture setup before controls, and returns client instructions", async () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-scenario-test-"));
  const calls: Array<unknown> = [];
  const note =
    (operation: string) =>
    async (...args: ReadonlyArray<unknown>) => {
      calls.push([operation, ...args]);
    };
  const handle: SimHandle = {
    web: "http://localhost:4100",
    server: "http://localhost:4101",
    control: "http://localhost:4102",
    state: async () => new Simulator().state(),
    methods: async () => [],
    setRules: note("rules"),
    addRule: note("add"),
    removeRule: note("remove"),
    recordTape: note("record"),
    stopTape: note("stop"),
    loadTape: note("load"),
    unloadTape: note("unload"),
    clock: note("clock"),
    drop: note("drop"),
    offline: note("offline"),
    online: note("online"),
    inject: async () => 0,
    rpc: note("rpc"),
    agentSay: async (turn) => {
      await note("say")(turn);
      return [];
    },
  };

  try {
    const area = NodePath.join(dir, "work");
    NodeFS.mkdirSync(area);
    const rule = {
      id: "slow",
      match: { method: "kin.work.list" },
      action: { kind: "delay", ms: 400 },
    };
    NodeFS.writeFileSync(
      NodePath.join(area, "slow.ts"),
      `
      export default {
        id: "web.tasks.wait", title: "Slow tasks", covers: ["web.tasks.loading"], as: "owner",
        async setup(sim) {
          await sim.rpc("teammate", "kin.work.list", {});
          await sim.agentSay({ agent: "chief", person: "owner", reply: "Invented reply" });
        },
        tape: "../seed.ndjson", rules: ${JSON.stringify([rule])}, clock: 0.1,
        open: { web: "/kin/tasks" }, settle: "idle",
        steps: [{ do: "wait", ms: 25 }],
      };
    `,
    );
    NodeFS.writeFileSync(NodePath.join(area, "helper.ts"), "export const nothing = 1");
    const [found, ...remaining] = await listScenarios(dir);
    expect(remaining).toEqual([]);
    expect(found?.scenario.id).toBe("web.tasks.wait");
    expect(await applyScenario(handle, found!)).toMatchObject({
      id: "web.tasks.wait",
      open: { web: "/kin/tasks" },
      steps: [{ do: "wait", ms: 25 }],
    });
    expect(calls).toEqual([
      ["online"],
      ["rules", []],
      ["unload"],
      ["clock", 1],
      ["rpc", "teammate", "kin.work.list", {}],
      ["say", { agent: "chief", person: "owner", reply: "Invented reply" }],
      ["load", NodePath.join(dir, "seed.ndjson")],
      ["clock", 0.1],
      ["rules", [rule]],
    ]);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

it("loads an ordinary-state contrast without returning its runner setup to the client", async () => {
  await using dir = await NodeFS.promises.mkdtempDisposable(
    NodePath.join(NodeOS.tmpdir(), "kin-sim-contrast-"),
  );
  const fixture = `({
    id: "work.empty", title: "No tasks", covers: [], as: "owner",
    open: { web: "tasks" }, settle: { text: "No tasks" },
    webStateProof: { kind: "ordinary-state", contrast: {
      setup: async () => ({ webRoute: "tasks?group=all" }), ready: { target: "Fixture task" },
    } },
  })`;
  await NodeFS.promises.writeFile(
    NodePath.join(dir.path, "ordinary.ts"),
    "export default " + fixture,
  );
  const [ordinary] = await listScenarios(dir.path);
  expect(ordinary?.scenario.webStateProof).toMatchObject({
    kind: "ordinary-state",
    contrast: { ready: { target: "Fixture task" }, setup: expect.any(Function) },
  });
  const { publicScenario } = await import("./scenarios.ts");
  expect(publicScenario(ordinary!.scenario)).not.toHaveProperty("webStateProof");
  await NodeFS.promises.writeFile(
    NodePath.join(dir.path, "bad.ts"),
    "export default " +
      fixture.replace('setup: async () => ({ webRoute: "tasks?group=all" })', 'setup: "bad"'),
  );
  await expect(listScenarios(dir.path)).rejects.toThrow("Could not load scenario bad.ts");
});

it("loads all stress recipes without deriving unsupported role variants or adding catalogue claims", async () => {
  const data = (await listScenarios()).filter(({ scenario }) => scenario.id.startsWith("data."));
  expect(data).toHaveLength(71);
  expect(
    data.every(({ scenario }) => scenario.as === "owner" && scenario.covers.length === 0),
  ).toBe(true);
  expect(data.find(({ scenario }) => scenario.id === "data.task-midnight")?.scenario).toMatchObject(
    {
      at: "2030-11-02T06:57:00.000Z",
      timeZone: "America/Los_Angeles",
      locale: "en-US",
    },
  );
});

it("routes unary and stream synthesis to the installed fixture and says when the fixture is absent", async () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-synth-test-"));
  const file = NodePath.join(dir, "index.ts");
  try {
    const generate = makeSynthPlug(NodeURL.pathToFileURL(file));
    await expect(generate("kin.work.list", {}, "empty", false)).rejects.toThrow("no synth module");
    NodeFS.writeFileSync(
      file,
      `
      export const synth = (method, payload, profile) => ({ method, payload, profile });
      export const synthItems = (method, payload, profile) => [{ method, payload, profile }];
    `,
    );
    const args = ["kin.work.list", { orgId: "test" }, "empty"] as const;
    const result = { method: args[0], payload: args[1], profile: args[2] };
    expect(await generate(...args, false)).toEqual(result);
    expect(await generate(...args, true)).toEqual([result]);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});
