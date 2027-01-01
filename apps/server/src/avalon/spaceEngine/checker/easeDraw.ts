// easeDraw.ts: a Space's pages as people come to them, new, in use and full, for `ease.ts` to measure.
import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineFacts,
  AvalonEngineListBlock,
  AvalonEnginePageView,
} from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import type {
  AvalonLookContext,
  AvalonPageLook,
} from "../../../../../../packages/client-runtime/src/avalon/engine/lookTypes.ts";
import { spaceLook } from "../../../../../../packages/client-runtime/src/avalon/engine/spaceLook.ts";
import { playInto, stepsIn, storiesOf } from "../build/played.ts";
import { treeOf } from "../build/body.ts";
import { ANY, alsoIn, type C, type Def } from "../lang.ts";
import { addDate } from "../reader.ts";
import { cantAdd, leastFirst, needsOf, opens } from "../roleNeeds.ts";
import { heldIn, offeredIn, withAlso, withHeldRoles } from "../roles.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import { drawList, drawPage } from "../service/pageBuilder.ts";
import { titleFields } from "../service/titleFields.ts";
import type { RawRow, Source, SpaceStore, Who } from "../types.ts";
import { addWhilePicking, holding } from "./stories.ts";

const ORG = "check";
const HOME = AVALON_DEFAULT_HOME_CURRENCY;
/** Stories told for a full page: past what any list on it starts with. */
const FULL = 12;
/** Days by which what goes away by itself has gone. */
const LONG_AFTER = 800;
/** Pages of one list read on, when every record on it is looked for. */
const MOST_PAGES = 20;

type Ask = { readonly screen?: string; readonly record?: string };
/** What a Space holds at some moment: nothing yet, its own stories, or those many times over. */
export type Held = {
  readonly store: SpaceStore;
  readonly today: string;
  /** Which telling of which story a record comes from: what two tellings of one have alike says nothing. */
  readonly toldIn: ReadonlyMap<string, { readonly telling: number; readonly story: number }>;
};
/** As an agent knows its records: a bill by its number, which the apps head by whom it is for. */
const byNumber = (view: AvalonEnginePageView): AvalonEnginePageView => {
  const own = <A extends { readonly facts?: AvalonEngineFacts | undefined }>(part: A): A =>
    part.facts?.headed === undefined
      ? part
      : { ...part, facts: { ...part.facts, headed: undefined } };
  return {
    ...view,
    ...(view.about === undefined ? {} : { about: own(view.about) }),
    blocks: view.blocks.map((one) => (one._tag === "list" ? own(one) : one)),
  };
};
type Drawn = { readonly view: AvalonEnginePageView; readonly look: AvalonPageLook };

/** An app's own words in English, near enough to tell two of them apart: no translations are loaded here. */
type Message = Parameters<NonNullable<AvalonLookContext["m"]>>[0];
const said = (message: Message): string => {
  if (typeof message !== "object" || message === null) return String(message ?? "");
  const { tree, values } = message as { tree: unknown; values: Readonly<Record<string, unknown>> };
  const spoken = (part: unknown): string => {
    if (!Array.isArray(part)) return typeof part === "string" ? part : "";
    const [name, how, forms] = part;
    if (part.length === 1 && typeof name === "string") return String(values[name] ?? "");
    if (how === "plural")
      return spokenAll(
        (forms as Record<string, unknown>)[values[name as string] === 1 ? "one" : "other"],
      );
    return part.map(spoken).join("");
  };
  const spokenAll = (whole: unknown) =>
    Array.isArray(whole) ? whole.map(spoken).join("") : spoken(whole);
  return spokenAll(tree);
};

/**
 * A story told again: as long ago as `ago` days, and about others. Its names have to differ, or its
 * records would look alike only because the story is the same.
 */
const again = (c: C, story: NonNullable<Def["examples"]>[number], ago: number) => {
  const kinds = new Map<string, string>();
  const back = (day: unknown) =>
    `${addDate(String(day).slice(0, 10), -ago, "days")}${String(day).slice(10)}`;
  const step = (one: Record<string, unknown>): Record<string, unknown> => {
    if (Array.isArray(one.together)) return { together: stepsIn(one).map(step) };
    if (one.day !== undefined) return { day: back(one.day) };
    if (typeof one.add === "string" && typeof one.as === "string") kinds.set(one.as, one.add);
    const kind = c.kinds[String(one.add ?? kinds.get(String(one.edit ?? one.move)) ?? "")];
    if (one.with === undefined || kind === undefined) return one;
    const names = new Set([...titleFields(kind), ...(kind.unique?.fields ?? [])]);
    const given = Object.entries(treeOf(one.with)).map(([name, value]) => {
      const type = kind.fields[name]?.ty.t;
      if (typeof value !== "string") return [name, value];
      if (type === "date") return [name, back(value)];
      return [name, type === "text" && names.has(name) ? `${value} ${ago}` : value];
    });
    return { ...one, with: Object.fromEntries(given) };
  };
  const steps = story.steps.filter((one) => one.expect === undefined && one.refuse === undefined);
  return { ...story, today: back(story.today), steps: steps.map(step) };
};

/** Everything `ease.ts` asks of one Space. A page that can't be drawn is left to `pages.ts` to tell. */
export function easeDrawing(
  sources: ReadonlyArray<Source>,
  defs: ReadonlyArray<Def>,
  c: C,
  def: Def,
) {
  const stories = storiesOf(def, defs);
  const held = (times: number, after = 0): Held => {
    const toldIn = new Map<string, { readonly telling: number; readonly story: number }>();
    let now = { telling: 0, story: 0 };
    let today = stories.at(-1)?.today ?? "2026-01-01";
    const bare = makeMemoryStore({ sources, today: () => today.slice(0, 10), home: HOME, c });
    // Told again, a story counts its steps from the start, and a store takes one request once.
    let turn = 0;
    const store: SpaceStore = {
      ...bare,
      act: (org, who, input) =>
        bare.act(org, who, { ...input, requestId: `ease-${turn++}` }).pipe(
          Effect.tap((done) =>
            Effect.sync(() => {
              for (const { id } of "ok" in done ? done.wrote : [])
                if (!toldIn.has(id)) toldIn.set(id, now);
            }),
          ),
        ),
    };
    for (let time = times - 1; time >= 0; time--) {
      const examples =
        times === 1
          ? stories
          : stories.map((story, at) => again(c, story, time * stories.length + at));
      for (const [story, one] of examples.entries()) {
        now = { telling: now.telling + 1, story };
        Effect.runSyncExit(
          playInto(store, ORG, { ...def, examples: [one] }, HOME, (day) => {
            today = day;
          }),
        );
      }
    }
    if (after > 0) today = addDate(today.slice(0, 10), after, "days") ?? today;
    return { store, today: today.slice(0, 10), toldIn };
  };
  const names = (ids: ReadonlyArray<string>) =>
    Effect.succeed(new Map(ids.map((id) => [id, id] as const)));
  const drawing = ({ store, today }: Held, who: Who) =>
    ({ store, org: ORG, who, today, home: HOME, people: names }) as const;
  const orNone = <A, E>(effect: Effect.Effect<A, E>): A | undefined => {
    const exit = Effect.runSyncExit(effect);
    return Exit.isSuccess(exit) ? exit.value : undefined;
  };
  const context = ({ today }: Held): AvalonLookContext => ({
    now: Date.parse(`${today}T09:00:00Z`),
    zone: "UTC",
    uncounted: true,
    m: said as NonNullable<AvalonLookContext["m"]>,
  });
  const page = (at: Held, who: Who, ask: Ask): Drawn | undefined => {
    const view = orNone(drawPage(drawing(at, who), { space: def.space, ...ask }));
    return view && { view, look: spaceLook(byNumber(view), context(at)) };
  };
  const adds = (at: Held, who: Who, kind: string) =>
    orNone(
      addWhilePicking(drawing(at, who), { space: def.space, screen: homes[0] ?? "home" }, kind),
    );
  const list = (at: Held, who: Who, block: string, on: Ask & { readonly cursor?: string }) => {
    const { screen = homes[0] ?? "home", ...rest } = on;
    const ask = { space: def.space, screen, block, ...rest };
    return orNone(drawList(drawing(at, who), ask)) as AvalonEngineListBlock | undefined;
  };
  /** The records of a list past those its page came with. */
  const further = (at: Held, who: Who, block: AvalonEngineListBlock, on: Ask) => {
    const ids: Array<string> = [];
    let { next } = block;
    for (let read = 0; next !== undefined && read < MOST_PAGES; read++) {
      const more = list(at, who, block.id, { ...on, cursor: next });
      ids.push(...(more?.rows ?? []).map((row) => row.id));
      next = more?.next;
    }
    return ids;
  };
  const homes = Object.entries(def.screens ?? {})
    .filter(([, one]) => one?.of === undefined)
    .map(([name]) => name);

  const all = withHeldRoles(c);
  const homeOf = (kind: string) => c.kinds[kind]!.space;
  /** Kinds of other Spaces these roles are shown only the name of a record by. */
  const namedBy = (role: string, besides: ReadonlyArray<string>) =>
    Object.values(c.kinds).flatMap((kind) =>
      kind.space !== def.space || !opens(all, [heldIn(def.space, role)], kind.name)
        ? []
        : kind.title.flatMap((name) => {
            const type = kind.fields[name]?.ty;
            return (type?.t === "link" || type?.t === "links") &&
              type.to !== ANY &&
              homeOf(type.to) !== def.space &&
              !opens(all, besides, type.to)
              ? [{ on: type.to }]
              : [];
          }),
    );
  /** The least that other Spaces give for this role to show and add what it says, as an owner is told to give. */
  const besidesOf = (role: string, besides: ReadonlyArray<string>): ReadonlyArray<string> => {
    const [need] = [
      ...needsOf(all, def.space, role, besides),
      ...cantAdd(all, def.space, role, besides),
      ...namedBy(role, besides),
    ];
    if (need === undefined) return besides;
    const space = homeOf(need.on);
    const roles = Object.keys(defs.find((one) => one.space === space)?.roles ?? {}).filter((one) =>
      opens(all, [heldIn(space, one)], need.on),
    );
    const [least] = leastFirst(all, space, need.on, roles);
    if (least === undefined || besides.includes(heldIn(space, least))) return besides;
    return besidesOf(role, [...besides, heldIn(space, least)]);
  };
  const id = stories.at(-1)?.me ?? "owner";
  const owner: Who = { id, owner: true, roles: [] };
  const people = offeredIn(def).map((role): readonly [string, Who] => {
    const own = [role, ...alsoIn(def, role)].map((one) => heldIn(def.space, one));
    const [person = id] = holding(def, role);
    const told = stories.flatMap((one) => one.people?.[person] ?? []);
    const besides = told.filter((one) => one.includes("/") && all.roles[one] !== undefined);
    return [
      role,
      { id: person, owner: false, roles: [...own, ...besidesOf(role, withAlso(all, besides))] },
    ];
  });

  const some = held(1);
  let many: Held | undefined;
  let later: Held | undefined;
  const rows = (at: Held, kind: string): ReadonlyArray<RawRow> =>
    orNone(at.store.list(ORG, owner, { kind, size: 1_000 }))?.rows ?? [];
  /** The Space's own records in its stories, without the parts of others. */
  const records = Object.values(c.kinds).flatMap((kind) =>
    kind.space === def.space && kind.part === undefined ? rows(some, kind.name) : [],
  );
  return {
    def,
    /** Every Space there is, this one too. */
    defs,
    c,
    /** The same company, with each role under the name somebody holds it by. */
    roled: all,
    homes,
    owner,
    people,
    none: held(0),
    some,
    /** The same records, long after anybody last did something. */
    get later() {
      return (later ??= held(1, LONG_AFTER));
    },
    get many() {
      return (many ??= held(Math.max(5, Math.ceil(FULL / Math.max(stories.length, 1)))));
    },
    records,
    rows,
    page,
    adds,
    further,
    context,
  };
}
export type EaseDrawing = ReturnType<typeof easeDrawing>;
