import { assert, describe, it } from "@effect/vitest";
import { KinRecordId } from "@t3tools/contracts";

import { asideOf, type Hold, holdsFor, indexHolds, indexHoldsByPerson } from "./holds.ts";

const makeHold = (
  overrides: Partial<Hold> & Pick<Hold, "holdId" | "recordId" | "recordKey" | "register">,
): Hold => ({
  title: `Title ${overrides.recordKey}`,
  forPersonId: null,
  until: null,
  byKind: "person",
  byId: "owner",
  onWordOf: null,
  note: null,
  setAt: 1000,
  endedAt: null,
  liftedByKind: null,
  liftedById: null,
  ...overrides,
});

describe("pulse hold indexing", () => {
  it("matches asideOf exactly across overlapping record, project, client, company, and teammate holds", () => {
    const holds: ReadonlyArray<Hold> = [
      // Index 0: teammate p1 holds project P-1
      makeHold({
        holdId: "h-p1-proj",
        recordId: "r-P-1",
        recordKey: "P-1",
        register: "projects",
        forPersonId: "p1",
      }),
      // Index 1: company holds client C-1
      makeHold({
        holdId: "h-co-client",
        recordId: "r-C-1",
        recordKey: "C-1",
        register: "clients",
        forPersonId: null,
      }),
      // Index 2: company holds direct work record W-1 (after client C-1 and project P-1)
      makeHold({
        holdId: "h-co-w1",
        recordId: "r-W-1",
        recordKey: "W-1",
        register: "work",
        forPersonId: null,
      }),
      // Index 3: teammate p2 holds direct work record W-1 (after company hold on W-1)
      makeHold({
        holdId: "h-p2-w1",
        recordId: "r-W-1",
        recordKey: "W-1",
        register: "work",
        forPersonId: "p2",
      }),
      // Index 4: company holds non-COVERS_ALL record whose key happens to look like a scope key
      makeHold({
        holdId: "h-co-non-scope",
        recordId: "r-INV-C2",
        recordKey: "C-2",
        register: "invoices",
        forPersonId: null,
      }),
      // Index 5: teammate p2 holds project P-2
      makeHold({
        holdId: "h-p2-proj2",
        recordId: "r-P-2",
        recordKey: "P-2",
        register: "projects",
        forPersonId: "p2",
      }),
      // Index 6: company holds direct work record W-2
      makeHold({
        holdId: "h-co-w2",
        recordId: "r-W-2",
        recordKey: "W-2",
        register: "work",
        forPersonId: null,
      }),
      // Index 7: company holds project P-1 (after p1's hold on P-1 at index 0)
      makeHold({
        holdId: "h-co-proj1",
        recordId: "r-P-1",
        recordKey: "P-1",
        register: "projects",
        forPersonId: null,
      }),
    ];

    const facts = [
      // Matches p1 project (idx 0), company client (idx 1), company direct (idx 2), p2 direct (idx 3)
      {
        subject: { recordId: KinRecordId.make("r-W-1") },
        scope: { clientKey: "C-1", projectKey: "P-1" },
      },
      // Matches p1 project (idx 0) and company project (idx 7) directly and by scope
      { subject: { recordId: KinRecordId.make("r-P-1") }, scope: { projectKey: "P-1" } },
      // Matches company client (idx 1) and company direct (idx 2)
      { subject: { recordId: KinRecordId.make("r-W-1") }, scope: { clientKey: "C-1" } },
      // Matches only non-COVERS_ALL scope key C-2 -> must NOT match
      { subject: { recordId: KinRecordId.make("r-W-99") }, scope: { clientKey: "C-2" } },
      // Matches non-COVERS_ALL record directly -> MUST match
      { subject: { recordId: KinRecordId.make("r-INV-C2") }, scope: {} },
      // Matches p2 project (idx 5) before company direct (idx 6)
      { subject: { recordId: KinRecordId.make("r-W-2") }, scope: { projectKey: "P-2" } },
      // Missing recordId and scope keys
      { subject: {}, scope: {} },
      { subject: { recordId: undefined }, scope: { clientKey: undefined, projectKey: undefined } },
      // Unmatched keys
      {
        subject: { recordId: KinRecordId.make("r-none") },
        scope: { clientKey: "C-none", projectKey: "P-none" },
      },
    ] as const;

    const readers = [
      { _tag: "owner" as const },
      { _tag: "people" as const, people: [] as ReadonlyArray<string> },
      { _tag: "people" as const, people: ["p1"] },
      { _tag: "people" as const, people: ["p2"] },
      { _tag: "people" as const, people: ["p3"] },
      { _tag: "people" as const, people: ["p1", "p2"] },
      { _tag: "people" as const, people: ["p2", "p1"] },
    ];

    const byPerson = indexHoldsByPerson(holds);

    for (const reader of readers) {
      const idx = indexHolds(holds, reader);
      for (const fact of facts) {
        const expected = asideOf(fact, holds, reader);
        assert.strictEqual(idx.asideOf(fact), expected);
      }
    }

    for (const fact of facts) {
      assert.strictEqual(byPerson.owner.asideOf(fact), asideOf(fact, holds, { _tag: "owner" }));
      for (const personId of ["p1", "p2", "p3"]) {
        assert.strictEqual(
          byPerson.forPerson(personId, fact),
          asideOf(fact, holds, { _tag: "people", people: [personId] }),
        );
      }
    }

    // Spot-check order precedence explicitly:
    // For p1 on W-1 (under C-1 & P-1), p1's P-1 hold (idx 0) beats company's C-1 hold (idx 1).
    assert.strictEqual(byPerson.forPerson("p1", facts[0]!)?.holdId, "h-p1-proj");
    // For owner on W-1 (under C-1 & P-1), company's C-1 hold (idx 1) beats company's W-1 hold (idx 2).
    assert.strictEqual(byPerson.owner.asideOf(facts[0]!)?.holdId, "h-co-client");
    // For p2 on W-2 (under P-2), p2's P-2 hold (idx 5) beats company's W-2 hold (idx 6).
    assert.strictEqual(byPerson.forPerson("p2", facts[5]!)?.holdId, "h-p2-proj2");
    // For owner on W-2 (under P-2), company's W-2 hold (idx 6) wins.
    assert.strictEqual(byPerson.owner.asideOf(facts[5]!)?.holdId, "h-co-w2");
  });

  it("handles empty holds and empty readers safely", () => {
    const emptyIdx = indexHolds([], { _tag: "owner" });
    const emptyPeopleIdx = indexHolds([], { _tag: "people", people: [] });
    const emptyByPerson = indexHoldsByPerson([]);
    const fact = {
      subject: { recordId: KinRecordId.make("r-1") },
      scope: { clientKey: "C-1", projectKey: "P-1" },
    };

    assert.isUndefined(emptyIdx.asideOf(fact));
    assert.isUndefined(emptyPeopleIdx.asideOf(fact));
    assert.isUndefined(emptyByPerson.owner.asideOf(fact));
    assert.isUndefined(emptyByPerson.forPerson("p1", fact));
    assert.deepStrictEqual(holdsFor([], { _tag: "owner" }), []);
    assert.deepStrictEqual(holdsFor([], { _tag: "people", people: [] }), []);
  });

  it("holdsFor returns company holds for owner and company + matching teammate holds for people", () => {
    const holds: ReadonlyArray<Hold> = [
      makeHold({
        holdId: "h1",
        recordId: "r1",
        recordKey: "W-1",
        register: "work",
        forPersonId: null,
      }),
      makeHold({
        holdId: "h2",
        recordId: "r2",
        recordKey: "W-2",
        register: "work",
        forPersonId: "p1",
      }),
      makeHold({
        holdId: "h3",
        recordId: "r3",
        recordKey: "W-3",
        register: "work",
        forPersonId: "p2",
      }),
    ];
    assert.deepStrictEqual(
      holdsFor(holds, { _tag: "owner" }).map((h) => h.holdId),
      ["h1"],
    );
    assert.deepStrictEqual(
      holdsFor(holds, { _tag: "people", people: ["p2"] }).map((h) => h.holdId),
      ["h1", "h3"],
    );
    assert.deepStrictEqual(
      holdsFor(holds, { _tag: "people", people: [] }).map((h) => h.holdId),
      ["h1"],
    );
  });
});
