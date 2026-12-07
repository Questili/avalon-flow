import { describe, expect, it } from "vite-plus/test";
import { readCatalogue } from "../catalogue/index.ts";
import { listScenarios, type ScenarioModule } from "../core/scenarios.ts";
import type { CatalogueEntry, SimScenario } from "../types.ts";
import { roleMatrix } from "./variants.ts";
import { planPhone } from "../phone/plan.ts";
import { sweepModules } from "./sweep.ts";
import { locator } from "./witness.ts";
import { expectRefusal } from "./reverse.ts";
import { RpcFailure } from "../../kin-verify/rpc.ts";

const entry = (id: string, extra: Partial<CatalogueEntry> = {}): CatalogueEntry => ({
  id,
  state: "loading",
  roles: ["lead", "teammate"],
  surface: "web",
  source: "example.ts:1",
  screen: "Project notes",
  reach: "notes",
  cause: "fixture",
  ...extra,
});

const base: SimScenario = {
  id: "fixture.notes-loading",
  title: "Project notes loading",
  covers: ["visible", "restricted", "native"],
  as: "owner",
  open: { web: "notes", phone: "Notes" },
  settle: { text: "status=Loading project notes" },
};
const catalogue = [
  entry("visible"),
  entry("restricted", { roles: ["owner"] }),
  entry("native", { surface: "phone" }),
];
const wrap = (scenario: SimScenario): ReadonlyArray<ScenarioModule> => [
  { scenario, path: "example.ts" },
];

describe("role derivation", () => {
  it("selects by surface and role and refuses a prose native route", () => {
    const { variants, pending } = roleMatrix(wrap(base), catalogue);
    expect(
      variants.map(({ scenario }) => ({
        as: scenario.as,
        covers: scenario.covers,
        open: scenario.open,
        rules: scenario.rules,
        witness: scenario.webProof?.witness,
      })),
    ).toEqual([
      {
        as: "lead",
        covers: ["visible"],
        open: { web: "notes" },
        rules: undefined,
        witness: [{ target: "role:status:Loading project notes", scroll: true }],
      },
      {
        as: "teammate",
        covers: ["visible"],
        open: { web: "notes" },
        rules: undefined,
        witness: [{ target: "role:status:Loading project notes", scroll: true }],
      },
    ]);
    expect(pending.map(({ surface, covers }) => ({ surface, covers }))).toEqual([
      { surface: "phone", covers: ["native"] },
      { surface: "phone", covers: ["native"] },
    ]);
  });

  it("deduplicates equivalent claims and keeps excluded and wrong-role claims out", () => {
    const { variants, pending } = roleMatrix(
      wrap({
        ...base,
        covers: ["legacy-visible", "also-visible", "legacy-restricted", "legacy-native", "removed"],
      }),
      catalogue,
      {
        "legacy-visible": { id: "visible" },
        "also-visible": { id: "visible" },
        "legacy-restricted": { id: "restricted" },
        "legacy-native": { id: "native" },
        removed: { excluded: "not a visible state" },
      },
    );
    expect(variants.map(({ scenario }) => [scenario.as, scenario.covers])).toEqual([
      ["lead", ["visible"]],
      ["teammate", ["visible"]],
    ]);
    expect(pending.map(({ surface, covers }) => [surface, covers])).toEqual([
      ["phone", ["native"]],
      ["phone", ["native"]],
    ]);
  });

  it("does not credit a static pre-tap label as pending or duplicate one witness across different states", () => {
    const pending = { ...base, id: "fixture.save-pending", settle: { text: "Save" } };
    expect(roleMatrix(wrap(pending), catalogue).variants).toHaveLength(0);
    const { variants, pending: missing } = roleMatrix(
      wrap({ ...base, covers: ["visible", "other"] }),
      [...catalogue, entry("other", { source: "example.ts:2" })],
    );
    expect(variants.map(({ scenario }) => scenario.covers)).toEqual([["visible"], ["visible"]]);
    expect(
      missing.every(
        ({ covers, reason }) => covers[0] === "other" && reason.includes("separate witnesses"),
      ),
    ).toBe(true);
  });

  it("rejects authority replacements, another actor's rule, and unsupported steps", () => {
    expect(
      roleMatrix(
        wrap({
          ...base,
          rules: [
            {
              id: "forged",
              match: { method: "kin.access.me" },
              action: { kind: "replace", value: { access: "owner" } },
            },
          ],
        }),
        catalogue,
      ).variants,
    ).toEqual([]);
    expect(
      roleMatrix(
        wrap({
          ...base,
          rules: [
            {
              id: "wrong",
              match: { method: "kin.work.project", person: "arjun" },
              action: { kind: "hang" },
            },
          ],
        }),
        catalogue,
      ).variants,
    ).toEqual([]);
    expect(
      roleMatrix(wrap({ ...base, steps: [{ do: "tap", target: "key=Esc" }] }), catalogue).variants,
    ).toEqual([]);
  });

  it("translates known locator dialects and fails closed on unsupported regex syntax", () => {
    expect(locator('role=button[name="Open"]')).toBe("role:button:Open");
    expect(locator("partial=Partial text")).toBe("contains:Partial text");
    expect(locator("role=button[name=/^Add/]")).toBeUndefined();
  });

  it("withholds copied payloads, fake refusals, and hidden setup independently of the method", () => {
    for (const action of [
      { kind: "replace", value: { can: { edit: true } } },
      { kind: "fail", error: { reason: "not_allowed" } },
      { kind: "hang" },
    ] as const) {
      const { variants, pending } = roleMatrix(
        wrap({
          ...base,
          webProof: {
            setupAfter: {
              anchor: { target: "text:Project notes" },
              rules: [{ id: "inherited", match: { method: "kin.work.project" }, action }],
            },
          },
        }),
        catalogue,
      );
      expect(variants).toEqual([]);
      expect(pending.some(({ reason }) => reason.includes("owner fixture"))).toBe(true);
    }
  });

  it("offers only native variants preflighted on the actual viewer, without owner rules", () => {
    const phone = { ...base, open: { phone: "kin/settings" }, settle: { text: "Project notes" } };
    const { variants } = roleMatrix(wrap(phone), catalogue);
    expect(variants.map(({ scenario }) => scenario.id)).toEqual([
      "fixture.notes-loading.as-lead.phone",
      "fixture.notes-loading.as-teammate.phone",
    ]);
    for (const { scenario } of variants) {
      const plan = planPhone(scenario, "kin");
      expect(plan.scenario.as).toBe(scenario.as);
      expect(plan.scenario.rules).toBeUndefined();
      expect(plan.scenario.setup).toBe(scenario.setup);
    }
    expect(
      roleMatrix(wrap({ ...phone, settle: { text: "role=button:Owner's edit" } }), catalogue)
        .variants,
    ).toHaveLength(0);
  });

  it("keeps the audited impossible variants out and does not synthesize authority", async () => {
    const scenarios = (await listScenarios()).map((module) => module.scenario);
    const ids = new Set(scenarios.map((one) => one.id));
    expect(ids.size).toBe(scenarios.length);
    for (const id of [
      "other.marketing.source-badge.as-lead",
      "settings.company-template-open.as-teammate",
      "work.project-page.history-more.as-teammate",
      "clients.deal-page-quote-pending.as-lead",
      "docs-files.list-invalid.as-lead",
    ])
      expect(ids.has(id), id).toBe(false);
    const byId = new Map(readCatalogue().map((one) => [one.id, one]));
    for (const role of ["co-owner", "lead", "teammate"] as const) {
      expect(sweepModules(role)).toHaveLength(40);
      const derived = scenarios.filter(
        (one) => one.id.endsWith(`.as-${role}`) && one.open.web && !one.id.startsWith("roles."),
      );
      expect(derived.length).toBeGreaterThanOrEqual(0);
      for (const one of derived) {
        expect(one.as).toBe(role);
        expect(one.rules).toBeUndefined();
        expect(one.webProof?.setupAfter).toBeUndefined();
        expect(one.covers.every((id) => byId.get(id)?.roles.includes(role))).toBe(true);
      }
    }
  });
});

it("does not mistake a success, different refusal, or failed connection for a privacy refusal", async () => {
  await expect(
    expectRefusal(Promise.reject(new RpcFailure({ reason: "not_found" })), "reason", "not_found"),
  ).resolves.toBeUndefined();
  await expect(
    expectRefusal(Promise.resolve({ secret: "fixture" }), "reason", "not_found"),
  ).rejects.toThrow("successful RPC");
  await expect(
    expectRefusal(Promise.reject(new RpcFailure({ reason: "unavailable" })), "reason", "not_found"),
  ).rejects.toThrow("unavailable");
  await expect(
    expectRefusal(Promise.reject(new Error("disconnected")), "reason", "not_found"),
  ).rejects.toThrow("disconnected");
});
