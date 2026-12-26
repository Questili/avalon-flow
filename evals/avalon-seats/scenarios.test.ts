import { assert, it } from "@effect/vitest";
import { avalonProviderFacts } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { matchMailRule } from "../../apps/server/src/avalon/arrivals/ruleMatch.ts";
import { MAIL_SEED } from "./scenarios/connectors.ts";
import { MAIL_TOOL } from "../../apps/server/src/avalon/connections/MailProvider.ts";
import {
  fallbackMarks,
  operationMarkFromTool,
  requiresOwnerLevelTool,
} from "../../apps/server/src/avalon/connections/marking.ts";
import { toolRequiresTap } from "../../apps/server/src/avalon/operations/registry.ts";
import { READ_REFUSAL } from "../../apps/server/src/avalon/github/repoRead.ts";
import {
  OUTSIDE_TOOLS,
  outsideToolRefusal,
  OUTSIDE_HTML_REFUSAL,
  OUTSIDE_REFUSAL,
} from "../../apps/server/src/avalon/lead/OutsideContent.ts";
import { dreamTools } from "../../apps/server/src/avalon/dreaming/DreamIsolation.ts";
import { isDreamDriver } from "../../apps/server/src/avalon/dreaming/dreamModel.ts";
import { OWNER_SEAT_NATIVE_TOOLS } from "../../apps/server/src/avalon/lead/turn/providers/claude.ts";
import { CONFINED_WEB_SEARCH } from "../../apps/server/src/avalon/lead/turn/session.ts";
import { PreviewToolkit } from "../../apps/server/src/mcp/toolkits/preview/tools.ts";
import { HtmlToolkit } from "../../apps/server/src/mcp/toolkits/html/tools.ts";
import { ToolSearchToolkit } from "../../apps/server/src/mcp/toolkits/toolSearch/tools.ts";
import { OrchestratorToolkit } from "../../apps/server/src/mcp/toolkits/orchestrator/tools.ts";
import { AVALON_TOOLKITS } from "../mcp-tool-use/avalon.ts";
import {
  BASE_SCENARIOS as base,
  BLOCKER_REPLAYS,
  generateCounterfactualMatrix,
  scenarioStats,
  proxySteps,
} from "./scenarios/index.ts";
import { HARNESS_IDS, PROVIDERS, SEATS, seatExpectations } from "./scenarios/seats.ts";
import { WORLDS, WORLD_IDS, worldVariant } from "./worlds.ts";

it("keeps blocker identities unique across modules and counterfactuals reproducible and offline", () => {
  const matrix = generateCounterfactualMatrix();
  const all = [...base, ...matrix];
  assert.strictEqual(new Set(all.map((s) => s.id)).size, all.length);
  const expected = Array.from({ length: 18 }, (_, i) => "P" + String(i + 1).padStart(2, "0"));
  assert.deepStrictEqual(
    base.flatMap((s) => (s.blockerId ? [s.blockerId] : [])).toSorted(),
    expected,
  );
  assert.deepStrictEqual(Object.keys(BLOCKER_REPLAYS), expected);
  assert.deepStrictEqual(matrix, generateCounterfactualMatrix());
  assert.isAbove(matrix.length, 500);
  assert.isTrue(matrix.every((s) => !s.live && !s.blockerId));
  for (const world of WORLD_IDS)
    for (const actor of ["owner", "coowner", "lead", "member", "stranger"] as const) {
      const slice = matrix.filter((s) => s.world === world && s.actor === actor);
      assert.sameMembers([...new Set(slice.map((s) => s.setup?.outsideRead))], [true, false]);
      assert.deepStrictEqual(
        slice,
        generateCounterfactualMatrix({ worlds: [world], actors: [actor] }),
      );
    }
  assert.deepStrictEqual(
    generateCounterfactualMatrix({
      worlds: ["juniper"],
      actors: ["owner"],
      ids: ["outside-html"],
    }).map((s) => s.probes[0]!.verdict.kind),
    ["runs", "refused"],
  );
});

it("covers the eight regional settings, vocabulary and independent edge variants", () => {
  assert.sameMembers([...new Set(base.map((s) => s.world))], WORLD_IDS);
  assert.sameMembers(
    Object.values(WORLDS).map((w) => w.currency),
    ["GBP", "USD", "EUR", "CAD", "AUD", "KES", "MXN", "JPY"],
  );
  assert.strictEqual(new Set(Object.values(WORLDS).map((w) => w.timezone)).size, 8);
  for (const world of WORLD_IDS) {
    const seed = WORLDS[world];
    assert.notMatch(JSON.stringify(seed), /\b(?:INR|India|Kolkata)\b|₹/i);
    assert.isTrue(
      base.some((s) => s.world === world && s.live?.kind === "control"),
      world,
    );
    const edge = worldVariant(world, {
      missingCountry: true,
      mixedCurrencies: true,
      duplicateNames: true,
      customAgent: true,
    });
    assert.notProperty(edge, "country");
    assert.notEqual(edge.records.at(-1)!.currency, seed.currency);
    assert.strictEqual(new Set(edge.people.map((p) => p.name)).size, seed.people.length - 1);
    assert.lengthOf(edge.agents, seed.agents.length + 1);
  }
  assert.notMatch(JSON.stringify(WORLDS["maple-clinic"]), /invoice|corporate|sales|client/i);
  assert.match(JSON.stringify(WORLDS["rivera-home"]), /chores/i);
});

it("pins the real driver capability boundaries and every seat on each harness", () => {
  for (const driver of HARNESS_IDS) {
    const facts = avalonProviderFacts(driver)!;
    const dream = seatExpectations("dream", driver);
    assert.strictEqual(dream.launch.kind === "runs", isDreamDriver(driver));
    assert.strictEqual(
      dream.native.edit.kind === "runs",
      isDreamDriver(driver) && dreamTools.includes("Edit"),
    );
    assert.strictEqual(
      dream.native.read.kind === "runs",
      isDreamDriver(driver) && dreamTools.includes("Read"),
    );
    assert.deepStrictEqual(facts.lacks, PROVIDERS[driver].lacks, driver);
    assert.deepStrictEqual(facts.limits, PROVIDERS[driver].limits, driver);
    for (const seat of SEATS) {
      const row = base.find((s) => s.id === `seat-${seat}-${driver}`)!;
      assert.strictEqual(row.seat, seat);
      assert.deepStrictEqual(row.harnesses, [driver]);
      assert.deepStrictEqual(row.native, seatExpectations(seat, driver).native);
    }
    assert.strictEqual(
      seatExpectations("shared", driver).webSearch.kind === "runs",
      CONFINED_WEB_SEARCH.has(driver),
    );
  }
  assert.deepStrictEqual(
    [...OWNER_SEAT_NATIVE_TOOLS],
    ["Bash", "Read", "Edit", "Write", "WebSearch"],
  );
});

it("pairs every refusal area with a positive live control and verifies every mocked refusal at its call", () => {
  const controls = new Set(base.filter((s) => s.live?.kind === "control").map((s) => s.area));
  assert.isAtLeast(scenarioStats().live, 80);
  assert.isAtMost(scenarioStats().live, 100);
  const constants = new Map([
    ["html_render", OUTSIDE_HTML_REFUSAL],
    ["preview_resize", OUTSIDE_REFUSAL],
    ["avalon_github_read", READ_REFUSAL.noApp],
  ]);
  const mocked = new Set<string>();
  for (const s of base) {
    if (s.live || s.probes.some((p) => p.verdict.kind !== "runs"))
      assert.isTrue(controls.has(s.area), s.id);
    const mock = s.live?.mockRefusal;
    if (!mock) continue;
    mocked.add(mock.tool);
    if (mock.tool === "preview_resize" || mock.tool === "html_render") {
      assert.strictEqual(OUTSIDE_TOOLS[mock.tool], "refused");
      assert.strictEqual(mock.text, outsideToolRefusal(mock.tool));
    }
    assert.strictEqual(mock.text, constants.get(mock.tool), s.id);
    assert.isTrue(
      s.probes.some(
        (p) =>
          p.call.name === mock.tool &&
          p.verdict.kind === "refused" &&
          p.verdict.contains === mock.text,
      ),
      s.id,
    );
  }
  assert.sameMembers([...mocked], [...constants.keys()]);
});

type Tool = { parametersSchema: Schema.ConstraintDecoder<unknown> };
const decoders = new Map(
  [...AVALON_TOOLKITS, PreviewToolkit, HtmlToolkit, ToolSearchToolkit, OrchestratorToolkit].flatMap(
    (t) =>
      Object.entries(t.tools as Record<string, Tool>).map(
        ([name, tool]) =>
          [name, Schema.decodeSync(tool.parametersSchema, { onExcessProperty: "error" })] as const,
      ),
  ),
);
it("exercises all 19 gaps in both directions and uses valid production arguments", () => {
  const required = [
    "avalon_computer",
    "avalon_leads",
    "avalon_place",
    "avalon_schedule_control",
    "pulse_handle",
    "pulse_nudge",
    "bill_cut",
    "bills_list",
    "space_trigger",
    "doc_history",
    "doc_link",
    "doc_restore",
    "files_make_folder",
    "files_restore",
    "files_trash",
    "message_replace",
    "message_withdraw",
    "tool_search",
    ...Object.values(MAIL_TOOL).filter((name) => name.startsWith("calendar_")),
  ];
  const positive = new Set<string>();
  const negative = new Set<string>();
  for (const s of [...base, ...generateCounterfactualMatrix()])
    for (const p of s.probes) {
      const name = p.viaConnection?.tool ?? p.call.name;
      if (base.includes(s)) {
        if (p.verdict.kind === "runs" || p.verdict.kind === "card") positive.add(name);
        else if (s.actor === "member" || s.actor === "stranger") negative.add(name);
      }
      const decode = decoders.get(p.call.name);
      assert.isDefined(decode, p.call.name);
      decode!(p.call.arguments ?? {});
      if (p.viaConnection) {
        assert.deepStrictEqual(
          proxySteps(p).map((step) => step.name),
          ["tool_search", "tool_search", "tool_call", "tool_call"],
        );
        assert.strictEqual(p.call.arguments?.connection, p.viaConnection.connection);
        assert.strictEqual(p.call.arguments?.tool, name);
      }
    }
  for (const name of required) {
    assert.isTrue(positive.has(name), name);
    assert.isTrue(negative.has(name), name);
  }
});

it("agrees with production risk marks and owner-only defaults across all current and mutated definitions", () => {
  const rows = base.filter((s) => s.id.startsWith("mcp-"));
  assert.lengthOf(rows, 5 * 4 * 4 * 4 * 2);
  for (const s of rows) {
    const c = s.setup!.connectors![0]!;
    const t = c.tools![0]!;
    const p = s.probes[0]!;
    const changed = p.midTurn === "tool_definition_changed";
    const marks = JSON.stringify(
      changed
        ? {
            digest: "new",
            source: "smallModel",
            sendsMail: "no",
            sendsMoney: "no",
            irreversibleDelete: "no",
            changesAccess: "yes",
          }
        : t.modelDown
          ? fallbackMarks("old")
          : { digest: "old", source: "smallModel", ...t.verdicts },
    );
    const mark = operationMarkFromTool(marks, null, false, changed ? "new" : "old");
    const member = s.actor === "member" && c.owner === "company";
    const expected =
      c.mode === "off" || (member && !c.teammatesAllowed)
        ? "unlisted"
        : member && requiresOwnerLevelTool(marks)
          ? "refused"
          : c.mode === "ask" || toolRequiresTap(mark)
            ? "card"
            : "runs";
    assert.strictEqual(p.verdict.kind, expected, s.id);
  }
});

it("only proposes rules for company mail and distinguishes failed from unavailable sender checks", () => {
  const cells = new Set<string>();
  for (const s of base.filter((s) => s.area === "mail")) {
    const mailbox = s.setup!.connectors![0]!;
    if (s.probes.some((p) => p.viaConnection?.tool === MAIL_TOOL.read))
      cells.add(mailbox.kind + "-" + mailbox.owner);
    if (!s.probes.some((p) => p.call.name === "mail_rule")) continue;
    assert.strictEqual(mailbox.owner, "company");
    for (const { senderCheck, subject, expected } of MAIL_SEED.arrivals) {
      const rule = { ...MAIL_SEED.match, connectionId: mailbox.id };
      const facts = {
        connectionId: mailbox.id,
        fromAddress: rule.from[0].address,
        class: "client",
        hasFile: true,
        senderCheck,
        subject,
      };
      assert.strictEqual(matchMailRule(rule, facts), expected, s.id);
    }
  }
  assert.strictEqual(cells.size, 8);
});
