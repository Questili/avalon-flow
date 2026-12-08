import { describe, expect, it, vi } from "vite-plus/test";

const loads = vi.hoisted(() => ({ task: 0 }));
vi.mock(import("./KinWorkItemSheet"), () => {
  loads.task += 1;
  return {} as never;
});

import { render } from "../../test/render";
import { useKinLoadAhead, useKinNextTaskCode } from "./kinNextCode";

// A busy test browser may never go idle; the code under test gives up waiting after 3 s too.
const idle = () =>
  new Promise<void>((resolve) => requestIdleCallback(() => resolve(), { timeout: 500 }));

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
  return render(<Rows />);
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
    await using _screen = await screenLoadingAhead(load);
    await expect.poll(() => seen.loads, { timeout: 5_000 }).toBe(1);
  });

  it("loads nothing once a tap came first", async () => {
    const { seen, load } = counted();
    await using _screen = await screenLoadingAhead(load);
    dispatchEvent(new PointerEvent("pointerdown"));
    await idle();
    await idle();
    expect(seen.loads).toBe(0);
  });

  it("loads nothing when the browser asks to save data", async () => {
    const { seen, load } = counted();
    using _saving = savingData();
    await using _screen = await screenLoadingAhead(load);
    await idle();
    await idle();
    expect(seen.loads).toBe(0);
  });

  it("waits for the page's own requests to go quiet when asked to", async () => {
    const { seen, load } = counted();
    await using _screen = await screenLoadingAhead(load, "quiet");
    await idle();
    await fetch(`/assets/invented-still-arriving.js?${Math.random()}`).catch(() => undefined);
    await idle();
    expect(seen.loads).toBe(0);
    await expect.poll(() => seen.loads, { timeout: 12_000, interval: 250 }).toBe(1);
  });

  it("doesn't wait on the page's API calls, which may never stop", async () => {
    const { seen, load } = counted();
    let calling = true;
    const call = async () => {
      while (calling) await fetch(`/api/invented-poll?${Math.random()}`).catch(() => undefined);
    };
    void call();
    try {
      await using _screen = await screenLoadingAhead(load, "quiet");
      await expect.poll(() => seen.loads, { timeout: 12_000, interval: 250 }).toBe(1);
    } finally {
      calling = false;
    }
  });
});
