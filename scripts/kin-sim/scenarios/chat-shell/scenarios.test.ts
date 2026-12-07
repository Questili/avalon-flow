import { expect, it } from "vite-plus/test";
import { listScenarios } from "../../core/scenarios.ts";
import phoneCatalogue from "../../catalogue/phone.json" with { type: "json" };
import webKinCatalogue from "../../catalogue/web-kin.json" with { type: "json" };
import webCatalogue from "../../catalogue/web.json" with { type: "json" };
import { phoneCase, problemRule } from "./phone.ts";
import { waitingRules } from "./fixture.ts";
import { webCases } from "./web-cases.ts";
import { detailCases } from "./web-detail-cases.ts";
import { feedCases } from "./web-feed-cases.ts";
import { rowCases } from "./web-row-cases.ts";

it("discovers each phone entry once with a role and a native path or steps, never a web URL", async () => {
  const scenarios = (await listScenarios(import.meta.dirname)).map(({ scenario }) => scenario);
  const phone = scenarios.filter((scenario) => scenario.open.phone !== undefined);
  expect(phone).toHaveLength(508);
  expect(new Set(phone.map((scenario) => scenario.covers[0])).size).toBe(508);
  const byId = new Map(phoneCatalogue.map((entry) => [entry.id, entry]));
  for (const scenario of phone) {
    expect(scenario.open.web).toBeUndefined();
    expect(scenario.covers).toHaveLength(1);
    expect(scenario.open.phone).toContain("Target:");
    const entry = byId.get(scenario.covers[0]!);
    expect(entry?.roles).toContain(scenario.as);
    expect(entry?.reach).toBeTruthy();
  }
});

it("distinguishes the common typed failures from a transport defect", () => {
  expect(problemRule("kin.lead.page", "failed:no-answer").action.kind).toBe("defect");
  expect(problemRule("kin.lead.page", "refused:device").action).toMatchObject({
    kind: "fail",
    error: {
      _tag: "EnvironmentAuthorizationError",
      requiredPermission: "kin:chat",
      requiredScope: "orchestration:read",
    },
  });
  expect(problemRule("kin.lead.page", "failed:busy").action).toMatchObject({
    kind: "fail",
    error: { _tag: "KinChatError", reason: "unavailable", message: "Avalon Flow is unavailable." },
  });
  expect(() => problemRule("kin.leads.list", "failed:conflict")).toThrow(/No evidenced/);
  expect(() => problemRule("kin.leads.list", "failed:not-found")).toThrow(/No evidenced/);
});

it("hangs the shared waiting inbox, not the distinct chat stream", () => {
  expect(phoneCase("phone.waiting.loading").rules?.[0]).toMatchObject({
    match: { method: "kin.chats.subscribe" },
    action: { kind: "hang" },
  });
  expect(phoneCase("phone.chat.loading").rules?.[0]).toMatchObject({
    match: { method: "kin.chat.subscribe" },
    action: { kind: "hang" },
  });
});

it("keeps each web fixture individually discoverable with its assigned catalogue IDs", async () => {
  const web = (await listScenarios(import.meta.dirname)).filter(
    ({ scenario }) => scenario.open.web,
  );
  const fixtures = Object.values({ ...webCases, ...detailCases, ...rowCases, ...feedCases }).map(
    ({ scenario }) => scenario,
  );
  expect(web.map(({ scenario }) => scenario.id).toSorted()).toEqual(
    fixtures.map((scenario) => scenario.id).toSorted(),
  );
  const known = new Set([
    ...webCatalogue.map((entry) => entry.id),
    ...webKinCatalogue.map((entry) => entry.id),
  ]);
  for (const { scenario } of web) {
    expect(scenario.covers.every((id) => known.has(id))).toBe(true);
  }
});

it("keeps the authoritative open stream aligned with the inbox's waiting cards", () => {
  const base = {
    waitingId: "print-approval",
    orgId: "kin-default",
    personId: "kin-default-owner",
    chatId: "printing",
    messageId: null,
    widgetId: null,
    reason: "approval",
    createdAt: "2026-12-06T09:05:00.000Z",
    resolvedAt: null,
    resolution: null,
  };
  const another = {
    ...base,
    waitingId: "meera-print-approval",
    waitsFor: { personId: "sim-meera", name: "Meera Iyer" },
  };
  const [inboxRule, openRule] = waitingRules([], [base, another]);
  expect(inboxRule).toMatchObject({
    match: { method: "kin.chats.subscribe" },
    action: { kind: "replace", value: { waiting: [base, another] } },
  });
  expect(openRule).toMatchObject({
    match: { method: "kin.open.subscribe" },
    action: {
      kind: "replace",
      value: {
        read: {
          counts: { waiting: 1 },
          rows: [
            { id: "waiting:print-approval", item: { waiting: base } },
            { id: "waiting:meera-print-approval", item: { waiting: another } },
          ],
        },
      },
    },
  });
});
