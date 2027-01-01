import { assert, it } from "@effect/vitest";
import type { AvalonEngineAdjustKindPatch } from "@t3tools/contracts/avalonEngineAdjust";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { makeSpaceBuild, type Asker } from "../build/build.ts";
import { memoryDrafts, sqlDrafts } from "../build/drafts.ts";
import { compileSources } from "../company.ts";
import { ENGINE_ID } from "../checker/engineId.ts";
import { checkOnce, fullCheck } from "../checker/full.ts";
import { asTold } from "../checker/stories.ts";
import { playExamples } from "../examples.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import { readBody } from "../build/body.ts";
import type { Def } from "../lang.ts";
import { readable } from "../service/words.ts";
import { starterSources } from "../starters/starters.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { CheckAsk, SpaceStore } from "../types.ts";
import { pinnedInCompany, stageIsDone } from "./inspect.ts";
import { numbersOfKind } from "./numbers.ts";
import { isLooksOnly, rewriteSpaceBody } from "./rewrite.ts";

const ORG = "org_adjust";
const OWNER: Asker = { orgId: ORG, personId: "rhea", owner: true };
const MEMBER: Asker = { orgId: ORG, personId: "zoya", owner: false };
const OWNER_WHO = { id: "rhea", owner: true, roles: [] };

const PIPELINE = `space: pipeline
name: Pipeline
kinds:
  deals:
    title: name
    words: { one: Deal, many: Deals, add: New deal }
    fields:
      name: { words: Deal, type: text, need: true }
      category: { words: Category, type: choice, of: [design, build, support] }
      seats: { words: Seats, type: number, places: 0 }
      closed_on: { words: Closed on, type: date, need_at: [won, lost] }
    stages:
      new: { words: New }
      in_talks: { words: In talks }
      proposal: { words: Proposal }
      deciding: { words: Deciding }
      won: { words: Won }
      lost: { words: Lost }
    moves:
      to_new: { words: Move to New, from: [in_talks, proposal, deciding], to: new }
      to_in_talks: { words: Move to In talks, from: [new, proposal, deciding], to: in_talks }
      to_proposal: { words: Move to Proposal, from: [new, in_talks, deciding], to: proposal }
      to_deciding: { words: Move to Deciding, from: [new, in_talks, proposal], to: deciding }
      win: { words: Mark won, from: [new, in_talks, proposal, deciding], to: won, asks: [closed_on] }
      lose: { words: Mark lost, from: [new, in_talks, proposal, deciding], to: lost, asks: [closed_on] }
      reopen: { words: Reopen, from: [won, lost], to: new }
    values:
      result: "if(stage in ('won', 'lost'), stage, 'open')"
    rules:
      max_seats: { say: "At most 30 seats per deal.", is: "blank(seats) or seats <= 30" }
    done: "result != 'open'"
figures:
  open: "count(deals where result = 'open')"
  won: "count(deals where stage = 'won')"
roles:
  sales:
    deals:
      see: all
      show: [name, category, seats, closed_on, stage, result]
      do: [add, edit, to_new, to_in_talks, to_proposal, to_deciding, win, lose, reopen]
screens:
  home:
    now: { figures: [open, won] }
    pipeline:
      list: deals
      where: "result = 'open'"
      show: [name, category, stage, seats]
      as: [board, rows]
      by: stage
  deal:
    of: deals
    top: { record: [stage, category, seats, closed_on] }
examples:
  - say: A deal moves through open steps until won or lost.
    today: 2026-12-22
    me: rhea
    steps:
      - { add: deals, as: a, with: { name: Website, category: design, seats: 10 } }
      - { expect: { a.done: false, a.result: open, open: 1, won: 0 } }
      - { move: a, by: to_in_talks }
      - { expect: { a.done: false, a.result: open, open: 1, won: 0 } }
      - { move: a, by: to_proposal }
      - { expect: { a.done: false, a.result: open, open: 1, won: 0 } }
      - { move: a, by: to_deciding }
      - { expect: { a.done: false, a.result: open, open: 1, won: 0 } }
      - { edit: a, with: { seats: 30 } }
      - { refuse: { edit: a, with: { seats: 31 } }, because: max_seats }
      - { edit: a, with: { seats: null } }
      - { move: a, by: win, with: { closed_on: 2026-12-22 } }
      - { expect: { a.done: true, a.result: won, open: 0, won: 1 } }
      - { move: a, by: reopen }
      - { expect: { a.done: false, a.result: open, open: 1, won: 0 } }
      - { move: a, by: lose, with: { closed_on: 2026-12-22 } }
      - { expect: { a.done: true, a.result: lost, open: 0, won: 0 } }
`;

const makeHarness = () => {
  const store = makeMemoryStore({
    sources: [{ space: "pipeline", version: 1, body: PIPELINE }],
    today: () => "2026-12-22",
  });
  const drafts = memoryDrafts();
  let checksRun = 0;
  const build = makeSpaceBuild({
    store,
    drafts,
    people: () =>
      Effect.succeed([
        { id: "rhea", name: "Rhea", owner: true, here: true },
        { id: "zoya", name: "Zoya", owner: false, here: true },
      ]),
    check: (ask) =>
      Stream.suspend(() => {
        checksRun += 1;
        return Stream.make({
          _tag: "finished" as const,
          checkId: `chk_${checksRun}`,
          report: fullCheck(ask),
        });
      }),
    engine: ENGINE_ID,
  });
  return { store, drafts, build };
};

it.effect("inspects pinned vs editable stages, choices, rule numbers, and screens", () =>
  Effect.gen(function* () {
    const { store, build } = makeHarness();
    const added = yield* store.act(ORG, OWNER_WHO, {
      requestId: "seed-1",
      via: "test",
      commands: [
        {
          do: "add",
          kind: "deals",
          as: "d1",
          with: { name: "Orbit", category: "build", seats: 12 },
        },
        { do: "move", id: "$d1", by: "to_proposal" },
      ],
    });
    assert.isTrue("ok" in added);

    const view = yield* build.adjustRead(OWNER, "pipeline");
    assert.strictEqual(view.name, "Pipeline");
    assert.strictEqual(view.version, 1);
    const kind = view.kinds[0]!;
    assert.strictEqual(kind.records, 1);

    const byStage = new Map(kind.stages.map((s) => [s.id, s]));
    assert.isFalse(byStage.get("proposal")!.pinned);
    assert.strictEqual(byStage.get("proposal")!.records, 1);
    assert.isTrue(byStage.get("won")!.pinned);
    assert.isTrue(byStage.get("lost")!.pinned);
    assert.isTrue(byStage.get("won")!.done);
    assert.isFalse(byStage.get("deciding")!.done);

    const cat = kind.fields.find((f) => f.name === "category")!;
    assert.strictEqual(cat.choices?.length, 3);
    assert.strictEqual(cat.choices?.find((c) => c.id === "build")?.records, 1);
    assert.isFalse(cat.choices?.find((c) => c.id === "build")?.pinned);

    assert.strictEqual(kind.numbers.length, 1);
    assert.strictEqual(kind.numbers[0]!.value, 30);

    assert.strictEqual(view.screens.length, 2);
    assert.deepStrictEqual(view.screens[0]!.blocks[0]!.shown, [
      "name",
      "category",
      "stage",
      "seats",
    ]);
  }),
);

it.effect(
  "applies looks-only changes at once with undo, and rejects meaning changes from looks path",
  () =>
    Effect.gen(function* () {
      const { build } = makeHarness();
      const patch = {
        name: "Sales Pipeline",
        icon: "target" as const,
        kinds: [
          {
            kind: "deals",
            fieldLabels: { seats: "Team size" },
            stages: [
              { id: "new", label: "New" },
              { id: "proposal", label: "Proposal" },
              { id: "in_talks", label: "Discovery" },
              { id: "deciding", label: "Deciding" },
              { id: "won", label: "Won" },
              { id: "lost", label: "Lost" },
            ],
          },
        ],
        blocks: [{ screen: "home", block: "pipeline", shown: ["name", "stage", "seats"] }],
      };

      const preview = yield* build.adjustPreview(OWNER, { space: "pipeline", version: 1, patch });
      assert.strictEqual(preview.kind, "looks");
      assert.isTrue(preview.canApply);

      const applied = yield* build.adjustApply(OWNER, { space: "pipeline", version: 1, patch });
      assert.strictEqual(applied._tag, "applied");
      if (applied._tag !== "applied") return;
      assert.strictEqual(applied.version, 2);
      assert.strictEqual(applied.undoFrom, 1);

      const after = yield* build.adjustRead(OWNER, "pipeline");
      assert.strictEqual(after.name, "Sales Pipeline");
      assert.strictEqual(after.icon, "target");
      assert.strictEqual(after.kinds[0]!.stages[2]!.label, "Discovery");
      assert.deepStrictEqual(after.screens[0]!.blocks[0]!.shown, ["name", "stage", "seats"]);

      // Undo reverts immediately back to v1 looks.
      const undone = yield* build.restore(OWNER, { space: "pipeline", version: 1, over: 2 });
      assert.strictEqual(undone._tag === "live" ? undone.version : 0, 3);
      const reverted = yield* build.adjustRead(OWNER, "pipeline");
      assert.strictEqual(reverted.name, "Pipeline");
      assert.strictEqual(reverted.kinds[0]!.stages[1]!.id, "in_talks");

      // Reordering the FIRST stage changes initial stage -> must be classified as meaning!
      const firstMoved = yield* build.adjustPreview(OWNER, {
        space: "pipeline",
        version: 3,
        patch: {
          kinds: [
            {
              kind: "deals",
              stages: [
                { id: "in_talks", label: "In talks" },
                { id: "new", label: "New" },
                { id: "proposal", label: "Proposal" },
                { id: "deciding", label: "Deciding" },
                { id: "won", label: "Won" },
                { id: "lost", label: "Lost" },
              ],
            },
          ],
        },
      });
      assert.strictEqual(firstMoved.kind, "meaning");
    }),
);

const relabel = (labels: Readonly<Record<string, string>>) => ({
  kinds: [
    {
      kind: "deals",
      stages: Object.entries({
        new: "New",
        in_talks: "In talks",
        proposal: "Proposal",
        deciding: "Deciding",
        won: "Won",
        lost: "Lost",
        ...labels,
      }).map(([id, label]) => ({ id, label })),
    },
  ],
});

it.effect("a word people read on their records changes only once an owner was shown it", () =>
  Effect.gen(function* () {
    const { store, drafts, build } = makeHarness();
    yield* store.act(ORG, OWNER_WHO, {
      requestId: "seed-deals",
      via: "test",
      commands: [
        { do: "add", kind: "deals", as: "d1", with: { name: "Alpha", category: "design" } },
        { do: "move", id: "$d1", by: "to_proposal" },
        { do: "add", kind: "deals", as: "d2", with: { name: "Beta", seats: 4 } },
        { do: "move", id: "$d2", by: "to_proposal" },
      ],
    });
    const versionNow = Effect.map(build.adjustRead(OWNER, "pipeline"), (view) => view.version);

    // Nobody stands at Lost and no button repeats its name, so it is free to change.
    const unused = { space: "pipeline", version: 1, patch: relabel({ lost: "Gone" }) };
    assert.isUndefined((yield* build.adjustPreview(OWNER, unused)).words);
    assert.strictEqual((yield* build.adjustApply(OWNER, unused))._tag, "applied");

    const swap = {
      space: "pipeline",
      version: 2,
      patch: relabel({ lost: "Gone", proposal: "Won", won: "Proposal" }),
    };
    const shown = yield* build.adjustPreview(OWNER, swap);
    assert.strictEqual(shown.kind, "looks");
    assert.deepStrictEqual(shown.words, {
      renames: [
        {
          id: "deals.stages.proposal: Won",
          what: "stage",
          from: "Proposal",
          to: "Won",
          records: 2,
          things: "deals",
        },
        {
          id: "deals.stages.won: Proposal",
          what: "stage",
          from: "Won",
          to: "Proposal",
          records: 0,
          things: "deals",
        },
      ],
      moved: [{ name: "Proposal", other: "Won" }],
    });
    const refused = yield* Effect.flip(build.adjustApply(OWNER, swap));
    assert.include(refused.message, "2 deals will say “Won” instead of “Proposal”.");
    const renamed = shown.words!.renames.map((one) => one.id);
    // Neither half of the swap nor a yes to another new name is enough.
    const part = yield* Effect.flip(
      build.adjustApply(OWNER, {
        ...swap,
        renamed: ["deals.stages.won: Proposal", "deals.stages.proposal: Closed"],
      }),
    );
    assert.include(part.message, "“Proposal”");
    assert.strictEqual(yield* versionNow, 2);

    // Another owner saves while the question is open: the yes was for what was live before.
    yield* build.adjustApply(
      { ...OWNER, personId: "meera" },
      { space: "pipeline", version: 2, patch: { name: "Sales" } },
    );
    const late = yield* Effect.flip(build.adjustApply(OWNER, { ...swap, renamed }));
    assert.include(late.message, "changed since");
    assert.strictEqual(yield* versionNow, 3);

    const again = { ...swap, version: 3 };
    assert.isDefined((yield* build.adjustPreview(OWNER, again)).words);
    yield* Effect.flip(build.adjustApply(OWNER, again));
    const saved = yield* build.adjustApply(OWNER, { ...again, renamed });
    assert.strictEqual(saved._tag, "applied");
    assert.isUndefined(yield* drafts.get(ORG, "pipeline"));

    // A field counts where it is filled in, a button where it shows.
    const others = yield* build.adjustPreview(OWNER, {
      space: "pipeline",
      version: 4,
      patch: {
        kinds: [
          {
            kind: "deals",
            fieldLabels: { seats: "People", closed_on: "Ended" },
            moveLabels: { win: "Sign", reopen: "Start over" },
          },
        ],
      },
    });
    assert.deepStrictEqual(
      others.words?.renames.map(({ id, records, things }) => [id, records, things]),
      [
        ["deals.moves.win: Sign", 2, "deals"],
        ["deals.fields.seats: People", 1, "deal"],
      ],
    );

    // No deal stands at In talks, but both have a button that says it. "Add" is on no deal.
    const toEmpty = yield* build.adjustPreview(OWNER, {
      space: "pipeline",
      version: 4,
      patch: {
        kinds: [
          {
            kind: "deals",
            add: "Start a deal",
            stages: relabel({
              lost: "Gone",
              proposal: "Won",
              won: "Proposal",
              in_talks: "Lost for good",
            }).kinds[0]!.stages,
          },
        ],
      },
    });
    assert.deepStrictEqual(
      toEmpty.words?.renames.map(({ id, from, records }) => [id, from, records]),
      [["deals.moves.to_in_talks: Move to Lost for good", "Move to In talks", 2]],
    );
  }),
);

it.effect("a card names the words an agent changed, a choice's too", () =>
  Effect.gen(function* () {
    const { store, build } = makeHarness();
    yield* store.act(ORG, OWNER_WHO, {
      requestId: "seed-deals",
      via: "test",
      commands: [
        { do: "add", kind: "deals", as: "d1", with: { name: "Alpha", category: "design" } },
      ],
    });
    const body = PIPELINE.replace(
      "{ words: Category,",
      "{ words: { one: Category, options: { design: Build, build: Design } },",
    );
    yield* build.draftSave(OWNER, { space: "pipeline", body });
    yield* Stream.runDrain(build.check(OWNER, "pipeline"));
    const { card, brief } = yield* build.askToPublish(OWNER, "pipeline");
    const said = [
      "“Design” and “Build” change places: each now names what the other did.",
      "1 deal will say “Build” instead of “Design”.",
    ];
    assert.includeMembers([...card.lines], said);
    assert.includeMembers([...brief], said);
  }),
);

it.effect(
  "removing a stage with live records requires a destination, passes full check, shows publish card, and migrates records on publish",
  () =>
    Effect.gen(function* () {
      const { store, build } = makeHarness();
      yield* store.act(ORG, OWNER_WHO, {
        requestId: "seed-deals",
        via: "test",
        commands: [
          { do: "add", kind: "deals", as: "d1", with: { name: "Alpha", category: "design" } },
          { do: "move", id: "$d1", by: "to_proposal" },
          { do: "add", kind: "deals", as: "d2", with: { name: "Beta", category: "build" } },
          { do: "move", id: "$d2", by: "to_proposal" },
        ],
      });

      const stagesWithoutProposal = [
        { id: "new", label: "New" },
        { id: "in_talks", label: "In talks" },
        { id: "deciding", label: "Deciding" },
        { id: "won", label: "Won" },
        { id: "lost", label: "Lost" },
      ];

      // Without destination: preview blocks and says where records are.
      const blocked = yield* build.adjustPreview(OWNER, {
        space: "pipeline",
        version: 1,
        patch: { kinds: [{ kind: "deals", stages: stagesWithoutProposal }] },
      });
      assert.strictEqual(blocked.kind, "meaning");
      assert.isFalse(blocked.canApply);
      assert.isTrue(blocked.impact.some((i) => i.severity === "block" && i.records === 2));

      // With destination "deciding": preview explains move, apply makes a draft.
      const patch = {
        kinds: [
          {
            kind: "deals",
            stages: stagesWithoutProposal,
            stageMoves: [{ from: "proposal", to: "deciding" }],
          },
        ],
      };
      const preview = yield* build.adjustPreview(OWNER, { space: "pipeline", version: 1, patch });
      assert.strictEqual(preview.kind, "meaning");
      assert.isTrue(preview.canApply);
      assert.isTrue(
        preview.impact.some((i) => i.severity === "move" && i.say.includes("Deciding")),
      );

      const applied = yield* build.adjustApply(OWNER, { space: "pipeline", version: 1, patch });
      assert.strictEqual(applied._tag, "draft");
      if (applied._tag !== "draft") return;
      assert.strictEqual(applied.moves, 2);

      // Run the REAL checker stream!
      const steps = yield* Stream.runCollect(build.check(OWNER, "pipeline"));
      const last = steps.at(-1);
      assert.isDefined(last);
      assert.strictEqual(last!._tag, "finished");
      if (last!._tag === "finished") {
        assert.strictEqual(
          last.report.result,
          "passed",
          `Expected passed, got ${last.report.result}: ${JSON.stringify(last.report.problems)} / ${JSON.stringify(last.report.unchecked)}`,
        );
      }

      // Publish card names the migration!
      const asked = yield* build.askToPublish(OWNER, "pipeline");
      const allLines = asked.card.lines.join(" ");
      assert.isTrue(allLines.includes("Deciding") || allLines.includes("proposal"), allLines);

      // Tapping publish migrates both deals to "deciding" and publishes v2!
      yield* build.publish(OWNER, {
        draftId: asked.card.draftId,
        checkId: asked.card.checkId,
      });

      const list = yield* store.list(ORG, OWNER_WHO, { kind: "deals" });
      assert.strictEqual(list?.count, 2);
      assert.isTrue(list!.rows.every((row) => row.stage === "deciding"));
      const afterView = yield* build.adjustRead(OWNER, "pipeline");
      assert.strictEqual(afterView.version, 2);
      assert.isFalse(afterView.kinds[0]!.stages.some((s) => s.id === "proposal"));
    }),
);

it.effect(
  "adding a stage passes full check and works live; removing a choice migrates records; editing rule number passes full check",
  () =>
    Effect.gen(function* () {
      const { store, build } = makeHarness();
      yield* store.act(ORG, OWNER_WHO, {
        requestId: "seed-choice",
        via: "test",
        commands: [
          {
            do: "add",
            kind: "deals",
            as: "d1",
            with: { name: "Gamma", category: "support", seats: 10 },
          },
        ],
      });

      // Add a new stage "Negotiation", remove choice "support" -> "build", raise max_seats 30 -> 50.
      const patch = {
        kinds: [
          {
            kind: "deals",
            stages: [
              { id: "new", label: "New" },
              { id: "in_talks", label: "In talks" },
              { id: "proposal", label: "Proposal" },
              { label: "Negotiation" },
              { id: "deciding", label: "Deciding" },
              { id: "won", label: "Won" },
              { id: "lost", label: "Lost" },
            ],
            choices: [{ field: "category", options: ["design", "build"] }],
            choiceMoves: [{ field: "category", from: "support", to: "build" }],
            numbers: [{ id: "rule:max_seats:0", value: 50, say: "At most 50 seats per deal." }],
          },
        ],
      };

      const applied = yield* build.adjustApply(OWNER, { space: "pipeline", version: 1, patch });
      assert.strictEqual(applied._tag, "draft");
      if (applied._tag !== "draft") return;

      const steps = yield* Stream.runCollect(build.check(OWNER, "pipeline"));
      const last = steps.at(-1);
      assert.isDefined(last);
      assert.strictEqual(last!._tag, "finished");
      if (last!._tag === "finished") {
        // Its story of 31 seats being refused isn't true at 50, so the owner reads that it goes.
        assert.strictEqual(last.report.result, "passed", JSON.stringify(last.report));
        const { card } = yield* build.askToPublish(OWNER, "pipeline");
        assert.include(card.lines, "Changes “At most 30 seats per deal.” from 30 to 50.");
        assert.isTrue(card.lines.some((line) => line.startsWith("No longer holds: “A deal moves")));
      }

      // Once an agent edits it, its author has to show what it means, as for any other draft.
      const { rev } = applied.draft;
      yield* build.patch(OWNER, { space: "pipeline", rev, set: { icon: "target" } });
      const again = (yield* Stream.runCollect(build.check(OWNER, "pipeline"))).at(-1);
      assert.strictEqual(again?._tag === "finished" && again.report.result, "failed");

      // Now test add stage + remove choice (without invalidating the 31-seat example) -> must PASS fullCheck!
      const cleanPatch = {
        kinds: [
          {
            kind: "deals",
            stages: [
              { id: "new", label: "New" },
              { id: "in_talks", label: "In talks" },
              { id: "proposal", label: "Proposal" },
              { label: "Negotiation" },
              { id: "deciding", label: "Deciding" },
              { id: "won", label: "Won" },
              { id: "lost", label: "Lost" },
            ],
            choices: [{ field: "category", options: ["design", "build"] }],
            choiceMoves: [{ field: "category", from: "support", to: "build" }],
          },
        ],
      };
      const draft2 = yield* build.adjustApply(OWNER, {
        space: "pipeline",
        version: 1,
        patch: cleanPatch,
        overDraft: true,
      });
      assert.strictEqual(draft2._tag, "draft");
      const steps2 = yield* Stream.runCollect(build.check(OWNER, "pipeline"));
      const last2 = steps2.at(-1);
      assert.strictEqual(last2?._tag, "finished");
      if (last2?._tag === "finished") {
        assert.strictEqual(
          last2.report.result,
          "passed",
          `Expected passed: ${JSON.stringify(last2.report.problems)} / ${JSON.stringify(last2.report.unchecked)}`,
        );
      }

      const asked = yield* build.askToPublish(OWNER, "pipeline");
      yield* build.publish(OWNER, {
        draftId: asked.card.draftId,
        checkId: asked.card.checkId,
      });

      const list = yield* store.list(ORG, OWNER_WHO, { kind: "deals" });
      assert.strictEqual(list!.rows[0]!.cells.category, "build");
      const moved = yield* store.act(ORG, OWNER_WHO, {
        requestId: "move-to-new-stage",
        via: "test",
        commands: [{ do: "move", id: list!.rows[0]!.id, by: "to_negotiation" }],
      });
      assert.isTrue("ok" in moved);
      const next = yield* build.patch(OWNER, { space: "pipeline", set: { name: "Next" } });
      assert.isTrue(next.saved);
      assert.isUndefined(next.draft.adjust, "the published migration must not run again");
    }),
);

it.effect("refuses non-owners on every adjust endpoint and proves isLooksOnly safety", () =>
  Effect.gen(function* () {
    const { build } = makeHarness();
    const err = yield* Effect.flip(build.adjustRead(MEMBER, "pipeline"));
    assert.strictEqual(err.reason, "not_allowed");
    const err2 = yield* Effect.flip(
      build.adjustApply(MEMBER, { space: "pipeline", version: 1, patch: { name: "Hacked" } }),
    );
    assert.strictEqual(err2.reason, "not_allowed");
    const err3 = yield* Effect.flip(
      build.restore(MEMBER, { space: "pipeline", version: 1, over: 1 }),
    );
    assert.strictEqual(err3.reason, "not_allowed");

    const base = readBody("pipeline", PIPELINE).def!;
    const renamed = readBody("pipeline", PIPELINE.replace("name: Pipeline", "name: Deals")).def!;
    const ruleChanged = readBody("pipeline", PIPELINE.replace("seats <= 30", "seats <= 50")).def!;
    assert.isTrue(isLooksOnly(base, renamed));
    assert.isFalse(isLooksOnly(base, ruleChanged));
    const meant: ReadonlyArray<(def: any) => void> = [
      (def) => (def.kinds.deals.stages.won.always = { say: "Say when.", is: "seats > 0" }),
      (def) => (def.automations = { hello: { when: { added: "deals" }, tell: { role: "sales" } } }),
      (def) => (def.holds = ["tasks"]),
      (def) => (def.kinds.deals.fields.words = { type: "text" }),
      (def) => (def.kinds.deals.stages.won.a_word_added_later = true),
      (def) => (def.a_word_added_later = true),
      (def) => (def.screens.home.pipeline.a_word_added_later = true),
    ];
    for (const change of meant) {
      const changed = structuredClone(base);
      change(changed);
      assert.isFalse(isLooksOnly(changed, base), String(change));
    }
  }),
);

it.effect("works on the real shipped starter Spaces (deals, tasks, clients, spending)", () =>
  Effect.gen(function* () {
    const sources = starterSources();
    const store = makeMemoryStore({ sources, today: () => "2026-12-22" });
    const drafts = memoryDrafts();
    const build = makeSpaceBuild({
      store,
      drafts,
      people: () => Effect.succeed([{ id: "rhea", name: "Rhea", owner: true, here: true }]),
      check: () =>
        Stream.make({
          _tag: "finished" as const,
          checkId: "chk_starters",
          report: {
            result: "passed",
            problems: [],
            notices: [],
            unchecked: [],
            states: 1,
            ms: 1,
            engine: ENGINE_ID,
          },
        }),
      engine: ENGINE_ID,
    });

    const deals = yield* build.adjustRead(OWNER, "deals");
    const dealStages = new Map(deals.kinds[0]!.stages.map((s) => [s.id, s]));
    assert.isTrue(dealStages.get("won")!.pinned);
    assert.isTrue(dealStages.get("lost")!.pinned);
    assert.isFalse(dealStages.get("proposal")!.pinned);

    const tasks = yield* build.adjustRead(OWNER, "tasks");
    assert.isTrue(tasks.kinds[0]!.numbers.some((n) => n.name === "thirty_steps" && n.value === 30));

    const clients = yield* build.adjustRead(OWNER, "clients");
    assert.isTrue(
      clients.kinds[0]!.numbers.some(
        (n) => n.name === "gone_quiet" && n.value === 14 && n.unit === "days",
      ),
    );

    // "That advance is already used" means one use, so the one is no setting.
    const invoices = yield* build.adjustRead(OWNER, "invoices");
    const offered = invoices.kinds.flatMap((one) => one.numbers.map(({ value }) => value));
    assert.deepStrictEqual(
      offered.filter((value) => value < 2),
      [],
    );

    // Seed a client + deal at Proposal and an expense with category hardware.
    const seeded = yield* store.act(ORG, OWNER_WHO, {
      requestId: "seed-starters",
      via: "test",
      commands: [
        { do: "add", kind: "clients", as: "c1", with: { name: "Orbit Dental" } },
        { do: "add", kind: "deals", as: "d1", with: { name: "Rebrand", client: "$c1" } },
        { do: "move", id: "$d1", by: "to_proposal" },
        {
          do: "add",
          kind: "expenses",
          as: "e1",
          with: { what: "Monitor", amount: 20000, category: "hardware" },
        },
      ],
    });
    assert.isTrue("ok" in seeded);

    // Removing Proposal -> Deciding on real deals migrates the live deal cleanly.
    const removeProposal = {
      kinds: [
        {
          kind: "deals",
          stages: [
            { id: "new", label: "New" },
            { id: "in_talks", label: "In talks" },
            { id: "deciding", label: "Deciding" },
            { id: "won", label: "Won" },
            { id: "lost", label: "Lost" },
          ],
          stageMoves: [{ from: "proposal", to: "deciding" }],
        },
      ],
    };
    const appliedDeals = yield* build.adjustApply(OWNER, {
      space: "deals",
      version: 1,
      patch: removeProposal,
    });
    assert.strictEqual(appliedDeals._tag, "draft");
    yield* Stream.runCollect(build.check(OWNER, "deals"));
    const askedDeals = yield* build.askToPublish(OWNER, "deals");
    yield* build.publish(OWNER, {
      draftId: askedDeals.card.draftId,
      checkId: askedDeals.card.checkId,
    });
    const dealRows = yield* store.list(ORG, OWNER_WHO, { kind: "deals" });
    assert.strictEqual(dealRows!.rows[0]!.stage, "deciding");

    // Removing choice "hardware" -> "office" on real spending migrates the live expense & rewrites examples.
    const spending = yield* build.adjustRead(OWNER, "spending");
    const catChoices = spending.kinds[0]!.fields.find((f) => f.name === "category")!.choices!;
    const withoutHardware = catChoices.map((c) => c.id).filter((id) => id !== "hardware");
    const appliedSpend = yield* build.adjustApply(OWNER, {
      space: "spending",
      version: 1,
      patch: {
        kinds: [
          {
            kind: "expenses",
            choices: [{ field: "category", options: withoutHardware }],
            choiceMoves: [{ field: "category", from: "hardware", to: "office" }],
          },
        ],
      },
    });
    assert.strictEqual(appliedSpend._tag, "draft");
    yield* Stream.runCollect(build.check(OWNER, "spending"));
    const askedSpend = yield* build.askToPublish(OWNER, "spending");
    yield* build.publish(OWNER, {
      draftId: askedSpend.card.draftId,
      checkId: askedSpend.card.checkId,
    });
    const expRows = yield* store.list(ORG, OWNER_WHO, { kind: "expenses" });
    assert.strictEqual(expRows!.rows[0]!.cells.category, "office");
  }),
);

it.effect("persists looks+undo and stage migration end-to-end on real SQLite tables", () =>
  Effect.gen(function* () {
    const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2026-12-22T10:05") });
    const drafts = yield* sqlDrafts;
    const seeded = yield* store.publish(ORG, {
      sources: [{ space: "pipeline", version: 1, body: PIPELINE }],
      over: 0,
      checkId: "seed",
      by: "rhea",
    });
    assert.isTrue(seeded.ok);

    let checks = 0;
    const build = makeSpaceBuild({
      store,
      drafts,
      people: () => Effect.succeed([{ id: "rhea", name: "Rhea", owner: true, here: true }]),
      check: (ask) =>
        Stream.suspend(() => {
          checks += 1;
          return Stream.make({
            _tag: "finished" as const,
            checkId: `sql_chk_${checks}`,
            report: fullCheck(ask),
          });
        }),
      engine: ENGINE_ID,
    });

    // Seed a real SQLite record at Proposal.
    const added = yield* store.act(ORG, OWNER_WHO, {
      requestId: "sql-seed-1",
      via: "test",
      commands: [
        {
          do: "add",
          kind: "deals",
          as: "d1",
          with: { name: "Kaveri", category: "design", seats: 8 },
        },
        { do: "move", id: "$d1", by: "to_proposal" },
      ],
    });
    assert.isTrue("ok" in added);

    // 1. Looks-only edit + undo on real SQLite.
    const looks = yield* build.adjustApply(OWNER, {
      space: "pipeline",
      version: 1,
      patch: { name: "Deal Flow" },
    });
    assert.strictEqual(looks._tag, "applied");
    if (looks._tag !== "applied") return;
    assert.strictEqual(looks.version, 2);
    const undone = yield* build.restore(OWNER, { space: "pipeline", version: 1, over: 2 });
    assert.strictEqual(undone._tag === "live" ? undone.version : 0, 3);
    const afterUndo = yield* build.adjustRead(OWNER, "pipeline");
    assert.strictEqual(afterUndo.name, "Pipeline");

    // 2. Remove Proposal -> Deciding on real SQLite with fullCheck + publish card + holds: true.
    const draft = yield* build.adjustApply(OWNER, {
      space: "pipeline",
      version: 3,
      patch: {
        kinds: [
          {
            kind: "deals",
            stages: [
              { id: "new", label: "New" },
              { id: "in_talks", label: "In talks" },
              { id: "deciding", label: "Deciding" },
              { id: "won", label: "Won" },
              { id: "lost", label: "Lost" },
            ],
            stageMoves: [{ from: "proposal", to: "deciding" }],
          },
        ],
      },
    });
    assert.strictEqual(draft._tag, "draft");
    const steps = yield* Stream.runCollect(build.check(OWNER, "pipeline"));
    const last = steps.at(-1);
    assert.strictEqual(last?._tag, "finished");
    if (last?._tag === "finished") assert.strictEqual(last.report.result, "passed");

    const asked = yield* build.askToPublish(OWNER, "pipeline");
    yield* build.publish(OWNER, {
      draftId: asked.card.draftId,
      checkId: asked.card.checkId,
    });

    const rows = yield* store.list(ORG, OWNER_WHO, { kind: "deals" });
    assert.strictEqual(rows?.count, 1);
    assert.strictEqual(rows?.rows[0]?.stage, "deciding");
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);

const PAPERS = `space: papers
name: Papers
kinds:
  papers:
    title: name
    words: { one: { en: Paper, hi: Kagaz }, many: { en: Papers, hi: Kagazat }, add: New paper }
    fields:
      name: { words: { hi: Naam, en: Name }, type: text, need: true }
      topic: { type: choice, of: [north, south, east] }
      open_to_all: { type: choice, of: ["yes", "no"], start: "'no'" }
      number: { type: serial, pattern: "P-{000}", at: approve }
    stages:
      draft: { words: { en: Draft, hi: Masauda } }
      review: { words: Review }
      approved: { words: Approved, locks: true }
    moves:
      submit: { words: Submit, from: [draft], to: review }
      approve: { words: Approve, from: [review], to: approved }
    done: "stage = 'approved'"
roles:
  writer: { papers: { see: all, do: [add, edit, submit] } }
  approver: { papers: { see: all, do: [approve] } }
screens:
  home: { all: { list: papers, show: [name, topic, stage, number, open_to_all] } }
examples:
  - say: A paper is written, reviewed and approved.
    today: 2026-12-22
    me: meera
    people: { zoya: writer, meera: approver }
    steps:
      - { add: papers, as: a, with: { name: Rivers, topic: east }, who: zoya }
      - { expect: { a.done: false, a.topic: east, a.open_to_all: "no" } }
      - { move: a, by: submit, who: zoya }
      - { expect: { a.done: false } }
      - { move: a, by: approve }
      - { expect: { a.done: true, a.number: P-001 } }
`;

const sqlHarness = Effect.fn("adjust.sqlHarness")(function* (
  source: { readonly space: string; readonly body: string },
  over: (store: SpaceStore) => SpaceStore = (store) => store,
) {
  const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2026-12-22T10:05") });
  const seeded = yield* store.publish(ORG, {
    sources: [{ ...source, version: 1 }],
    over: 0,
    checkId: "seed",
    by: "rhea",
  });
  assert.isTrue(seeded.ok);
  const asks: Array<CheckAsk> = [];
  const build = makeSpaceBuild({
    store: over(store),
    drafts: yield* sqlDrafts,
    people: () => Effect.succeed([{ id: "rhea", name: "Rhea", owner: true, here: true }]),
    check: (ask) =>
      Stream.suspend(() => {
        asks.push(ask);
        return Stream.make({
          _tag: "finished" as const,
          checkId: `chk_${asks.length}`,
          report: fullCheck(ask),
        });
      }),
    engine: ENGINE_ID,
  });
  const checked = Effect.map(Stream.runCollect(build.check(OWNER, source.space)), (steps) => {
    const last = steps.at(-1);
    return last?._tag === "finished" ? last.report : undefined;
  });
  return { store, build, asks, checked };
});
const actsOf = (def: Def, role: string) =>
  [def.roles?.[role]?.papers ?? []].flat().flatMap((grant) => grant.do ?? []);
const WITHOUT_PROPOSAL = ["new", "in_talks", "deciding", "won", "lost"].map((id) => ({
  id,
  label: readable(id),
}));

it.effect(
  "draft edits reconcile migration sources and destinations, including clear-to-blank",
  () =>
    Effect.gen(function* () {
      const { build } = makeHarness();
      const space = "pipeline";
      const change = build.adjustApply(OWNER, {
        space,
        version: 1,
        overDraft: true,
        patch: {
          kinds: [
            {
              kind: "deals",
              stages: WITHOUT_PROPOSAL,
              stageMoves: [{ from: "proposal", to: "deciding" }],
              choices: [{ field: "category", options: ["design", "build"] }],
              choiceMoves: [{ field: "category", from: "support", to: null }],
            },
          ],
        },
      });
      yield* change;
      const restored = yield* build.patch(OWNER, {
        space,
        set: { "kinds.deals.stages.proposal": {} },
      });
      assert.isTrue(restored.saved);
      assert.deepStrictEqual(restored.draft.adjust, {
        stageMoves: [],
        removedStages: [],
        choiceMoves: [{ kind: "deals", field: "category", from: "support", to: null }],
        removedChoices: [{ kind: "deals", field: "category", value: "support" }],
      });
      const back = yield* build.save(OWNER, { space, body: PIPELINE });
      assert.isUndefined(back.draft.adjust);
      yield* change;
      const lost = yield* build.patch(OWNER, {
        space,
        clear: ["kinds.deals.stages.deciding", "kinds.deals.fields.category"],
      });
      assert.isTrue(lost.saved);
      assert.isUndefined(lost.draft.adjust);
      yield* build.adjustApply(OWNER, {
        space,
        version: 1,
        overDraft: true,
        patch: {
          kinds: [
            {
              kind: "deals",
              choices: [{ field: "category", options: ["design", "build"] }],
              choiceMoves: [{ field: "category", from: "support", to: "build" }],
            },
          ],
        },
      });
      const renamed = yield* build.patch(OWNER, {
        space,
        set: {
          "kinds.deals.fields.category.of": ["design", "construction"],
        },
      });
      assert.isTrue(renamed.saved);
      assert.isUndefined(renamed.draft.adjust);
    }),
);

it.effect(
  "keeps every record where it was when the new version is refused at the last moment",
  () =>
    Effect.gen(function* () {
      let race = true;
      const { store, build, checked, asks } = yield* sqlHarness(
        { space: "pipeline", body: PIPELINE },
        (store) => ({
          ...store,
          publish: (org, ask) =>
            Effect.gen(function* () {
              if (race) {
                yield* store.act(ORG, OWNER_WHO, {
                  requestId: "late",
                  via: "test",
                  commands: [
                    { do: "add", kind: "deals", as: "late", with: { name: "Late" } },
                    { do: "move", id: "$late", by: "to_proposal" },
                  ],
                });
                race = false;
              }
              return yield* store.publish(org, ask);
            }),
        }),
      );
      yield* store.act(ORG, OWNER_WHO, {
        requestId: "seed-1",
        via: "test",
        commands: [
          { do: "add", kind: "deals", as: "d", with: { name: "Kaveri" } },
          { do: "move", id: "$d", by: "to_proposal" },
        ],
      });
      yield* build.adjustApply(OWNER, {
        space: "pipeline",
        version: 1,
        patch: {
          kinds: [
            {
              kind: "deals",
              stages: WITHOUT_PROPOSAL,
              stageMoves: [{ from: "proposal", to: "deciding" }],
            },
          ],
        },
      });
      const patched = yield* build.patch(OWNER, { space: "pipeline", set: { name: "Sales" } });
      assert.isTrue(patched.saved);
      yield* build.save(OWNER, {
        space: "pipeline",
        body: patched.draft.body + "\n# Reviewed\n",
        rev: patched.draft.rev,
      });
      assert.strictEqual((yield* checked)?.result, "passed");
      // The rest of the live Space is still what the new one is compared with.
      const before = asks.at(-1)?.before?.find((one) => one.space === "pipeline");
      assert.isDefined(before);
      assert.isUndefined(readBody("pipeline", before!.body).def?.kinds.deals?.stages?.proposal);

      const { card } = yield* build.askToPublish(OWNER, "pipeline");
      const tap = build.publish(OWNER, {
        draftId: card.draftId,
        checkId: card.checkId,
      });
      const refused = yield* Effect.flip(tap);
      assert.include(refused.message, "Late");
      const still = yield* store.record(ORG, OWNER_WHO, "deals:1");
      assert.strictEqual(still?.stage, "proposal");
      assert.strictEqual((yield* store.company(ORG)).sources[0]?.version, 1);

      // The card is still good, and now takes both along.
      yield* tap;
      const rows = yield* store.list(ORG, OWNER_WHO, { kind: "deals" });
      assert.deepStrictEqual(
        rows?.rows.map((row) => row.stage),
        ["deciding", "deciding"],
      );
      assert.strictEqual((yield* store.company(ORG)).sources[0]?.version, 2);
      yield* build.archive(OWNER, "pipeline");
      const next = yield* build.patch(OWNER, { space: "pipeline", set: { name: "Next" } });
      assert.isTrue(next.saved);
      assert.isUndefined(next.draft.adjust, "the published migration must not run again");
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);

it.effect("a tighter number waits until the records that break it are put right", () =>
  Effect.gen(function* () {
    const { store, build } = yield* sqlHarness({ space: "pipeline", body: PIPELINE });
    yield* store.act(ORG, OWNER_WHO, {
      requestId: "seed-1",
      via: "test",
      commands: [
        { do: "add", kind: "deals", with: { name: "Kaveri", seats: 20, category: "design" } },
      ],
    });
    const numbers = [{ id: "rule:max_seats:0", value: 10, say: "At most 10 seats per deal." }];
    const ask = { space: "pipeline", version: 1 };
    const alone = yield* build.adjustPreview(OWNER, {
      ...ask,
      patch: { kinds: [{ kind: "deals", numbers }] },
    });
    assert.isFalse(alone.canApply);
    assert.include(alone.problems[0]?.say, "Kaveri");
    const together = yield* build.adjustPreview(OWNER, {
      ...ask,
      patch: {
        kinds: [
          {
            kind: "deals",
            numbers,
            choices: [{ field: "category", options: ["build", "support"] }],
            choiceMoves: [{ field: "category", from: "design", to: "build" }],
          },
        ],
      },
    });
    assert.isFalse(together.canApply);
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);

it.effect("a new step never lets a record skip one, and says who may use it", () =>
  Effect.gen(function* () {
    const draftOf = Effect.fn("adjust.draftOf")(function* (
      stages: ReadonlyArray<{ readonly id?: string; readonly label: string }>,
    ) {
      const { build, checked } = yield* sqlHarness({ space: "papers", body: PAPERS });
      const made = yield* build.adjustApply(OWNER, {
        space: "papers",
        version: 1,
        patch: { kinds: [{ kind: "papers", stages: [...stages] }] },
      });
      assert.strictEqual(made._tag, "draft");
      const report = yield* checked;
      assert.strictEqual(report?.result, "passed", JSON.stringify(report));
      const def = readBody("papers", made._tag === "draft" ? made.draft.body : "").def!;
      return { def, moves: def.kinds.papers!.moves!, said: made.summary.join(" ") };
    }, Effect.provide(makeMigratedSqliteLayer()));
    const [draft, review, approved] = [
      { id: "draft", label: "Draft" },
      { id: "review", label: "Review" },
      { id: "approved", label: "Approved" },
    ];

    const between = yield* draftOf([draft!, { label: "Intake" }, review!, approved!]);
    assert.deepStrictEqual(between.moves.approve?.from, ["review"]);
    assert.deepStrictEqual(between.moves.submit?.from, ["draft", "intake"]);
    assert.deepStrictEqual(between.moves.to_intake?.from, ["draft"]);
    assert.deepStrictEqual(between.moves.to_draft?.from, ["intake"]);
    assert.includeMembers(actsOf(between.def, "writer"), ["to_intake", "to_draft"]);
    assert.notInclude(actsOf(between.def, "approver"), "to_intake");
    assert.include(between.said, "Writer can move papers to “Intake”.");

    const first = yield* draftOf([{ label: "Intake" }, draft!, review!, approved!]);
    assert.deepStrictEqual(first.moves.approve?.from, ["review"]);
    assert.deepStrictEqual(first.moves.to_draft?.from, ["intake"]);
    assert.isUndefined(first.moves.to_intake);
  }),
);

it.effect("records don't pass a numbered or locked step on their way out of a removed one", () =>
  Effect.gen(function* () {
    const body = PAPERS.replace(
      "    done:",
      "      publish: { words: Publish, from: [approved], to: out }\n    done:",
    )
      .replace("locks: true }", "locks: true }\n      out: { words: Out }")
      .replace("stage = 'approved'", "stage in ('approved', 'out')");
    const { store, build } = yield* sqlHarness({ space: "papers", body });
    yield* store.act(ORG, OWNER_WHO, {
      requestId: "seed-1",
      via: "test",
      commands: [
        { do: "add", kind: "papers", as: "p", with: { name: "Rivers" } },
        { do: "move", id: "$p", by: "submit" },
      ],
    });
    const preview = yield* build.adjustPreview(OWNER, {
      space: "papers",
      version: 1,
      patch: {
        kinds: [
          {
            kind: "papers",
            stages: [
              { id: "draft", label: "Draft" },
              { id: "approved", label: "Approved" },
              { id: "out", label: "Out" },
            ],
            stageMoves: [{ from: "review", to: "out" }],
          },
        ],
      },
    });
    assert.isFalse(preview.canApply);
    assert.include(preview.impact[0]?.say, "can't move by itself");
  }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);

it("changes one language's words, keeps what a story expects, and leaves fixed choices alone", () => {
  const sources = [{ space: "papers", version: 1, body: PAPERS }];
  const rewrite = (kind: Omit<AvalonEngineAdjustKindPatch, "kind">) =>
    rewriteSpaceBody({
      sources,
      companyC: compileSources(sources).c,
      space: "papers",
      body: PAPERS,
      patch: { kinds: [{ kind: "papers", ...kind }] },
    });
  const renamed = rewrite({
    many: "Documents",
    fieldLabels: { name: "Title" },
    stages: [
      { id: "draft", label: "Started" },
      { id: "review", label: "Review" },
      { id: "approved", label: "Approved" },
    ],
  });
  assert.strictEqual(renamed.kind, "looks");
  const kind = renamed.def?.kinds.papers;
  assert.deepStrictEqual(kind?.words?.many, { en: "Documents", hi: "Kagazat" });
  assert.deepStrictEqual(kind?.fields.name?.words, { hi: "Naam", en: "Title" });
  assert.include(renamed.body, "draft: { words: { en: Started, hi: Masauda } }");

  const cleared = rewrite({
    choices: [{ field: "topic", options: ["north", "south"] }],
    choiceMoves: [{ field: "topic", from: "east", to: null }],
  });
  assert.include(JSON.stringify(cleared.def?.examples), '"a.topic":null');

  const fixed = rewrite({ choices: [{ field: "open_to_all", options: ["yes"] }] });
  assert.include(fixed.problems[0]?.say, "yes/no option");
});

const shippedSources = starterSources();
const shippedCompany = compileSources(shippedSources).c;

it.each(Object.keys(shippedCompany.kinds))(
  "every step and number Settings offers on shipped %s leaves all of it true",
  (kind) => {
    const sources = shippedSources;
    const c = shippedCompany;
    const { space, stages, d } = c.kinds[kind]!;
    const tried = (patch: AvalonEngineAdjustKindPatch) => {
      const { body } = sources.find((one) => one.space === space)!;
      const next = rewriteSpaceBody({
        sources,
        companyC: c,
        space,
        body,
        patch: { kinds: [patch] },
      });
      const what = `${space} ${JSON.stringify(patch)}`;
      if (next.problems.length > 0)
        assert.include(next.problems[0]!.say, "is an end or locks", what);
      else assert.deepStrictEqual(playExamples(next.c!), [], what);
      return next;
    };
    /** What the check says before its long search, held to all it holds an agent's own change to. */
    const refused = (body: string) => {
      const after = sources.map((one) =>
        one.space === space ? { ...one, version: 2, body } : one,
      );
      const ask: CheckAsk = { sources: after, before: sources, depth: "full" };
      return checkOnce(ask, { known: [], searches: false }).report?.problems;
    };
    const now: Array<{ id?: string; label: string }> = stages.map((id) => ({ id, label: id }));
    if (now.length > 1)
      for (const at of [0, 1, now.length]) {
        const { body, c: after } = tried({
          kind,
          stages: now.toSpliced(at, 0, { label: "Paused" }),
        });
        if (after === undefined) continue;
        if (at < 2) assert.isUndefined(refused(body), `${kind} at ${at}`);
        assert.isFalse(at < 2 && stageIsDone(after, after.kinds[kind]!, "paused"), kind);
        assert.isUndefined(pinnedInCompany(after, space).stages.get(`${kind}:paused`));
      }
    for (const [at, { id, value }] of numbersOfKind(d, c.kinds[kind]!).entries()) {
      const { body } = tried({ kind, numbers: [{ id, value: value + 1 }] });
      if (at === 0) assert.isUndefined(refused(body), `${kind} ${id}`);
    }
  },
);

it("taking any open step out of the shipped Deals leaves its examples true", () => {
  const sources = starterSources();
  const { c } = compileSources(sources);
  const deals = sources.find((one) => one.space === "deals")!;
  const open = ["new", "in_talks", "proposal", "deciding"];
  for (const from of open) {
    for (const to of open.filter((id) => id !== from)) {
      const next = rewriteSpaceBody({
        sources,
        companyC: c!,
        space: "deals",
        body: deals.body,
        patch: {
          kinds: [
            {
              kind: "deals",
              stages: c!.kinds
                .deals!.stages.filter((id) => id !== from)
                .map((id) => ({
                  id,
                  label: id,
                })),
              stageMoves: [{ from, to }],
            },
          ],
        },
      });
      assert.deepStrictEqual(next.problems, []);
      const after = compileSources(
        sources.map((one) => (one === deals ? { ...one, body: next.body } : one)),
      );
      assert.deepStrictEqual(playExamples(after.c!), [], `${from} to ${to}`);
      const def = readBody("deals", next.body).def!;
      assert.deepStrictEqual(asTold(after.c!, sources, def, "INR").broken, [], `${from} to ${to}`);
    }
  }
});
