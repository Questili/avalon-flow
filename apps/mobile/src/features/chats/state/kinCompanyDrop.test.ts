import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { KIN_DROP_STEPS, kinDropCompanies, type KinDropStep } from "./kinCompanyDrop";

const a = "env-a" as EnvironmentId;
const b = "env-b" as EnvironmentId;

describe("kinDropCompanies", () => {
  it("drops the outbox first, then everything else the phone holds of the company", () => {
    expect(KIN_DROP_STEPS.map((step) => step.name)).toEqual([
      "outbox",
      "waiting",
      "cache",
      "drafts",
      "files",
      "notifications",
    ]);
  });

  it("clears two companies that end together, each step finishing before the next starts", async () => {
    const log: string[] = [];
    const slow = (name: string): KinDropStep => ({
      name,
      run: async (environmentId) => {
        log.push(`${name}:${environmentId}:start`);
        await Promise.resolve();
        log.push(`${name}:${environmentId}:done`);
      },
    });
    await kinDropCompanies([a, b], [slow("outbox"), slow("cache")]);
    expect(log).toEqual([
      "outbox:env-a:start",
      "outbox:env-a:done",
      "cache:env-a:start",
      "cache:env-a:done",
      "outbox:env-b:start",
      "outbox:env-b:done",
      "cache:env-b:start",
      "cache:env-b:done",
    ]);
  });

  it("goes on with the rest when one step fails", async () => {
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
    warn.mockRestore();
  });
});
