import { describe, expect, it, vi } from "vite-plus/test";

const loads = vi.hoisted(() => ({ task: 0 }));
vi.mock(import("./KinWorkItemSheet"), () => {
  loads.task += 1;
  return {} as never;
});

import { render } from "../../test/render";

// Each case gets the module fresh: it loads ahead at most once per page.
async function screenWithTaskRows() {
  vi.resetModules();
  loads.task = 0;
  const { useKinNextTaskCode } = await import("./kinNextCode");
  function TaskRows() {
    useKinNextTaskCode(true);
    return <p>Invented task rows</p>;
  }
  return render(<TaskRows />);
}

const idle = () => new Promise<void>((resolve) => requestIdleCallback(() => resolve()));

// The browser asking to save data, for as long as the test holds it.
function savingData() {
  vi.stubGlobal("navigator", { ...navigator, connection: { saveData: true } });
  return { [Symbol.dispose]: () => vi.unstubAllGlobals() };
}

describe("loading the task's code ahead", () => {
  it("loads only the task's code once the screen with task rows is idle", async () => {
    await using _screen = await screenWithTaskRows();
    await expect.poll(() => loads.task, { timeout: 5_000 }).toBe(1);
  });

  it("loads nothing once a tap came first", async () => {
    await using _screen = await screenWithTaskRows();
    dispatchEvent(new PointerEvent("pointerdown"));
    await idle();
    await idle();
    expect(loads.task).toBe(0);
  });

  it("loads nothing when the browser asks to save data", async () => {
    using _saving = savingData();
    await using _screen = await screenWithTaskRows();
    await idle();
    await idle();
    expect(loads.task).toBe(0);
  });
});
