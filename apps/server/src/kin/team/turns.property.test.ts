import { assert, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Schema from "effect/Schema";

import * as Turns from "./turns.ts";

const AGENTS = ["social", "finance", "chief", "growth"] as const;
const INTENTS = ["answer", "evidence", "objection", "decision", "question"] as const;
const ENDS = [null, null, null, "decide", "park", "bring"] as const;
/** One agent's move when its turn comes: each number picks part of what it says, or a pass. */
const moves = Arbitrary.schema(
  Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))).check(
    Schema.isMaxLength(400),
  ),
);
const pick = <T>(list: ReadonlyArray<T>, n: number) => list[n % list.length]!;

/**
 * Plays a discussion with agents moving as `seeds` say: a refused message counts as a pass, as
 * ending a turn without team_say would be. Returns what the rules must keep true.
 */
const play = (seeds: ReadonlyArray<number>, decider: string) => {
  let d = Turns.opened({ openedBy: "social", decider, chair: "chief" });
  let steps = 0;
  let objections = 0;
  let mostPitches = 0;
  for (const seed of [...seeds, ...Array.from({ length: 200 }, () => 0)]) {
    if (d.final) break;
    steps++;
    const holder = d.turn!;
    const pass = seed % 5 === 0 && holder.kind !== "closing";
    const said: Turns.Said = {
      agentId: holder.agentId,
      intent: pick(INTENTS, seed >> 3),
      to: AGENTS.filter((_, i) => (seed >> (6 + i)) % 2 === 1).slice(0, (seed >> 10) % 3),
      widen: (seed >> 12) % 4 === 0,
      end:
        holder.kind === "closing"
          ? (pick(["decide", "park", "bring"], seed >> 13) as Turns.Ending)
          : pick(ENDS, seed >> 14),
      stakes: AGENTS.filter((_, i) => (seed >> (17 + i)) % 2 === 1),
    };
    if (pass || Turns.sayRefusal(d, said) !== null) {
      d = Turns.afterPass(d, holder.agentId);
      continue;
    }
    if (holder.kind === "object") objections++;
    d = Turns.afterSay(d, said);
    const queued = [d.turn, ...d.pending].filter((turn) => turn?.kind === "pitch_in").length;
    mostPitches = Math.max(mostPitches, queued);
  }
  return { d, steps, objections, mostPitches };
};

it.prop(
  "every discussion ends decided, parked or brought to the owner once its agents stop talking",
  [moves],
  ([seeds]) => {
    const { d, steps } = play(seeds, "finance");
    // After the agents' last message, only the turns still owed and the closing turn are left.
    return (
      d.final &&
      ["decided", "parked", "escalated"].includes(d.state) &&
      steps <= seeds.length + AGENTS.length + 2
    );
  },
);

it.prop(
  "one uninvited agent at most per message, and one objection at most per discussion",
  [moves],
  ([seeds]) => {
    const { mostPitches, objections, d } = play(seeds, "chief");
    return mostPitches <= 1 && objections <= 1 && d.final;
  },
);

function* authorityTurns(seeds: ReadonlyArray<number>) {
  let d = Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" });
  for (const seed of seeds) {
    if (d.final) break;
    const holder = d.turn!;
    const said: Turns.Said = {
      agentId: holder.agentId,
      intent: pick(INTENTS, seed),
      to: [],
      widen: seed % 2 === 0,
      end: pick(ENDS, seed >> 2),
      stakes: [],
    };
    const refusal = Turns.sayRefusal(d, said);
    yield { d, holder, said, refusal };
    d = refusal === null ? Turns.afterSay(d, said) : Turns.afterPass(d, holder.agentId);
  }
}

it.prop(
  "only the decider or the Chief of staff decides or brings it to the owner, and the question widens once",
  [moves],
  ([seeds]) => {
    for (const { d, holder, said, refusal } of authorityTurns(seeds)) {
      const deciderOrChair = [d.decider, d.chair].includes(holder.agentId);
      const wideningAllowed = !said.widen || (deciderOrChair && !d.widened);
      const mayEnd = deciderOrChair && holder.kind !== "object" && wideningAllowed;
      if ((said.end === "decide" || said.end === "bring") && (refusal === null) !== mayEnd)
        return false;
      if (!wideningAllowed && refusal === null) return false;
    }
    return true;
  },
);

it("refuses a second widening on the decider's bring, but allows the bring alone", () => {
  const attempt = [...authorityTurns([402601, 0, 9, 537262, 17, 975014, 945723])][3]!;
  assert.isTrue(attempt.d.widened);
  assert.strictEqual(attempt.said.agentId, attempt.d.decider);
  assert.deepInclude(attempt.said, { end: "bring", widen: true });
  assert.isNotNull(attempt.refusal);
  const bring = { ...attempt.said, widen: false };
  assert.isNull(Turns.sayRefusal(attempt.d, bring));
  assert.strictEqual(Turns.afterSay(attempt.d, bring).state, "escalated");
});

it.prop(
  "only spending past the budget share refuses an agent's discussion; the owner's always opens",
  [moves],
  ([seeds]) =>
    seeds.every((seed) => {
      const input = { byOwner: seed % 2 === 0, overShare: (seed >> 6) % 3 === 0 };
      return (Turns.openRefusal(input) !== null) === (!input.byOwner && input.overShare);
    }),
);

it.prop("spending past the unit cap leaves only the closing turn", [moves], ([seeds]) => {
  const d = Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" });
  const spent = Turns.afterUnits(d, Turns.TEAM_UNITS_CAP + (seeds[0] ?? 0));
  // Ten warm owner-seat turns (about 32,800 units each) stay under the cap.
  const talked = Turns.afterUnits(d, 10 * 32_800);
  return (
    talked.state === "open" && talked.turn?.kind !== "closing" && spent.turn?.kind === "closing"
  );
});

it("a person's stop ends it where it stands, parked, at any turn", () => {
  const d = Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" });
  const stopped = Turns.afterStop(d);
  assert.isTrue(stopped.final);
  assert.strictEqual(stopped.state, "parked");
  assert.isNull(stopped.turn);
  assert.strictEqual(Turns.afterStop(stopped), stopped);
});

// The model check (verification/kin/discussion): an objection that also decided invited a second
// objection.
it("an objection can't also decide, and a decision after many messages may still be objected to", () => {
  const said = (agentId: string, extra: Partial<Turns.Said> = {}): Turns.Said => ({
    agentId,
    intent: "answer",
    to: [],
    widen: false,
    end: null,
    stakes: [],
    ...extra,
  });
  let d = Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" });
  d = Turns.afterSay(d, said("social"));
  d = Turns.afterSay(d, said("finance", { end: "decide", intent: "decision" }));
  assert.deepStrictEqual(d.turn, { agentId: "social", kind: "object" });
  assert.isNotNull(Turns.sayRefusal(d, said("social", { intent: "objection", end: "decide" })));
  const long = {
    ...Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" }),
    messages: 40,
    speakers: ["social"],
    turn: { agentId: "finance", kind: "decider" as const },
  };
  const decided = Turns.afterSay(long, said("finance", { end: "decide", intent: "decision" }));
  assert.isFalse(decided.final);
  assert.deepStrictEqual(decided.turn, { agentId: "social", kind: "object" });
});

// A pending or current chair turn in a stored discussion still runs (below); none is scheduled.
it("no chair turn is scheduled at any message count, and talk goes on past 16 messages", () => {
  let d = Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" });
  const kinds = new Set<Turns.TurnKind>();
  for (let i = 0; i < 40; i++) {
    const agentId = d.turn!.agentId;
    d = Turns.afterSay(d, {
      agentId,
      intent: "answer",
      to: [agentId === "social" ? "finance" : "social"],
      widen: false,
      end: null,
      stakes: ["growth"],
    });
    for (const turn of [d.turn, ...d.pending]) if (turn !== null) kinds.add(turn.kind);
  }
  assert.strictEqual(d.messages, 40);
  assert.strictEqual(d.state, "open");
  assert.isFalse(kinds.has("chair"));
  assert.isFalse(kinds.has("closing"));
});

it("the decider brings a disagreement to the owner; a stored chair turn still runs once", () => {
  const said = (agentId: string, extra: Partial<Turns.Said> = {}): Turns.Said => ({
    agentId,
    intent: "answer",
    to: [],
    widen: false,
    end: null,
    stakes: [],
    ...extra,
  });
  let d = Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" });
  d = Turns.afterSay(d, said("social"));
  assert.deepStrictEqual(d.turn, { agentId: "finance", kind: "decider" });
  assert.isNull(Turns.sayRefusal(d, said("finance", { end: "bring", intent: "decision" })));
  assert.strictEqual(
    Turns.afterSay(d, said("finance", { end: "bring", intent: "decision" })).state,
    "escalated",
  );
  const social = Turns.afterSay(d, said("finance", { to: ["social"] }));
  assert.deepStrictEqual(social.turn, { agentId: "social", kind: "named" });
  assert.isNotNull(Turns.sayRefusal(social, said("social", { end: "bring", intent: "decision" })));

  const stored: Turns.Discussion = {
    ...d,
    messages: 10,
    speakers: [...d.speakers, "finance", "social"],
    turn: { agentId: "chief", kind: "chair" },
    pending: [{ agentId: "finance", kind: "decider" }],
    chaired: true,
  };
  assert.isNull(Turns.sayRefusal(stored, said("chief")));
  const after = Turns.afterSay(stored, said("chief"));
  assert.strictEqual(after.messages, 11);
  assert.strictEqual(after.turn?.agentId, "finance");
  assert.notStrictEqual(after.turn?.kind, "chair");
});

// Each was a cap: two named, 16 messages, two after an objection, two pitch-in offers.
it("every named agent gets a turn, and talk runs past the old counts", () => {
  const said = (agentId: string, extra: Partial<Turns.Said> = {}): Turns.Said => ({
    agentId,
    intent: "answer",
    to: [],
    widen: false,
    end: null,
    stakes: [],
    ...extra,
  });
  const d = Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" });
  const asked = Turns.afterSay(d, said("social", { to: ["finance", "ops", "legal", "growth"] }));
  assert.deepStrictEqual(
    [asked.turn, ...asked.pending].map((turn) => turn?.agentId),
    ["finance", "ops", "legal", "growth"],
  );

  const byPerson = Turns.askedByPerson({
    first: "social",
    asked: ["social", "finance", "ops", "legal", "growth"],
    decider: "finance",
    chair: "chief",
  });
  assert.deepStrictEqual(
    byPerson.pending.map((turn) => turn.agentId),
    ["finance", "ops", "legal", "growth"],
  );

  // Social and Finance trade messages; Growth's lane is touched every time and may pitch in.
  let talk = Turns.afterSay(d, said("social", { to: ["finance"] }));
  let pitchIns = 0;
  for (let i = 0; i < 30; i++) {
    const holder = talk.turn!;
    if (holder.kind === "pitch_in") pitchIns++;
    const other = holder.agentId === "social" ? "finance" : "social";
    talk = Turns.afterSay(talk, said(holder.agentId, { to: [other], stakes: ["growth"] }));
  }
  assert.strictEqual(talk.state, "open");
  assert.isAbove(talk.messages, 16);
  assert.isAbove(pitchIns, 2);

  // After the one objection, talk goes on until someone ends it.
  let objected = Turns.afterSay(
    { ...d, speakers: ["social"], turn: { agentId: "finance", kind: "decider" } },
    said("finance", { end: "decide", intent: "decision" }),
  );
  objected = Turns.afterSay(objected, said("social", { intent: "objection" }));
  for (let i = 0; i < 5; i++) {
    const holder = objected.turn!.agentId;
    objected = Turns.afterSay(
      objected,
      said(holder, { to: [holder === "social" ? "finance" : "social"] }),
    );
  }
  assert.strictEqual(objected.state, "open");
  assert.notStrictEqual(objected.turn?.kind, "closing");
});

it("the unit cap applies only with the host's limits on", () => {
  const d = Turns.opened({ openedBy: "social", decider: "finance", chair: "chief" });
  assert.strictEqual(Turns.afterUnits(d, Turns.TEAM_UNITS_CAP, true).state, "closing");
  const free = Turns.afterUnits(d, Turns.TEAM_UNITS_CAP, false);
  assert.strictEqual(free.state, "open");
  assert.strictEqual(free.units, Turns.TEAM_UNITS_CAP);
});
