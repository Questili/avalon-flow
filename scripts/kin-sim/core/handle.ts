import { rpcAs, runTurn } from "../../kin-verify/actors.ts";
import { type Instance, ORG, readSeed } from "../../kin-verify/instance.ts";
import type { SimHandle } from "../types.ts";
import { addresses, controlEvents, controlRequest } from "./instance.ts";

const aliases: Readonly<Record<string, string>> = {
  owner: "owner",
  "co-owner": "meera",
  lead: "dev",
  teammate: "zoya",
};

const personAs = (instance: Instance, person: string) => {
  const people = readSeed(instance)?.people ?? {};
  if (Object.hasOwn(people, person)) return person;
  for (const [key, { personId, displayName }] of Object.entries(people)) {
    if (personId === person || displayName === person) return key;
  }
  return Object.hasOwn(aliases, person) ? aliases[person]! : person;
};

export function simHandle(instance: Instance): SimHandle {
  const { web, server, control } = addresses(instance);
  const put = async (path: string, value: unknown) => {
    await controlRequest(control, path, "PUT", value);
  };
  const post = async (path: string, value?: unknown) => {
    await controlRequest(control, path, "POST", value);
  };
  return {
    web,
    server,
    control,
    state: () => controlRequest(control, "state"),
    events: (signal) => controlEvents(control, signal),
    methods: () => controlRequest(control, "methods"),
    setRules: (rules) => put("rules", rules),
    addRule: (rule) => post("rules", rule),
    removeRule: async (id) => {
      await controlRequest(control, `rules/${encodeURIComponent(id)}`, "DELETE");
    },
    recordTape: (path) => post("tape/record", { action: "start", path }),
    stopTape: () => post("tape/record", { action: "stop" }),
    loadTape: (path) => post("tape/load", { path }),
    unloadTape: () => post("tape/unload"),
    clock: (scale) => post("clock", { scale }),
    drop: (conn) => post("connection", { action: "drop", conn }),
    offline: (ms) => post("connection", { action: "offline", ms }),
    online: () => post("connection", { action: "online" }),
    inject: async (method, item, payloadContains) =>
      (
        await controlRequest<{ readonly injected: number }>(control, "inject", "POST", {
          method,
          item,
          payloadContains,
        })
      ).injected,
    rpc: async (person, method, payload = {}) => {
      const rpc = await rpcAs(instance, personAs(instance, person));
      try {
        const input =
          typeof payload === "object" && payload !== null && !Array.isArray(payload)
            ? { orgId: ORG, ...payload }
            : payload;
        return await rpc.call(method, input);
      } finally {
        rpc.close();
      }
    },
    agentSay: (turn) =>
      runTurn(instance, {
        ...turn,
        person: personAs(instance, turn.person),
        calls: turn.calls ?? [],
      }),
  };
}
