import { describe, expect, it, vi } from "vite-plus/test";

const loads = vi.hoisted(() => ({ task: 0 }));
vi.mock(import("./KinWorkItemSheet"), () => {
  loads.task += 1;
  return {} as never;
});

import { fakeTimers, render, stubGlobal } from "../../test/render";
import { kinLazy } from "./KinLazy";
import { kinLoadOnIntent, useKinLoadAhead, useKinNextTaskCode } from "./kinNextCode";

// It loads ahead once per page for each load, so every case below brings its own.
function counted() {
  const seen = { loads: 0 };
  const load = async () => {
    seen.loads += 1;
  };
  return { seen, load };
}

async function screenLoadingAhead(load: () => Promise<unknown>, afterNetwork?: "quiet") {
  function Rows() {
    useKinLoadAhead(true, load, afterNetwork);
    return <p>Invented task rows</p>;
  }
  // A bare hook probe; nothing here navigates.
  return render(<Rows />, { router: false });
}

// The page's resource timing, as the test says it: each `arrive` is one request finishing.
function resourceTiming() {
  const watching = new Set<PerformanceObserverCallback>();
  class TestPerformanceObserver {
    readonly callback: PerformanceObserverCallback;
    constructor(callback: PerformanceObserverCallback) {
      this.callback = callback;
    }
    observe() {
      watching.add(this.callback);
    }
    disconnect() {
      watching.delete(this.callback);
    }
  }
  const stub = stubGlobal("PerformanceObserver", TestPerformanceObserver);
  const arrive = (path: string) => {
    const list = { getEntries: () => [{ name: new URL(path, location.href).href }] };
    for (const callback of watching) callback(list as never, null as never);
  };
  return {
    watching: () => watching.size,
    // One request every 250 ms for `ms`, as a page still fetching does; the last one arrives at the end.
    keepArriving(path: string, ms: number) {
      for (let at = 0; at < ms; at += 250) {
        vi.advanceTimersByTime(250);
        arrive(path);
      }
    },
    [Symbol.dispose]: () => stub[Symbol.dispose](),
  };
}

// The browser asking to save data, for as long as the test holds it.
function savingData() {
  vi.stubGlobal("navigator", { ...navigator, connection: { saveData: true } });
  return { [Symbol.dispose]: () => vi.unstubAllGlobals() };
}

describe("loading the task's code ahead", () => {
  it("loads only the task's code once the screen with task rows is idle", async () => {
    function TaskRows() {
      useKinNextTaskCode(true);
      return <p>Invented task rows</p>;
    }
    await using _screen = await render(<TaskRows />);
    await expect.poll(() => loads.task, { timeout: 5_000 }).toBe(1);
  });

  it("loads once the page is idle", async () => {
    const { seen, load } = counted();
    // The first render asks for idle time; the test moves the clock on by hand.
    using _clock = fakeTimers();
    await using _screen = await screenLoadingAhead(load);
    expect(seen.loads).toBe(0);
    vi.advanceTimersByTime(3_000);
    expect(seen.loads).toBe(1);
  });

  it("loads nothing once a tap came first", async () => {
    const { seen, load } = counted();
    // The first render asks for idle time; the test moves the clock on by hand.
    using _clock = fakeTimers();
    await using _screen = await screenLoadingAhead(load);
    dispatchEvent(new PointerEvent("pointerdown"));
    vi.advanceTimersByTime(10_000);
    expect(seen.loads).toBe(0);
  });

  it("loads nothing when the browser asks to save data", async () => {
    const { seen, load } = counted();
    using _saving = savingData();
    // The first render asks for idle time; the test moves the clock on by hand.
    using _clock = fakeTimers();
    await using _screen = await screenLoadingAhead(load);
    vi.advanceTimersByTime(10_000);
    expect(seen.loads).toBe(0);
  });

  it("waits while the page's own files keep arriving, and loads once they stop", async () => {
    const { seen, load } = counted();
    using timing = resourceTiming();
    // The first render asks for idle time; the test moves the clock on by hand.
    using _clock = fakeTimers();
    await using _screen = await screenLoadingAhead(load, "quiet");
    // From the first render, so there is no quiet gap whenever the page goes idle.
    timing.keepArriving("/assets/invented-still-arriving.js", 10_000);
    expect(timing.watching()).toBe(1);
    expect(seen.loads).toBe(0);
    // Under half a second since the last file.
    vi.advanceTimersByTime(250);
    expect(seen.loads).toBe(0);

    // Past half a second, at the next check.
    vi.advanceTimersByTime(500);
    expect(seen.loads).toBe(1);
    expect(timing.watching()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(seen.loads).toBe(1);
  });

  it("doesn't wait on the page's API calls, which may never stop", async () => {
    const { seen, load } = counted();
    using timing = resourceTiming();
    // The first render asks for idle time; the test moves the clock on by hand.
    using _clock = fakeTimers();
    await using _screen = await screenLoadingAhead(load, "quiet");
    // Idle within 3 s of the first render, then half a second with no files of its own.
    timing.keepArriving("/api/invented-poll", 4_000);
    expect(seen.loads).toBe(1);
    expect(timing.watching()).toBe(0);
  });

  it("gives up after a minute of the page's own files still arriving, and loads nothing", async () => {
    const { seen, load } = counted();
    using timing = resourceTiming();
    // The first render asks for idle time; the test moves the clock on by hand.
    using _clock = fakeTimers();
    await using _screen = await screenLoadingAhead(load, "quiet");
    // The minute starts when the page goes idle, within 3 s of the first render.
    timing.keepArriving("/assets/invented-still-arriving.js", 64_000);
    expect(timing.watching()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(seen.loads).toBe(0);
  });

  it("loads nothing on quiet idle once a key came first", async () => {
    const { seen, load } = counted();
    using _timing = resourceTiming();
    using _clock = fakeTimers();
    await using _screen = await screenLoadingAhead(load, "quiet");
    dispatchEvent(new KeyboardEvent("keydown", { key: "k" }));
    vi.advanceTimersByTime(10_000);
    expect(seen.loads).toBe(0);
  });

  it("loads on intent once and skips intent loads when saveData is true", async () => {
    let imports = 0;
    const Part = kinLazy(async () => {
      imports += 1;
      return { default: () => null };
    });

    {
      using _saving = savingData();
      kinLoadOnIntent(() => Part.load());
      await Promise.resolve();
      expect(imports).toBe(0);
    }

    kinLoadOnIntent(() => Part.load());
    kinLoadOnIntent(() => Part.load());
    await Promise.resolve();
    expect(imports).toBe(1);
  });
});
