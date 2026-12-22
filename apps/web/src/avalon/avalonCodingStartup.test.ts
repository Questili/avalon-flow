import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { startCodingServicesOnCodingScreen } from "./avalonCodingStartup";

/** A router as far as the start-up reads it: where it is, and a way to move. */
function fakeRouter(pathname: string) {
  const listeners: Array<() => void> = [];
  const router = {
    state: { location: { pathname } },
    subscribe: (_event: string, listener: () => void) => {
      listeners.push(listener);
      return () => undefined;
    },
  };
  const go = async (next: string) => {
    router.state.location.pathname = next;
    for (const listener of listeners) listener();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { router: router as never, go };
}

describe("coding services start on the first coding screen", () => {
  it("waits on company screens, and retries one whose code failed on the next coding screen", async () => {
    const calls = { flaky: 0, steady: 0 };
    let online = false;
    const { router, go } = fakeRouter("/avalon");
    startCodingServicesOnCodingScreen(router, mSource, [
      async () => {
        calls.flaky += 1;
        if (!online) throw new TypeError("Failed to fetch dynamically imported module");
      },
      async () => {
        calls.steady += 1;
      },
    ]);
    expect(calls).toEqual({ flaky: 0, steady: 0 });

    await go("/pull-requests");
    expect(calls).toEqual({ flaky: 1, steady: 1 });

    online = true;
    await go("/issues");
    expect(calls).toEqual({ flaky: 2, steady: 1 });

    await go("/pull-requests");
    expect(calls).toEqual({ flaky: 2, steady: 1 });
  });
});
