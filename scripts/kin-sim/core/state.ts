// @effect-diagnostics globalDate:off - reports when the simulator saw each connection.
import type { SimState } from "../types.ts";
import { methods } from "./methods.ts";
import { RuleBook } from "./rules.ts";

export class Simulator {
  readonly rules = new RuleBook();
  private sequence = 0;
  private connections = new Map<string, NonNullable<SimState["connections"][number]>>();

  open(person: string | undefined) {
    const conn = String(++this.sequence);
    this.connections.set(conn, {
      conn,
      since: Date.now(),
      ...(person === undefined ? {} : { person }),
    });
    return conn;
  }

  close(conn: string) {
    this.connections.delete(conn);
  }

  state(): SimState {
    const rules = this.rules.active;
    return {
      mode: rules.some(({ action }) => action.kind === "tape")
        ? "taped"
        : rules.some(({ action }) => action.kind === "synth")
          ? "synthetic"
          : rules.length > 0
            ? "shaped"
            : "live",
      rules,
      tape: { loaded: null, recording: null },
      clock: { scale: 1 },
      connections: [...this.connections.values()],
      methods,
    };
  }
}
