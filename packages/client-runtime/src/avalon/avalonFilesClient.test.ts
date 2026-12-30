import type { AvalonFilesEvent } from "@t3tools/contracts/avalonFiles";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { avalonFilesRefreshTrigger } from "./avalonFilesClient.ts";

describe("avalonFilesRefreshTrigger", () => {
  it("reads a shown list again after a reconnect, even when the host's count starts over", () => {
    const live = Atom.make<AsyncResult.AsyncResult<AvalonFilesEvent, unknown>>(
      AsyncResult.initial(),
    );
    const session = Atom.make(1);
    const trigger = avalonFilesRefreshTrigger(live, session);
    const registry = AtomRegistry.make();
    const stop = registry.mount(trigger);
    const heard = (rev: number) =>
      registry.set(live, AsyncResult.success({ _tag: "changed", rev }));

    expect(registry.get(trigger)).toBeNull();
    heard(0);
    const first = registry.get(trigger);
    heard(1);
    const changed = registry.get(trigger);
    expect(changed).not.toEqual(first);
    // The connection came back: a new subscription counts from zero again.
    registry.set(session, 2);
    heard(0);
    expect([first, changed]).not.toContainEqual(registry.get(trigger));
    stop();
  });
});
