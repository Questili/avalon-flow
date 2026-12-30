import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonRefreshes } from "@t3tools/contracts/avalonRefresh";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { avalonRefreshTriggers } from "./avalonRefresh.ts";
import { createAvalonSessionEnds } from "./avalonSessionEnd.ts";

const target = {
  environmentId: EnvironmentId.make("env"),
  input: { orgId: AvalonOrgId.make("org") },
};

function setup() {
  const revisions = Atom.make<AsyncResult.AsyncResult<AvalonRefreshes, unknown>>(
    AsyncResult.initial(),
  );
  const elsewhere = Atom.make<AsyncResult.AsyncResult<AvalonRefreshes, unknown>>(
    AsyncResult.initial(),
  );
  const session = Atom.make(1);
  const ends = createAvalonSessionEnds();
  const triggers = avalonRefreshTriggers(
    ({ input }) => (input.orgId === target.input.orgId ? revisions : elsewhere),
    () => session,
    ends,
  );
  const registry = AtomRegistry.make();
  const heard = (revision: AvalonRefreshes) =>
    registry.set(revisions, AsyncResult.success(revision));
  return { registry, revisions, session, triggers, heard, ends };
}

describe("avalonRefreshTriggers", () => {
  it("moves a read's signal only when its own topic moves, or on a new session of an older host", () => {
    const { registry, revisions, session, triggers, heard } = setup();
    const memory = triggers("memory")(target);
    const company = triggers("company")(target);
    const other = triggers("memory")({ ...target, input: { orgId: AvalonOrgId.make("other") } });
    const unmount = [memory, company, other].map((atom) => registry.mount(atom));
    const read = () => [registry.get(memory), registry.get(company), registry.get(other)];
    expect(read()).toEqual(["0:0", "0:0", "0:0"]);
    // The first revisions are where things stand, not a change.
    heard({ memory: 3, company: 1 });
    expect(read()).toEqual(["0:0", "0:0", "0:0"]);
    heard({ memory: 4, company: 1, people: 9 });
    expect(read()).toEqual(["0:1", "0:0", "0:0"]);
    expect(registry.get(triggers.moves("memory")(target))).toBe(1);
    // Reconnecting, or a host that can't say, changes nothing.
    registry.set(revisions, AsyncResult.initial(true));
    expect(read()).toEqual(["0:1", "0:0", "0:0"]);
    heard({ memory: 4, company: 1 });
    expect(read()).toEqual(["0:1", "0:0", "0:0"]);
    // A host that doesn't name its run can't resume: each new session reads again.
    registry.set(session, 2);
    expect(read()).toEqual(["1:1", "1:0", "1:0"]);
    for (const stop of unmount) stop();
  });

  it("resumes across sessions on a host that names its run, and moves every topic in a new run", () => {
    const { registry, session, triggers, heard } = setup();
    const memory = triggers("memory")(target);
    const company = triggers("company")(target);
    const unmount = [memory, company].map((atom) => registry.mount(atom));
    const read = () => [registry.get(memory), registry.get(company)];
    heard({ memory: 3, company: 1, boot: "a" });
    expect(read()).toEqual(["0:0", "0:0"]);
    registry.set(session, 2);
    heard({ memory: 3, company: 1, boot: "a" });
    expect(read()).toEqual(["0:0", "0:0"]);
    // The host restarted: its numbers start over, and may even match the old ones.
    registry.set(session, 3);
    heard({ memory: 3, company: 1, boot: "b" });
    expect(read()).toEqual(["0:1", "0:1"]);
    for (const stop of unmount) stop();
  });

  it("keeps a move a read missed while nothing watched it", () => {
    const { registry, triggers, heard } = setup();
    const memory = triggers("memory")(target);
    const watched = registry.mount(memory);
    heard({ memory: 1 });
    const before = registry.get(memory);
    watched();
    heard({ memory: 2 });
    registry.mount(memory);
    expect(registry.get(memory)).not.toBe(before);
  });

  it("offers pins only when the host announces the topic, including revision zero", () => {
    const { registry, revisions, triggers, heard } = setup();
    const supported = triggers.hasTopic("pins")(target);
    const unmount = registry.mount(supported);
    expect(registry.get(supported)).toBe(false);
    heard({ people: 0 });
    expect(registry.get(supported)).toBe(false);
    heard({ people: 0, pins: 0 });
    expect(registry.get(supported)).toBe(true);
    registry.set(revisions, AsyncResult.initial(true));
    expect(registry.get(supported)).toBe(true);
    heard({ people: 1 });
    expect(registry.get(supported)).toBe(false);
    unmount();
  });

  it("keeps whether the host streams a read through a reconnect", () => {
    const { registry, revisions, triggers, heard } = setup();
    const pulse = triggers.serves("pulse")(target);
    const unmount = registry.mount(pulse);
    expect(registry.get(pulse)).toBeNull();
    heard({ streams: ["pulse"] });
    expect(registry.get(pulse)).toBe(true);
    // Reconnecting: what the host said still stands, so nothing reading it starts over.
    registry.set(revisions, AsyncResult.initial(true));
    expect(registry.get(pulse)).toBe(true);
    heard({});
    expect(registry.get(pulse)).toBe(false);
    unmount();
  });

  it("asks the host again when a read that waits on whether it streams is tried again", () => {
    let asked = 0;
    const revisions = Atom.make((): AsyncResult.AsyncResult<AvalonRefreshes, unknown> => {
      asked += 1;
      return AsyncResult.initial();
    });
    const triggers = avalonRefreshTriggers(
      () => revisions,
      () => Atom.make(1),
    );
    const registry = AtomRegistry.make();
    const pulse = triggers.serves("pulse")(target);
    const unmount = registry.mount(pulse);
    expect(registry.get(pulse)).toBeNull();
    expect(asked).toBe(1);
    registry.refresh(pulse);
    registry.get(pulse);
    expect(asked).toBe(2);
    unmount();
  });

  it("forgets what an ended session's host said, and only that host's, but keeps it through a lapse", async () => {
    const { registry, revisions, session, triggers, heard, ends } = setup();
    const other = { ...target, environmentId: EnvironmentId.make("other") };
    const memory = triggers("memory")(target);
    const watched = registry.mount(memory);
    // A new registry holds no nodes, so it reads only what the triggers themselves keep.
    const kept = (at: typeof target) => {
      const fresh = AtomRegistry.make();
      fresh.set(session, 3);
      return [fresh.get(triggers("memory")(at)), fresh.get(triggers.serves("pulse")(at))];
    };
    for (const at of [target, other]) {
      registry.get(triggers("memory")(at));
      registry.get(triggers.serves("pulse")(at));
    }
    heard({ memory: 1, boot: "a", streams: ["pulse"] });
    for (const at of [target, other]) {
      registry.get(triggers("memory")(at));
      registry.get(triggers.serves("pulse")(at));
    }
    const before = registry.get(memory);
    await ends.end(target.environmentId, "session_lapsed");
    expect(kept(target)).toEqual(["0:0", true]);

    await ends.end(target.environmentId, "sign_out");
    expect(kept(target)).toEqual(["2:0", null]);
    expect(kept(other)).toEqual(["0:0", true]);
    // A read still on screen hears the first revision since the end, not the wait for it.
    registry.set(revisions, AsyncResult.initial(true));
    expect(registry.get(memory)).toBe(before);
    heard({ memory: 2, boot: "a" });
    expect(registry.get(memory)).toBe("0:1");
    watched();
    // So does one shown again while the host has yet to answer.
    await ends.end(target.environmentId, "sign_out");
    registry.set(revisions, AsyncResult.initial(true));
    const again = registry.mount(memory);
    const waiting = registry.get(memory);
    heard({ memory: 3, boot: "a" });
    expect(registry.get(memory)).not.toBe(waiting);
    again();
  });
});
