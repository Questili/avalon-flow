import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { KIN_DROP_STEPS, kinDropCompanies, type KinDropStep } from "./kinCompanyDrop";

const a = "env-a" as EnvironmentId;
const b = "env-b" as EnvironmentId;

describe("kinDropCompanies", () => {
  it("drops everything the phone holds of the company", () => {
    expect(KIN_DROP_STEPS.map((step) => step.name)).toEqual([
      "outbox",
      "waiting",
      "cache",
      "drafts",
      "files",
      "notifications",
    ]);
  });

  it("clears two companies that end together, side by side", async () => {
    const dropped: string[] = [];
    const step = (name: string): KinDropStep => ({
      name,
      run: async (environmentId) => void dropped.push(`${name}:${environmentId}`),
    });
    await kinDropCompanies([a, b], [step("outbox"), step("cache")]);
    expect(dropped.toSorted()).toEqual([
      "cache:env-a",
      "cache:env-b",
      "outbox:env-a",
      "outbox:env-b",
    ]);
  });

  it("one step that fails or stalls holds none of the others", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ran: string[] = [];
    await kinDropCompanies(
      [a],
      [
        { name: "outbox", run: () => Promise.reject(new Error("disk")) },
        { name: "cache", run: async () => void ran.push("cache") },
      ],
    );
    expect(ran).toEqual(["cache"]);
    const stalled = kinDropCompanies(
      [a],
      [
        { name: "cache", run: () => new Promise<void>(() => {}) },
        { name: "drafts", run: async () => void ran.push("drafts") },
      ],
    );
    await Promise.resolve();
    expect(ran).toEqual(["cache", "drafts"]);
    void stalled;
    // A stalled step for the first company holds nothing of the second.
    const dropped: string[] = [];
    const bothStalled = kinDropCompanies(
      [a, b],
      [
        {
          name: "cache",
          run: (environmentId) =>
            environmentId === a ? new Promise<void>(() => {}) : Promise.resolve(),
        },
        { name: "drafts", run: async (environmentId) => void dropped.push(environmentId) },
      ],
    );
    await Promise.resolve();
    expect(dropped.toSorted()).toEqual(["env-a", "env-b"]);
    void bothStalled;
    warn.mockRestore();
  });
});
