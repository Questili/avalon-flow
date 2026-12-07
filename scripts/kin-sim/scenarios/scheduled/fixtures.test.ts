import {
  KinChatId,
  KinCheckInsResult,
  KinOrgId,
  KinScheduledDetail,
  KinScheduledList,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { readAliases, readCatalogue, resolveCover } from "../../catalogue/index.ts";
import { makeCard } from "./cards.ts";
import { listScenarios } from "../../core/scenarios.ts";

const replacementDecoders = new Map<string, (value: unknown) => unknown>([
  ["kin.scheduled.list", Schema.decodeUnknownSync(KinScheduledList)] as const,
  ["kin.scheduled.get", Schema.decodeUnknownSync(KinScheduledDetail)] as const,
  ["kin.checkIns.list", Schema.decodeUnknownSync(KinCheckInsResult)] as const,
]);

const entries = readCatalogue();
const catalogue = new Map(entries.map((entry) => [entry.id, entry]));
const ids = new Set(catalogue.keys());
const aliases = readAliases();

describe("Scheduled scenario fixtures", () => {
  it("loads through CORE, with a route for each claimed surface and unique rule ids", async () => {
    const modules = await listScenarios(import.meta.dirname);
    expect(modules.length).toBeGreaterThan(50);
    for (const { scenario } of modules) {
      for (const id of scenario.covers) {
        const resolved = resolveCover(id, ids, aliases);
        expect(resolved.status !== "unknown", id).toBe(true);
        if (resolved.status === "current" || resolved.status === "alias") {
          const entry = catalogue.get(resolved.id);
          expect(entry?.roles).toContain(scenario.as);
          expect(entry?.surface === "web" ? scenario.open.web : scenario.open.phone).toBeTruthy();
        }
      }
      const rules = scenario.rules ?? [];
      expect(new Set(rules.map(({ id }) => id)).size).toBe(rules.length);
      for (const { match, action } of rules) {
        if (action.kind === "replace") {
          replacementDecoders.get(match.method)?.(action.value);
        }
      }
    }
  });

  it("pins each deferral and reminder in a contract-valid backlog", () => {
    const chat = { orgId: KinOrgId.make("kin-default"), chatId: KinChatId.make("sim-check") };
    for (const phase of ["confirmed", "heads_up", "asked", "started", "closed"] as const) {
      const parts = makeCard(chat, { phase });
      expect(parts.widget.messageId).toBe(parts.message.messageId);
      expect(parts.backlog._tag).toBe("backlog");
    }
    for (const reminder of ["due", "snoozed", "done"] as const) {
      const { widget, message } = makeCard(chat, { reminder });
      expect(widget.type).toBe("reminder");
      expect(message.widgetId).toBe(widget.widgetId);
    }
  });
});
