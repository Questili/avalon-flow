import { AvalonChatError, type AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import {
  AVALON_ENGINE_MANY_MAX,
  type AvalonEngineManyApplied,
  type AvalonEngineManyApplyInput,
  type AvalonEngineManyChange,
  type AvalonEngineManyCheck,
  type AvalonEngineManyCheckInput,
  type AvalonEngineManyHeld,
  type AvalonEngineManyHeldInput,
  type AvalonEngineManyOptions,
  type AvalonEngineManyOptionsInput,
  type AvalonEngineManyPick,
  type AvalonEngineManyUndoInput,
  type AvalonEngineManyUndone,
} from "@t3tools/contracts/avalonEngineMany";
import type { AvalonEngineViewQueryResult } from "@t3tools/contracts/avalonEngineViews";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { sha256Hex } from "../../shortHash.ts";
import { kindOfId, knows } from "../engine.ts";
import type { C } from "../lang.ts";
import { whoFor } from "../service/chatRefs.ts";
import { countryBeforeAmounts } from "../service/companyFacts.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import { recordDoables } from "../service/shapes.ts";
import { SpaceEngine, type SpaceAsker } from "../service/SpaceEngine.ts";
import { kindCountLabel, kindWords } from "../service/words.ts";
import { settledAs } from "../settled.ts";
import { openViewer } from "../store/viewer.ts";
import type { Company, Refusal } from "../types.ts";
import { SpaceViews } from "../views/SpaceViews.ts";
import type { Unit } from "./sift.ts";
import { heldRecords } from "./held.ts";
import { rememberMany, readMany, undoMany } from "./batches.ts";
import { isBeforeNumber, isNumbered } from "../service/happened.ts";
import { commandsOf, countedKinds, noUndo, staysFor, unitFor, type Picked } from "./units.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

/** One change to many records, each under its own rules, saved in one step and undone in one. */
export class SpaceMany extends Context.Service<
  SpaceMany,
  {
    readonly options: (
      people: People,
      input: AvalonEngineManyOptionsInput,
    ) => Answer<AvalonEngineManyOptions>;
    readonly check: (
      people: People,
      input: AvalonEngineManyCheckInput,
    ) => Answer<AvalonEngineManyCheck>;
    readonly apply: (
      people: People,
      input: AvalonEngineManyApplyInput,
    ) => Answer<AvalonEngineManyApplied>;
    readonly undo: (
      people: People,
      input: AvalonEngineManyUndoInput,
    ) => Answer<AvalonEngineManyUndone>;
    readonly held: (
      people: People,
      input: AvalonEngineManyHeldInput,
    ) => Answer<AvalonEngineManyHeld>;
  }
>()("t3/avalon/spaceEngine/many/SpaceMany") {}

const settled = settledAs("Changing many records failed", "This didn't work. Try again.");
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notFound = new AvalonChatError({ reason: "not_found", message: "You can't open this." });
const tooMany = invalid(
  `Up to ${AVALON_ENGINE_MANY_MAX} can change at once. Narrow the list and change it in parts.`,
);
const PAGE = 2000;
const json = (value: unknown) => JSON.stringify(value);

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const views = yield* SpaceViews;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  const inList = Effect.fn("SpaceMany.inList")(function* (
    asker: SpaceAsker,
    { c }: Company,
    pick: Extract<AvalonEngineManyPick, { readonly _tag: "list" }>,
  ) {
    const { _tag, without, ...place } = pick;
    const left = new Set(without);
    const found = new Map<string, Picked>();
    let cursor: string | undefined;
    let count: number;
    do {
      const { block }: AvalonEngineViewQueryResult = yield* views.query(asker, {
        ...place,
        orgId: asker.orgId,
        size: PAGE,
        group: null,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (block.count - left.size > AVALON_ENGINE_MANY_MAX) return yield* tooMany;
      // A Space published meanwhile starts the list over.
      if (cursor !== undefined && found.has(block.rows[0]?.id ?? ""))
        return yield* invalid("The list changed while it was read. Try again.");
      for (const { id, kind, title, rev, stage, cells, numbered } of block.rows) {
        const at = stage ?? cells.stage;
        const getsNumber =
          at === undefined ? undefined : !numbered && isBeforeNumber(c.kinds[kind]!, at);
        found.set(id, { id, kind, title, rev, stage, getsNumber });
      }
      cursor = block.next;
      count = block.count;
    } while (cursor !== undefined && count > 0);
    return [...found.values()].filter((one) => !left.has(one.id));
  });

  const heldBy = (asker: SpaceAsker, company: Company, person: string) =>
    heldRecords(asker.orgId, asker.who, company, person);

  const chosen = Effect.fn("SpaceMany.chosen")(function* (
    asker: SpaceAsker,
    company: Company,
    pick: AvalonEngineManyPick,
  ) {
    if (pick._tag === "list")
      return { picked: yield* inList(asker, company, pick), from: undefined };
    if (pick._tag === "person") {
      const picked = yield* heldBy(asker, company, pick.person);
      if (picked.length > AVALON_ENGINE_MANY_MAX) return yield* tooMany;
      return { picked, from: pick.person };
    }
    const ids = [...new Set(pick.ids)];
    const [kind, other] = [...new Set(ids.map(kindOfId))];
    if (kind === undefined || other !== undefined || !knows(company.c, asker.who, kind))
      return yield* notFound;
    const known = new Map<string, Picked>();
    for (const { row } of yield* (yield* openViewer(asker, company)).rows(kind, { ids }))
      known.set(row.id, {
        id: row.id,
        kind,
        title: "",
        rev: row.rev,
        stage: row.stage ?? undefined,
        getsNumber:
          isBeforeNumber(company.c.kinds[kind]!, row.stage) &&
          !isNumbered(company.c.kinds[kind]!, row),
      });
    return {
      picked: ids.map((id) => known.get(id) ?? { id, kind, title: "", rev: 0 }),
      from: undefined,
    };
  });

  /** What this person may ask of a field, before any record is looked at. */
  const askable = (c: C, change: AvalonEngineManyChange, picked: ReadonlyArray<Picked>) => {
    if (change._tag === "give" || change._tag === "remove") return undefined;
    const names = change._tag === "column" ? [change.field] : Object.keys(change.with ?? {});
    if (change._tag === "set" && names.length === 0) return "Choose at least one field to change.";
    const kind = c.kinds[picked[0]?.kind ?? ""];
    return names.some((name) => ["file", "files"].includes(kind?.fields[name]?.ty.t ?? ""))
      ? "Add files on each record's own page."
      : undefined;
  };

  const receiver = Effect.fn("SpaceMany.receiver")(function* (
    asker: SpaceAsker,
    change: AvalonEngineManyChange,
    from: string | undefined,
  ) {
    if (change._tag !== "give") return undefined;
    if (from === undefined) return yield* invalid("Choose whose work to hand over first.");
    if (from === change.to) return yield* invalid("They look after these already.");
    const [here] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${asker.orgId} AND person_id = ${change.to} AND removed_at IS NULL`;
    if (here === undefined) return yield* invalid("They aren't on the team any more.");
    return { name: here.name, who: yield* whoFor(asker.orgId, change.to as AvalonPersonId) };
  });

  const plan = Effect.fn("SpaceMany.plan")(function* (
    asker: SpaceAsker,
    input: AvalonEngineManyCheckInput,
  ) {
    const { change, pick } = input;
    const company = yield* asker.store.company(asker.org);
    const { c } = company;
    if ((change._tag === "give") !== (pick._tag === "person"))
      return yield* invalid("Choose the records in their list to change them this way.");
    const column = new Map(
      change._tag === "column" ? change.values.map((one) => [one.id, one.value] as const) : [],
    );
    if (
      change._tag === "column" &&
      (pick._tag !== "some" ||
        column.size !== change.values.length ||
        pick.ids.length !== column.size ||
        new Set(pick.ids).symmetricDifference(column).size !== 0)
    )
      return yield* invalid("Send one value for each of the records you chose.");
    const { picked, from } = yield* chosen(asker, company, pick);
    const no = askable(c, change, picked);
    if (no !== undefined) return yield* invalid(no);
    const to = yield* receiver(asker, change, from);
    const paused = new Map<string, Refusal>();
    for (const { kind } of picked) {
      const name = paused.has(kind) ? undefined : isPausedFor(company, asker.who, kind);
      if (name !== undefined)
        paused.set(kind, { no: `${name} is paused.`, rule: "paused", step: 0 });
    }
    const asked = picked.filter((one) => !paused.has(one.kind));
    const units: ReadonlyArray<Unit> = asked.map((one) =>
      unitFor(
        one,
        change._tag === "column"
          ? { _tag: "set", with: { [change.field]: column.get(one.id)! } }
          : change,
        from,
      ),
    );
    const sifted = yield* asker.store.sift(asker.org, asker.who, {
      units,
      ...(to === undefined ? {} : { reader: to.who }),
    });
    const going = sifted.goes.map((at) => asked[at]!);
    const turned = [
      ...sifted.stays.map(({ at, no: why }) => ({ one: asked[at]!, no: why })),
      ...picked.flatMap((one) => {
        const why = paused.get(one.kind);
        return why === undefined ? [] : [{ one, no: why }];
      }),
    ];
    const commands = commandsOf(units, sifted.goes);
    return {
      company,
      picked,
      going,
      turned,
      commands,
      to,
      sifted,
      fingerprint: sha256Hex(
        json([company.definition, change, going.map((one) => [one.id, one.rev]), commands]),
      ),
    };
  });
  type Plan = Effect.Success<ReturnType<typeof plan>>;

  const undoOf = Effect.fn("SpaceMany.undoOf")(function* (
    asker: SpaceAsker,
    change: AvalonEngineManyChange,
    { company, going }: Plan,
  ) {
    const { c } = company;
    const kind = going[0]?.kind;
    const rights = rightsOf(c, asker.who);
    if (kind === undefined || change._tag !== "move") {
      const why = kind && noUndo(c, kind, change, new Set(), rights.may);
      return why === undefined ? { can: true } : { can: false, why };
    }
    const rows = yield* (yield* openViewer(asker, company)).rows(kind, {
      ids: going.map((one) => one.id),
    });
    const stages = new Set(rows.flatMap(({ row }) => row.stage ?? []));
    const why = noUndo(c, kind, change, stages, rights.may);
    return why === undefined ? { can: true } : { can: false, why };
  });

  const check = Effect.fn("SpaceMany.check")(
    function* (people: People, input: AvalonEngineManyCheckInput) {
      const asker = yield* engine.asker(people, input.orgId);
      const planned = yield* plan(asker, input);
      const { going, picked, sifted, to } = planned;
      const { c } = planned.company;
      // Each value typed down a list stays in its own box, so each that can't be saved is named.
      const stays = staysFor(
        c,
        planned.turned,
        input.change._tag === "column" ? planned.turned.length : undefined,
      );
      const titles = yield* asker.store.titles(
        asker.org,
        asker.who,
        stays.flatMap((group) => group.records.map((one) => one.id)),
      );
      const wrote = sifted.wrote.filter((one) => !one.unseen);
      const made = Map.groupBy(
        wrote.filter((one) => one.made),
        (one) => one.kind,
      );
      return {
        count: picked.length,
        changes: going.length,
        same: sifted.same.length,
        stays: stays.map((group) => ({
          ...group,
          records: group.records.map((one) => ({
            ...one,
            title:
              one.title ||
              titles.get(one.id) ||
              kindWords(one.kind, c.kinds[one.kind]?.d as never).one,
          })),
        })),
        what: countedKinds(c, going),
        undo: yield* undoOf(asker, input.change, planned),
        notices: [
          ...(input.change._tag === "remove" && wrote.length > going.length
            ? ["What belongs to them goes with them."]
            : []),
          ...[...made].map(
            ([kind, some]) =>
              `This also adds ${kindCountLabel(c, kind, some.length)}, as the Space does by itself.`,
          ),
          ...(to === undefined || sifted.unseen === 0
            ? []
            : [
                sifted.unseen === going.length
                  ? `${to.name} can't open ${going.length === 1 ? "it" : "any of them"} yet. Give ${to.name} a role in the Space first, or they look after what they can't see.`
                  : `${to.name} can't open ${sifted.unseen} of them yet. Give ${to.name} a role in the Space first, or they look after what they can't see.`,
              ]),
        ],
        fingerprint: planned.fingerprint,
      } satisfies AvalonEngineManyCheck;
    },
    settled,
    withSql,
  );

  const apply = Effect.fn("SpaceMany.apply")(
    function* (people: People, input: AvalonEngineManyApplyInput) {
      const asker = yield* engine.asker(people, input.orgId);
      const batch = `many-${sha256Hex(`${asker.person.personId}:${input.requestId}`).slice(0, 24)}`;
      // The answer to a request that was already done, when its first answer never arrived.
      const before = yield* readMany(asker, batch);
      if (before !== undefined)
        return { batch, seq: before.seq, changes: before.changes, undo: before.undo };
      const { orgId, pick, change } = input;
      const planned = yield* plan(asker, { orgId, pick, change });
      if (planned.fingerprint !== input.fingerprint)
        return yield* invalid("Something here changed since you looked. Look again before saving.");
      if (planned.going.length === 0) return yield* invalid("None of these can change.");
      const { c } = yield* asker.store.company(asker.org);
      yield* countryBeforeAmounts(asker.orgId, c, planned.commands);
      const undo = yield* undoOf(asker, change, planned);
      const revs = new Map(planned.going.map((one) => [one.id, one.rev]));
      const ahead = yield* asker.store.ahead(asker.org, asker.who, planned.commands);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const outcome = yield* asker.store.act(asker.org, asker.who, {
            requestId: batch,
            via: `many:${batch}`,
            commands: planned.commands,
            ahead,
          });
          if ("ask" in outcome) return yield* invalid("A record like one of these was just added.");
          if ("no" in outcome) return yield* invalid(outcome.no);
          // A removal names no version, so one somebody changed a moment ago shows here.
          if (
            change._tag === "remove" &&
            outcome.wrote.some((one) => revs.has(one.id) && one.rev !== revs.get(one.id)! + 1)
          )
            return yield* invalid(
              "Something here changed since you looked. Look again before saving.",
            );
          yield* rememberMany(asker, batch, outcome.seq, outcome.wrote, {
            did: change._tag,
            changes: planned.going.length,
            undo: undo.can,
          });
          return {
            batch,
            seq: outcome.seq,
            changes: planned.going.length,
            undo: undo.can,
          } satisfies AvalonEngineManyApplied;
        }),
      );
    },
    settled,
    withSql,
  );

  const options = Effect.fn("SpaceMany.options")(
    function* (people: People, input: AvalonEngineManyOptionsInput) {
      const asker = yield* engine.asker(people, input.orgId);
      const company = yield* asker.store.company(asker.org);
      const { c } = company;
      const { picked } = yield* chosen(asker, company, input.pick);
      const kindName = picked[0]?.kind;
      const kind = kindName === undefined ? undefined : c.kinds[kindName];
      if (kindName === undefined || kind === undefined)
        return yield* invalid("There is nothing here to change.");
      const rights = rightsOf(c, asker.who);
      const details = asker.store.details && (yield* asker.store.details(asker.org));
      const { one, many } = kindWords(kindName, kind.d as never);
      /** A step none of them can take from where it is only ever says that nothing will change. */
      const canStart = (id: string) => {
        const move = kind.d.moves?.[id];
        return (
          move === undefined ||
          picked.some(({ stage }) => stage === undefined || move.from.includes(stage))
        );
      };
      const can =
        isPausedFor(company, asker.who, kindName) === undefined
          ? recordDoables(
              {
                c,
                rights,
                me: asker.who.id,
                today: asker.today,
                now: asker.now,
                details,
                lookup: {
                  titles: new Map(),
                  people: new Map(),
                  files: new Map(),
                  home: asker.home ?? AVALON_NO_CURRENCY,
                },
              },
              kindName,
              {
                edits: Object.keys(kind.fields),
                own: true,
                // Of a mixed group the question is for those that get one.
                numbered: picked.every((one) => one.getsNumber === false),
              },
            )
          : [];
      return {
        count: picked.length,
        one,
        many,
        can: can
          .filter((each) => canStart(each.id))
          .map((each) => ({
            ...each,
            asks: each.asks.filter((field) => field.type._tag !== "file"),
          })),
      } satisfies AvalonEngineManyOptions;
    },
    settled,
    withSql,
  );

  const held = Effect.fn("SpaceMany.held")(
    function* (people: People, input: AvalonEngineManyHeldInput) {
      const asker = yield* engine.asker(people, input.orgId);
      const company = yield* asker.store.company(asker.org);
      const picked = yield* heldBy(asker, company, input.person);
      const counts = Map.groupBy(picked, (one) => company.c.kinds[one.kind]!.space);
      return {
        count: picked.length,
        spaces: outlinesFor(company).flatMap(({ space, name }) => {
          const count = counts.get(space)?.length ?? 0;
          return count === 0 ? [] : [{ space, name, count }];
        }),
        what: countedKinds(company.c, picked),
      } satisfies AvalonEngineManyHeld;
    },
    settled,
    withSql,
  );

  const undo = Effect.fn("SpaceMany.undo")(
    function* (people: People, input: AvalonEngineManyUndoInput) {
      return yield* undoMany(yield* engine.asker(people, input.orgId), input.batch);
    },
    settled,
    withSql,
  );

  return SpaceMany.of({ options, check, apply, undo, held });
});

export const layer = Layer.effect(SpaceMany, make);
