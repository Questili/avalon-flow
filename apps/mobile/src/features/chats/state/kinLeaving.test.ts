import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { appAtomRegistry } from "../../../state/atom-registry";
import { kinLeavingAtom, kinLetGo, kinSignOutThenEnd } from "./kinLeaving";

const studio = EnvironmentId.make("studio-desktop");

describe("kinLetGo", () => {
  it("hides a computer while it is let go, then not: done, or failed", async () => {
    for (const outcome of ["done", "failed"] as const) {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const letting = kinLetGo([studio], () => promise);
      expect(appAtomRegistry.get(kinLeavingAtom), outcome).toEqual([studio]);
      if (outcome === "done") resolve();
      else reject(new Error("removal failed"));
      await letting.catch(() => undefined);
      // Signed out, then joined again as someone else: the same id shows again.
      expect(appAtomRegistry.get(kinLeavingAtom), outcome).toEqual([]);
    }

    // A team's computers hide together; one that fails doesn't keep the rest from going.
    const spare = EnvironmentId.make("spare-laptop");
    const removed: Array<EnvironmentId> = [];
    const letting = kinLetGo([studio, spare], async (id) => {
      expect(appAtomRegistry.get(kinLeavingAtom)).toContain(spare);
      removed.push(id);
      if (id === studio) throw new Error("removal failed");
    });
    await expect(letting).rejects.toThrow("removal failed");
    expect(removed).toEqual([studio, spare]);
    expect(appAtomRegistry.get(kinLeavingAtom)).toEqual([]);
  });
});

describe("kinSignOutThenEnd", () => {
  it("signs out on the host first, then drops the phone's copy, reached or not", async () => {
    const steps: Array<string> = [];
    const end = async () => void steps.push("end");
    // Reached: the host signed this phone out, then its copy went.
    expect(
      await kinSignOutThenEnd(async () => {
        steps.push("sign out");
        return true;
      }, end),
    ).toBe(true);
    expect(steps).toEqual(["sign out", "end"]);
    // Unreachable, by refusal or by a failed request: the copy still goes, and the caller is told.
    steps.length = 0;
    expect(await kinSignOutThenEnd(async () => false, end)).toBe(false);
    expect(await kinSignOutThenEnd(() => Promise.reject(new Error("offline")), end)).toBe(false);
    expect(steps).toEqual(["end", "end"]);
  });
});
