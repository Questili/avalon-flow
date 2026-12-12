// oxlint-disable effecttsgo/global-date -- records real traffic times, separate from the simulation clock.
import * as Effect from "effect/Effect";
import type { SimEvent, SimState } from "../types.ts";
import { HttpRules } from "./http.ts";
import { SimClock } from "./clock.ts";
import { TapeStore } from "./tape.ts";
import { methods } from "./methods.ts";
import { methodMatches, payloadMatches, RuleBook } from "./rules.ts";

type EventInput = Omit<SimEvent, "at" | "seq" | "size">;
type Connection = SimState["connections"][number];
type Injection = {
  readonly method: RegExp;
  readonly payloadContains?: unknown;
  readonly item: unknown;
};

export const matchesInjection = (method: string, payload: unknown, injection: Injection) =>
  injection.method.test(method) && payloadMatches(payload, injection.payloadContains);

export class Simulator {
  readonly rules = new RuleBook();
  readonly httpRules = new HttpRules();
  readonly clock: SimClock;
  readonly tape = new TapeStore();
  private sequence = 0;
  private eventCount = 0;
  private connections = new Map<
    string,
    {
      readonly data: Connection;
      readonly drop: () => void;
      readonly inject: (injection: Injection) => Effect.Effect<number>;
    }
  >();
  private listeners = new Set<(event: SimEvent) => void>();
  private offlineDeadline: number | null = null;
  private upgradeDelay = 0;
  private stalledUntil = new Map<string, number>();
  private clientNetwork = { offline: false, revision: 0 };

  readonly instance: string | undefined;

  constructor(instance?: string, clock = new SimClock()) {
    this.instance = instance;
    this.clock = clock;
  }

  recordTape(path: string, info: { readonly commit: string; readonly seed: string }) {
    this.tape.start(path, info);
    for (const { data } of this.connections.values()) {
      this.emit({ ...data, kind: "connection", note: "open" });
    }
    this.emit({ kind: "tape", note: "recording started" });
  }

  get offlineUntil() {
    return this.offlineDeadline !== null && this.offlineDeadline > Date.now()
      ? this.offlineDeadline
      : null;
  }

  get delayUpgradeMs() {
    return this.upgradeDelay;
  }

  onEvent(listener: (event: SimEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: EventInput) {
    if (this.listeners.size === 0 && !this.tape.active) return;
    const data: SimEvent = {
      ...event,
      seq: ++this.eventCount,
      at: Date.now(),
      ...(event.payload === undefined
        ? {}
        : { size: Buffer.byteLength(JSON.stringify(event.payload)) }),
    };
    if (this.tape.active) {
      try {
        this.tape.capture(data);
      } catch (error) {
        this.tape.stop();
        this.emit({
          kind: "tape",
          note: `recording stopped: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    for (const listener of this.listeners) listener(data);
  }

  open(
    person: string | undefined,
    drop: () => void,
    inject: (injection: Injection) => Effect.Effect<number>,
    surface?: string,
  ) {
    const conn = String(++this.sequence);
    const data = {
      conn,
      since: Date.now(),
      ...(person === undefined ? {} : { person }),
      ...(surface === undefined ? {} : { surface }),
    };
    this.connections.set(conn, { data, drop, inject });
    this.emit({ ...data, kind: "connection", note: "open" });
    return data;
  }

  close(conn: string) {
    const connection = this.connections.get(conn);
    if (connection === undefined) return;
    this.connections.delete(conn);
    this.stalledUntil.delete(conn);
    this.emit({ ...connection.data, kind: "connection", note: "close" });
  }

  drop(conn?: string) {
    let dropped = 0;
    for (const [id, connection] of this.connections) {
      if (conn === undefined || conn === id) {
        connection.drop();
        dropped++;
      }
    }
    return dropped;
  }

  stall(ms: number, conn?: string) {
    let count = 0;
    const until = Date.now() + ms;
    for (const id of this.connections.keys()) {
      if (conn !== undefined && conn !== id) continue;
      if (ms > 0) this.stalledUntil.set(id, until);
      else this.stalledUntil.delete(id);
      this.emit({ kind: "connection", note: ms > 0 ? "stall" : "unstall", conn: id, ms });
      count++;
    }
    return count;
  }

  isStalled(conn: string) {
    return (this.stalledUntil.get(conn) ?? 0) > Date.now();
  }

  setClientOffline(offline: boolean) {
    this.clientNetwork = { offline, revision: this.clientNetwork.revision + 1 };
    this.emit({
      kind: "connection",
      note: offline ? "client offline requested" : "client online requested",
    });
  }

  offline(ms: number) {
    this.offlineDeadline = Date.now() + ms;
    this.emit({ kind: "connection", note: "offline", ms });
    this.drop();
  }

  online() {
    this.offlineDeadline = null;
    this.upgradeDelay = 0;
    this.stall(0);
    if (this.clientNetwork.offline) this.setClientOffline(false);
    this.emit({ kind: "connection", note: "online" });
  }

  slowUpgrade(ms: number) {
    this.upgradeDelay = ms;
    this.emit({ kind: "connection", note: "slow-upgrade", ms });
  }

  step() {
    const stepped = this.clock.step();
    if (!stepped) this.tape.step(this.clock.position);
    this.emit({ kind: "clock", note: "step" });
  }

  setScale(scale: number) {
    this.clock.setScale(scale);
    this.emit({ kind: "clock", note: `scale ${scale}` });
  }

  async inject(pattern: string, item: unknown, payloadContains?: unknown) {
    const injection = { method: methodMatches(pattern), payloadContains, item };
    const counts = await Effect.runPromise(
      Effect.forEach(this.connections.values(), ({ inject }) => inject(injection), {
        concurrency: "unbounded",
      }),
    );
    return counts.reduce((sum, n) => sum + n, 0);
  }

  state(): SimState & {
    readonly clientNetwork: { readonly offline: boolean; readonly revision: number };
    readonly httpRules: HttpRules["state"];
    readonly stalled: Readonly<Record<string, number>>;
  } {
    const rules = this.rules.counters;
    return {
      ...(this.instance === undefined ? {} : { instance: this.instance }),
      mode: rules.some(({ action }) => action.kind === "tape")
        ? "taped"
        : rules.some(({ action }) => action.kind === "synth")
          ? "synthetic"
          : rules.length > 0
            ? "shaped"
            : "live",
      rules,
      httpRules: this.httpRules.state,
      clientNetwork: this.clientNetwork,
      stalled: Object.fromEntries([...this.stalledUntil].filter(([conn]) => this.isStalled(conn))),
      ruleHits: this.rules.observations,
      tape: {
        ...this.tape.state,
        ...(this.tape.state.loaded
          ? { at: this.tape.cursor(this.clock.position)!, playing: this.clock.scale > 0 }
          : {}),
      },
      clock: { scale: this.clock.scale },
      connections: [...this.connections.values()].map(({ data }) => data),
      offlineUntil: this.offlineUntil,
      methods: methods.map(({ method }) => method),
    };
  }
}
