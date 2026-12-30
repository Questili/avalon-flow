import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../../state/atom-registry";
import {
  avalonFilesDoneAtom,
  avalonFilesReportDone,
  avalonFilesUndoingAtom,
} from "./avalonFilesDone";

const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const done = () => appAtomRegistry.get(avalonFilesDoneAtom);
const undoing = (change: object | null) => appAtomRegistry.set(avalonFilesUndoingAtom, change);
const moved = (text: string) =>
  avalonFilesReportDone(target, { _tag: "done", text, batchId: "b-move" });

// No toast is on screen in any of these: the person is in a chat, or in another company.
describe("a Files change's Undo", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    undoing(null);
    appAtomRegistry.set(avalonFilesDoneAtom, null);
    vi.useRealTimers();
  });

  it("ends after eight seconds wherever the person went", () => {
    moved("Moved Brief.txt");
    vi.advanceTimersByTime(7_999);
    expect(done()?.text).toBe("Moved Brief.txt");
    vi.advanceTimersByTime(1);
    expect(done()).toBeNull();
  });

  it("gives the next change its own eight seconds", () => {
    moved("Moved Brief.txt");
    vi.advanceTimersByTime(5_000);
    moved("Moved Plan.txt");
    vi.advanceTimersByTime(7_999);
    expect(done()?.text).toBe("Moved Plan.txt");
    vi.advanceTimersByTime(1);
    expect(done()).toBeNull();
  });

  it("waits while its Undo is on its way, then starts over if it was called off", () => {
    moved("Moved Brief.txt");
    vi.advanceTimersByTime(5_000);
    undoing(done());
    vi.advanceTimersByTime(60_000);
    expect(done()?.text).toBe("Moved Brief.txt");
    undoing(null);
    vi.advanceTimersByTime(7_999);
    expect(done()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(done()).toBeNull();
  });

  it("goes when its company's session ends", async () => {
    moved("Moved Brief.txt");
    await avalonSessionEnds.end(EnvironmentId.make("env-2"), "sign_out");
    expect(done()).not.toBeNull();
    await avalonSessionEnds.end(target.environmentId, "sign_out");
    expect(done()).toBeNull();
  });
});
