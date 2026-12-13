// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-console, effecttsgo/extends-native-error -- a fake of the simulator's control API for building the panel before CORE lands.
//   node scripts/kin-sim/panel/stub-server.ts [--port 4870] [--rate 20] [--instance panel-stub]
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { intervalBounded } from "../core/delay.ts";
import { allowedOrigin, panelAsset } from "./serve.ts";
import { methodsWithFaults } from "../core/methods.ts";
import type {
  CatalogueEntry,
  ScenarioSummary,
  SimConnection,
  SimEvent,
  SimRule,
  SimState,
  TapeEntry,
} from "../types.ts";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const FIXTURES = NodePath.join(HERE, "fixtures");
const readJson = <T>(name: string): T =>
  JSON.parse(NodeFS.readFileSync(NodePath.join(FIXTURES, name), "utf8")) as T;

export interface StubOptions {
  readonly port?: number;
  readonly rate?: number;
  readonly instance?: string;
  readonly seed?: number;
}

export interface Stub {
  readonly url: string;
  readonly state: () => SimState;
  readonly setRate: (perSecond: number) => void;
  /** Reconnects whoever is due and makes `calls` fake calls now, for tests that must not sleep. */
  readonly pump: (calls: number) => void;
  readonly close: () => Promise<void>;
}

const PEOPLE = [
  { person: "Rhea Kapoor", surface: "web" },
  { person: "Meera Iyer", surface: "phone" },
  { person: "Dev Malhotra", surface: "desktop" },
];

const TRAFFIC: ReadonlyArray<{ method: string; payload: unknown; weight: number }> = [
  { method: "kin.chat.subscribe", payload: { chatId: "c-chief" }, weight: 6 },
  {
    method: "kin.chat.history",
    payload: { chatId: "c-chief", before: null, limit: 50 },
    weight: 3,
  },
  { method: "kin.chats.subscribe", payload: {}, weight: 2 },
  { method: "kin.work.subscribe", payload: { orgId: "org-studio" }, weight: 2 },
  { method: "kin.people.list", payload: { orgId: "org-studio" }, weight: 1 },
  { method: "kin.money.subscribe", payload: { orgId: "org-studio" }, weight: 1 },
  { method: "kin.chats.mute", payload: { chatId: "c-finance", muted: true }, weight: 1 },
  { method: "kin.pulse.subscribe", payload: {}, weight: 1 },
];

const ITEMS = [
  { kind: "delta", text: "Drafting the Lumen Grove quote now. " },
  { kind: "delta", text: "Three line items so far: discovery, design, build. " },
  { kind: "status", working: true },
  { kind: "message", from: "Chief of staff", text: "The Orbit Dental retainer renews on Friday." },
];

const mulberry = (seed: number) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const globMatches = (glob: string, method: string) =>
  new RegExp(
    `^${glob
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  ).test(method);

export const payloadMatches = (want: unknown, payload: unknown): boolean => {
  if (want === undefined) return true;
  if (want === null || typeof want !== "object") return Object.is(want, payload);
  if (payload === null || typeof payload !== "object") return false;
  return Object.entries(want).every(([key, value]) =>
    Object.is((payload as Record<string, unknown>)[key], value),
  );
};

const sampleTape = (): Array<TapeEntry> => {
  const entries: Array<TapeEntry> = [];
  let t = 0;
  entries.push({ t, conn: "c1", person: "Rhea Kapoor", kind: "open" });
  for (let turn = 0; turn < 6; turn++) {
    t += 400;
    const id = `r${turn}`;
    entries.push({
      t,
      conn: "c1",
      person: "Rhea Kapoor",
      kind: "request",
      id,
      method: "kin.chat.subscribe",
      payload: { chatId: "c-chief" },
    });
    for (const item of ITEMS) {
      t += 180 + turn * 20;
      entries.push({ t, conn: "c1", person: "Rhea Kapoor", kind: "item", id, payload: item });
    }
    t += 120;
    entries.push({ t, conn: "c1", kind: "exit", id, payload: { _tag: "Success", value: null } });
  }
  entries.push({ t: t + 200, conn: "c1", kind: "close" });
  return entries;
};

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function startStub(options: StubOptions = {}): Promise<Stub> {
  const random = mulberry(options.seed ?? 1206);
  const methods = methodsWithFaults();
  const scenarios = readJson<Array<ScenarioSummary>>("scenarios.json");
  const catalogue: Array<CatalogueEntry> = [
    ...new Map(
      scenarios.flatMap((scenario) =>
        scenario.covers.map((id) => [
          id,
          {
            id,
            surface: id.startsWith("phone.") ? "phone" : "web",
            screen: id.split(".").slice(1, 3).join(" / "),
            reach: scenario.open.web ?? scenario.open.phone ?? "/kin",
            state: id.split(".").at(-1) ?? "ready",
            roles: [scenario.as],
            source: "stub",
            cause: scenario.title,
            scenario: scenario.id,
          } satisfies CatalogueEntry,
        ]),
      ),
    ).values(),
  ];
  const started = Date.now();
  let seq = 0;
  let rate = options.rate ?? 20;
  let rules: Array<SimRule & { hits: number }> = [];
  let scale = 1;
  let offlineUntil: number | null = null;
  let connCounter = 0;
  const applied = new Set<string>();
  let connections: Array<SimConnection> = PEOPLE.map((one) => ({
    conn: `conn-${++connCounter}`,
    ...one,
    since: started,
  }));
  let tape: {
    path: string;
    header: Record<string, unknown>;
    entries: Array<TapeEntry>;
    at: number;
    playing: boolean;
  } | null = null;
  let recording: { path: string; startedAt: number; entries: Array<TapeEntry> } | null = null;
  const listeners = new Set<NodeHttp.ServerResponse>();
  const reconnects: Array<{ at: number; person: string; surface: string }> = [];

  const emit = (event: Omit<SimEvent, "seq" | "at">) => {
    const full: SimEvent = { seq: ++seq, at: Date.now(), ...event };
    if (
      recording !== null &&
      (full.kind === "request" || full.kind === "exit" || full.kind === "item")
    )
      recording.entries.push({
        t: full.at - recording.startedAt,
        conn: full.conn ?? "conn-0",
        ...(full.person === undefined ? {} : { person: full.person }),
        kind: full.kind,
        ...(full.id === undefined ? {} : { id: full.id }),
        ...(full.method === undefined ? {} : { method: full.method }),
        ...(full.payload === undefined ? {} : { payload: full.payload }),
      });
    const line = `data: ${JSON.stringify(full)}\n\n`;
    for (const listener of listeners) listener.write(line);
  };

  const snapshot = (): SimState => ({
    instance: options.instance ?? "panel-stub",
    mode:
      tape !== null
        ? "taped"
        : rules.some((rule) => rule.action.kind === "synth")
          ? "synthetic"
          : rules.length > 0
            ? "shaped"
            : "live",
    rules: rules.map((rule) => ({ ...rule })),
    tape: {
      loaded: tape !== null,
      recording: recording !== null,
      ...(tape === null ? {} : { path: tape.path, playing: tape.playing, at: tape.at }),
      ...(recording === null ? {} : { path: recording.path }),
    },
    clock: { scale },
    connections,
    offlineUntil,
    methods: methods.map((one) => one.method),
  });

  const ruleFor = (method: string, person: string | undefined, payload: unknown) =>
    rules.find(
      (rule) =>
        globMatches(rule.match.method, method) &&
        (rule.match.person === undefined || rule.match.person === person) &&
        payloadMatches(rule.match.payloadContains, payload),
    );

  const fakeCall = () => {
    if (connections.length === 0) return;
    const total = TRAFFIC.reduce((sum, one) => sum + one.weight, 0);
    let roll = random() * total;
    const call = TRAFFIC.find((one) => (roll -= one.weight) < 0) ?? TRAFFIC[0]!;
    const who = connections[Math.floor(random() * connections.length)]!;
    const id = `q${seq + 1}`;
    const base = { conn: who.conn, ...(who.person === undefined ? {} : { person: who.person }) };
    emit({ kind: "request", ...base, id, method: call.method, payload: call.payload });
    const rule = ruleFor(call.method, who.person, call.payload);
    let ms = Math.round(4 + random() * 40);
    let ok = true;
    let payload: unknown = { _tag: "Success" };
    if (rule !== undefined) {
      rule.hits++;
      emit({
        kind: "rule",
        ...base,
        id,
        method: call.method,
        rule: rule.id,
        note: rule.action.kind,
      });
      if (rule.times !== undefined && rule.hits >= rule.times)
        rules = rules.filter((one) => one !== rule);
      const action = rule.action;
      if (action.kind === "hang") return;
      if (action.kind === "delay") ms += scale === 0 ? 0 : Math.round(action.ms / scale);
      if (action.kind === "fail") {
        ok = false;
        payload = { _tag: "Failure", cause: action.error };
      }
      if (action.kind === "defect") {
        ok = false;
        payload = { _tag: "Defect", message: action.message };
      }
      if (action.kind === "synth") payload = { _tag: "Success", profile: action.profile };
    }
    if (call.method.endsWith(".subscribe") && ok) {
      const items =
        rule?.action.kind === "cut" ? rule.action.afterItems : 1 + Math.floor(random() * 3);
      for (let index = 0; index < items; index++) {
        const item = ITEMS[Math.floor(random() * ITEMS.length)]!;
        emit({
          kind: "item",
          ...base,
          id,
          method: call.method,
          payload: item,
          size: JSON.stringify(item).length,
        });
      }
    }
    emit({
      kind: "exit",
      ...base,
      id,
      method: call.method,
      ms,
      ok,
      payload,
      size: JSON.stringify(payload).length,
    });
  };

  let carry = 0;
  const reconnectDue = () => {
    const now = Date.now();
    for (const due of reconnects.filter((one) => one.at <= now)) {
      reconnects.splice(reconnects.indexOf(due), 1);
      const conn = {
        conn: `conn-${++connCounter}`,
        person: due.person,
        surface: due.surface,
        since: now,
      };
      connections.push(conn);
      emit({ kind: "connection", conn: conn.conn, person: due.person, note: "open" });
    }
  };

  const stopTicker = intervalBounded(50, 1_728_000, () => {
    if (offlineUntil !== null && Date.now() >= offlineUntil) goOnline();
    reconnectDue();
    if (tape?.playing === true && scale > 0) advanceTape(50 * scale);
    if (scale === 0 || offlineUntil !== null) return;
    carry += (rate * 50) / 1000;
    while (carry >= 1) {
      carry -= 1;
      fakeCall();
    }
  });

  const closeConnection = (conn: SimConnection, reconnectAfter: number | null) => {
    connections = connections.filter((one) => one.conn !== conn.conn);
    emit({
      kind: "connection",
      conn: conn.conn,
      ...(conn.person === undefined ? {} : { person: conn.person }),
      note: "close",
    });
    if (reconnectAfter !== null)
      reconnects.push({
        at: Date.now() + reconnectAfter,
        person: conn.person ?? "unknown",
        surface: conn.surface ?? "web",
      });
  };

  const goOnline = () => {
    offlineUntil = null;
    for (const one of reconnects) one.at = Date.now();
    emit({ kind: "connection", note: "online" });
  };

  const advanceTape = (byMs: number) => {
    if (tape === null) return;
    const end = tape.entries.at(-1)?.t ?? 0;
    const from = tape.at;
    tape.at = Math.min(end, tape.at + byMs);
    for (const entry of tape.entries)
      if (entry.t > from && entry.t <= tape.at)
        emit({
          kind: entry.kind === "open" || entry.kind === "close" ? "connection" : entry.kind,
          conn: entry.conn,
          ...(entry.person === undefined ? {} : { person: entry.person }),
          ...(entry.id === undefined ? {} : { id: entry.id }),
          ...(entry.method === undefined ? {} : { method: entry.method }),
          ...(entry.payload === undefined ? {} : { payload: entry.payload }),
          note: "tape",
        });
    if (tape.at >= end) tape.playing = false;
  };

  const handle = async (method: string, path: string, body: unknown): Promise<unknown> => {
    const input = (body ?? {}) as Record<string, unknown>;
    if (method === "GET" && path === "/sim/state") return snapshot();
    if (method === "GET" && path === "/sim/methods") return methods;
    if (method === "GET" && path === "/sim/scenarios") return { scenarios, applied: [...applied] };
    if (method === "GET" && path === "/sim/catalogue") return catalogue;
    if (method === "POST" && path === "/sim/scenarios/apply") {
      const scenario = scenarios.find((one) => one.id === input.id);
      if (scenario === undefined)
        throw new HttpError(404, `No scenario called ${String(input.id)}`);
      applied.add(scenario.id);
      emit({ kind: "rule", note: `scenario ${scenario.id} applied` });
      return snapshot();
    }
    if (method === "PUT" && path === "/sim/rules") {
      if (!Array.isArray(body)) throw new HttpError(400, "Send a list of rules");
      rules = (body as Array<SimRule>).map((rule) => ({ ...rule, hits: 0 }));
      return snapshot();
    }
    if (method === "POST" && path === "/sim/rules") {
      const rule = body as SimRule;
      if (
        typeof rule?.id !== "string" ||
        typeof rule.match?.method !== "string" ||
        rule.action === undefined
      )
        throw new HttpError(400, "A rule needs an id, match.method and an action");
      rules = [...rules.filter((one) => one.id !== rule.id), { ...rule, hits: 0 }];
      return snapshot();
    }
    if (method === "DELETE" && path.startsWith("/sim/rules/")) {
      const id = decodeURIComponent(path.slice("/sim/rules/".length));
      rules = rules.filter((one) => one.id !== id);
      return snapshot();
    }
    if (method === "POST" && path === "/sim/clock") {
      if (input.step !== undefined) {
        if (tape !== null) {
          const next = tape.entries.find((entry) => entry.t > tape!.at);
          if (next !== undefined) advanceTape(next.t - tape.at);
        } else fakeCall();
        return snapshot();
      }
      const next = Number(input.scale);
      if (!Number.isFinite(next) || next < 0) throw new HttpError(400, "scale must be 0 or more");
      scale = next;
      emit({ kind: "clock", note: `scale ${scale}` });
      return snapshot();
    }
    if (method === "POST" && path === "/sim/connection") {
      if (input.action === "drop") {
        const targets = connections.filter(
          (one) => input.conn === undefined || one.conn === input.conn,
        );
        if (targets.length === 0 && input.conn !== undefined)
          throw new HttpError(404, `No connection ${String(input.conn)}`);
        for (const one of targets) closeConnection(one, 1500);
        return snapshot();
      }
      if (input.action === "offline") {
        const ms = Number(input.ms);
        if (!Number.isFinite(ms) || ms <= 0) throw new HttpError(400, "offline needs ms above 0");
        offlineUntil = Date.now() + ms;
        for (const one of connections) closeConnection(one, ms);
        emit({ kind: "connection", note: `offline ${ms} ms` });
        return snapshot();
      }
      if (input.action === "online") {
        goOnline();
        return snapshot();
      }
      throw new HttpError(400, "action must be drop, offline or online");
    }
    if (method === "POST" && path === "/sim/inject") {
      if (typeof input.method !== "string") throw new HttpError(400, "inject needs a method");
      for (const one of connections)
        emit({
          kind: "item",
          conn: one.conn,
          ...(one.person === undefined ? {} : { person: one.person }),
          method: input.method,
          payload: input.item,
          note: "injected",
        });
      return snapshot();
    }
    if (method === "POST" && path === "/sim/tape/record") {
      if (input.action === "start") {
        recording = {
          path:
            typeof input.path === "string" && input.path !== ""
              ? input.path
              : `tape-${Date.now()}.jsonl`,
          startedAt: Date.now(),
          entries: [],
        };
        emit({ kind: "tape", note: `recording to ${recording.path}` });
        return snapshot();
      }
      if (input.action === "stop") {
        if (recording === null) throw new HttpError(409, "Not recording");
        const header = {
          tape: 1,
          commit: "stub",
          seed: "stub",
          recordedAt: new Date(recording.startedAt).toISOString(),
        };
        const lines = [header, ...recording.entries].map((one) => JSON.stringify(one)).join("\n");
        NodeFS.mkdirSync(NodePath.dirname(NodePath.resolve(recording.path)), { recursive: true });
        NodeFS.writeFileSync(NodePath.resolve(recording.path), `${lines}\n`);
        emit({
          kind: "tape",
          note: `saved ${recording.entries.length} entries to ${recording.path}`,
        });
        recording = null;
        return snapshot();
      }
      throw new HttpError(400, "action must be start or stop");
    }
    if (method === "POST" && path === "/sim/tape/load") {
      const file = String(input.path ?? "");
      let entries: Array<TapeEntry>;
      let header: Record<string, unknown> = {
        tape: 1,
        commit: "stub",
        seed: "sample",
        recordedAt: new Date(started).toISOString(),
      };
      if (file === "sample") entries = sampleTape();
      else {
        const resolved = NodePath.resolve(file);
        if (!NodeFS.existsSync(resolved)) throw new HttpError(404, `No tape at ${resolved}`);
        const lines = NodeFS.readFileSync(resolved, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        header = lines[0] ?? header;
        entries = lines.slice(1) as unknown as Array<TapeEntry>;
      }
      tape = { path: file, header, entries, at: 0, playing: false };
      emit({ kind: "tape", note: `loaded ${entries.length} entries from ${file}` });
      return snapshot();
    }
    if (method === "POST" && path === "/sim/tape/unload") {
      tape = null;
      return snapshot();
    }
    if (method === "GET" && path === "/sim/tape") {
      if (tape === null) return { loaded: false };
      return {
        loaded: true,
        path: tape.path,
        header: tape.header,
        entries: tape.entries,
        at: tape.at,
        playing: tape.playing,
      };
    }
    if (method === "POST" && path === "/sim/tape/play") {
      if (tape === null) throw new HttpError(409, "Load a tape first");
      if (input.action === "play") tape.playing = true;
      else if (input.action === "pause") tape.playing = false;
      else if (input.action === "step") {
        const next = tape.entries.find((entry) => entry.t > tape!.at);
        if (next !== undefined) advanceTape(next.t - tape.at);
      } else if (input.action === "seek") {
        tape.at = Math.max(0, Number(input.t) || 0);
      } else throw new HttpError(400, "action must be play, pause, step or seek");
      return snapshot();
    }
    throw new HttpError(404, `No ${method} ${path} on the control API`);
  };

  const server = NodeHttp.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const origin = allowedOrigin(request.headers.origin);
    if (origin !== undefined) {
      response.setHeader("access-control-allow-origin", origin);
      response.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE");
      response.setHeader("access-control-allow-headers", "content-type");
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    const asset = request.method === "GET" ? panelAsset(url.pathname) : undefined;
    if (asset !== undefined) {
      response
        .writeHead(200, { "content-type": asset.type, "cache-control": "no-store" })
        .end(asset.body);
      return;
    }
    if (request.method === "GET" && url.pathname === "/sim/events") {
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        connection: "keep-alive",
      });
      response.write("retry: 1000\n\n");
      listeners.add(response);
      request.on("close", () => listeners.delete(response));
      return;
    }
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      let body: unknown;
      try {
        body = text === "" ? undefined : JSON.parse(text);
      } catch {
        response
          .writeHead(400, { "content-type": "application/json" })
          .end(JSON.stringify({ error: "Body is not JSON" }));
        return;
      }
      handle(request.method ?? "GET", url.pathname, body).then(
        (result) =>
          response
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify(result)),
        (error: unknown) => {
          const status = error instanceof HttpError ? error.status : 500;
          response
            .writeHead(status, { "content-type": "application/json" })
            .end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
        },
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${address.port}`,
    state: snapshot,
    setRate: (perSecond) => {
      rate = perSecond;
    },
    pump: (calls) => {
      reconnectDue();
      for (let index = 0; index < calls; index++) fakeCall();
    },
    close: async () => {
      stopTicker();
      for (const listener of listeners) listener.end();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url)) {
  const flag = (name: string) => {
    const index = process.argv.indexOf(`--${name}`);
    return index === -1 ? undefined : process.argv[index + 1];
  };
  const stub = await startStub({
    port: Number(flag("port") ?? 4870),
    rate: Number(flag("rate") ?? 20),
    instance: flag("instance") ?? "panel-stub",
  });
  console.log(`control: ${stub.url}`);
  console.log(`panel:   ${stub.url}/sim/panel`);
}
