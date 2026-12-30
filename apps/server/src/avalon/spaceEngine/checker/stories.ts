// stories.ts: holds a Space to its own examples. Where one says who takes a step, that person has to
// be able to, with only the role it gives them and from a page they are drawn.
import type { AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { playInto } from "../build/played.ts";
import { manyOf } from "../build/words.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import { kindOfId } from "../engine.ts";
import { alsoIn, type C, type Def } from "../lang.ts";
import { heldIn, offeredIn, withAlso, withHeldRoles } from "../roles.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import { PICK } from "../service/lists.ts";
import { drawList, drawPage } from "../service/pageBuilder.ts";
import { grantsBy } from "../sight.ts";
import type { Cmd, Source, SpaceStore, Who } from "../types.ts";

const ORG = "check";
/** What an example calls someone who owns the company. */
const OWNER = "owner";
type Example = NonNullable<Def["examples"]>[number];
/** `same` is what stays alike while the words around it change, to tell it from one already live. */
export type Broken = { readonly at: string; readonly say: string; readonly same: string };
export type Taken = {
  readonly person: string;
  readonly roles: ReadonlyArray<string>;
  readonly kind: string;
  readonly act: string;
};

const rolesOf = (example: Example, person: string): ReadonlyArray<string> =>
  [example.people?.[person] ?? []].flat();
/** Whom the examples give this role. */
export const holding = (def: Pick<Def, "examples">, role: string): ReadonlyArray<string> => [
  ...new Set(
    (def.examples ?? []).flatMap((one) =>
      Object.keys(one.people ?? {}).filter((person) => rolesOf(one, person).includes(role)),
    ),
  ),
];

/** Whether these examples rest on what roles of another Space give. */
export const leansOn = (def: Pick<Def, "examples">, spaces: ReadonlySet<string>) =>
  (def.examples ?? []).some((one) =>
    Object.keys(one.people ?? {})
      .flatMap((person) => rolesOf(one, person))
      .some((role) => role.includes("/") && spaces.has(role.split("/")[0]!)),
  );

const actOf = (cmd: Cmd) => (cmd.do === "move" ? cmd.by : cmd.do);
const kindOf = (cmd: Cmd) => (cmd.do === "add" ? cmd.kind : kindOfId(cmd.id));

/** Whether it is about, or points at, a record the same request adds. */
const namesNew = (cmd: Cmd) =>
  [
    ...(cmd.do === "add" ? [] : [cmd.id]),
    ...("with" in cmd ? Object.values(cmd.with ?? {}).flat() : []),
  ].some((one) => typeof one === "string" && one.startsWith("$"));

/** Names that stand for nobody or for no role. Anything else would be left unasked. */
function misnamed(def: Def, example: Example, called: string): ReadonlyArray<Broken> {
  const people = Object.keys(example.people ?? {});
  const known = (role: string) =>
    role === OWNER ||
    Object.hasOwn(def.roles ?? {}, role) ||
    // Another Space's may be the company's own, with roles of its own.
    role.includes("/");
  const say = (what: string): Broken => ({ at: "examples", say: `${called}: ${what}`, same: what });
  return [
    ...people.flatMap((person) =>
      rolesOf(example, person)
        .filter((role) => !known(role))
        .map((role) => say(`${person} holds "${role}", which is no role here.`)),
    ),
    ...example.steps.flatMap(({ who }) =>
      typeof who !== "string" || people.includes(who)
        ? []
        : [say(`nothing says what ${who} holds. Add people: {${who}: <role>}, or owner.`)],
    ),
  ];
}

/** Choosing what to link to may offer to add one there and then, which is as good as a button. */
export const addWhilePicking = Effect.fnUntraced(function* (
  drawing: Parameters<typeof drawList>[0],
  at: { readonly space: string; readonly screen: string },
  kind: string,
) {
  const list = yield* drawList(drawing, { ...at, block: `${PICK}${kind}` });
  return list?.can.find((one) => one.id === "add");
});

/** Whether a page this person can reach has a button for it. */
const hasButton = Effect.fnUntraced(function* (
  drawing: Parameters<typeof drawPage>[0],
  space: string,
  screens: ReadonlyArray<string>,
  cmd: Cmd,
) {
  const draw = (ask: { readonly screen?: string; readonly record?: string }) =>
    drawPage(drawing, { space, ...ask });
  if (cmd.do !== "add") {
    const page = yield* draw({ record: cmd.id });
    return page?.about?.can.some((one) => one.id === actOf(cmd)) === true;
  }
  const links = Object.values(cmd.with).filter(
    (one): one is string => typeof one === "string" && /^[a-z]\w*:\d+$/.test(one),
  );
  const offered: Array<AvalonEngineDoable> = [];
  for (const ask of [
    ...screens.map((screen) => ({ screen })),
    ...links.map((record) => ({ record })),
  ]) {
    const page = yield* draw(ask);
    offered.push(
      ...(page?.about?.can ?? []),
      ...(page?.blocks ?? []).flatMap((one) =>
        one._tag === "list" || one._tag === "buttons" ? one.can : [],
      ),
    );
  }
  const picked = new Set<string>();
  // The list grows while it is read: a form opened from a form offers more.
  for (const one of offered) {
    if (one.id === "add" && one.kind === cmd.kind) return true;
    for (const { type } of one.asks) {
      if (type._tag !== "link" || picked.has(type.kind)) continue;
      picked.add(type.kind);
      const add = yield* addWhilePicking(
        drawing,
        { space, screen: screens[0] ?? "home" },
        type.kind,
      );
      if (add !== undefined) offered.push(add);
    }
  }
  return false;
});

/** Plays one example, and asks of each step whether whoever takes it could have. */
function replayed(
  c: C,
  sources: ReadonlyArray<Source>,
  def: Def,
  example: Example,
  called: string,
  home: string,
): { readonly broken: ReadonlyArray<Broken>; readonly taken: ReadonlyArray<Taken> } {
  const broken: Array<Broken> = [];
  const taken: Array<Taken> = [];
  let now = example.today;
  const { company } = example;
  const store = makeMemoryStore({
    sources,
    c,
    home,
    today: () => now,
    ...(company === undefined ? {} : { company: () => company as CompanyDetails }),
  });
  const held = Effect.runSync(store.company(ORG)).c;
  const screens = Object.entries(def.screens ?? {}).flatMap(([name, one]) =>
    one?.of === undefined ? [name] : [],
  );
  const act: SpaceStore["act"] = Effect.fnUntraced(function* (org, boss, ask) {
    const roles = rolesOf(example, boss.id);
    if (roles.length === 0) return yield* store.act(org, boss, ask);
    const names = roles.map((role) => (role.includes("/") ? role : heldIn(def.space, role)));
    const mine = ask.commands.every((cmd) => Object.hasOwn(def.kinds, kindOf(cmd)));
    const isKnown = names.every((name) => Object.hasOwn(held.roles, name));
    if (roles.includes(OWNER) || !mine || !isKnown) {
      for (const cmd of ask.commands)
        taken.push({ person: boss.id, roles, kind: kindOf(cmd), act: actOf(cmd) });
      return yield* store.act(org, boss, ask);
    }
    const who: Who = {
      id: boss.id,
      owner: false,
      roles: withAlso(held, names),
    };
    const said = yield* store.act(org, who, { ...ask, dry: true });
    const shown: Array<boolean> = [];
    for (const cmd of ask.commands)
      shown.push(
        // What the same request adds first has no page yet.
        namesNew(cmd) ||
          (yield* hasButton(
            {
              store,
              org,
              who,
              home,
              today: now.slice(0, 10),
              ...(now.length > 10 ? { now } : {}),
              people: (ids) => Effect.succeed(new Map(ids.map((id) => [id, id] as const))),
            },
            def.space,
            screens,
            cmd,
          )),
      );
    const done = yield* store.act(org, boss, ask);
    if (!("ok" in done)) return done;
    for (const cmd of ask.commands)
      taken.push({ person: boss.id, roles, kind: kindOf(cmd), act: actOf(cmd) });
    const stopped = "ok" in said || "ask" in said ? undefined : said;
    const at = stopped === undefined ? shown.indexOf(false) : (stopped.step ?? 0);
    const cmd = ask.commands[at];
    if (cmd === undefined) return done;
    const kind = kindOf(cmd);
    const part = held.kinds[kind]!;
    const needs =
      part.part !== undefined
        ? "edit"
        : cmd.do === "reverse" && !part.d.posted
          ? "add"
          : actOf(cmd);
    const grants = who.roles.flatMap((role) => grantsBy(held, role, kind));
    const place = `roles.${roles[0]}.${part.part?.to ?? kind}`;
    const why =
      grants.length === 0
        ? `that role opens no ${manyOf(def, kind)}`
        : !grants.some((one) => one.do.has(needs))
          ? `"${needs}" isn't in do at ${place}`
          : stopped !== undefined
            ? `they are told "${stopped.no}"${stopped.field === undefined ? "" : ` (${stopped.field})`}`
            : cmd.do === "add"
              ? `no page they open has a button for it. Put "add ${kind}" in the buttons of a screen they open`
              : `its page has no button for it then`;
    const what = `${boss.id} (${roles.join(", ")}) takes "${actOf(cmd)}" on ${manyOf(def, kind)}`;
    broken.push({
      at: place,
      say: `${called}: ${what}, and can't: ${why}. Make it possible, or have the example say who really does it.`,
      same: `${roles.join()} ${kind} ${actOf(cmd)}`,
    });
    return done;
  });
  // The examples themselves are played before this; one that stops here says nothing about anyone.
  Effect.runSyncExit(
    playInto({ ...store, act }, ORG, { ...def, examples: [example] }, home, (day) => {
      now = day;
    }).pipe(Effect.exit, Effect.map(Exit.isSuccess)),
  );
  return { broken, taken };
}

/** Roles whose holders do something here, though no example shows them at it. */
const untold = (c: C, def: Def, taken: ReadonlyArray<Taken>): ReadonlyArray<Broken> =>
  offeredIn(def).flatMap((role) => {
    const held = [role, ...alsoIn(def, role)].map((one) => heldIn(def.space, one));
    const acts = held.some((one) =>
      Object.values(c.roles[one] ?? {}).some((grants) =>
        grants.some(({ do: can }) => can.size > 0),
      ),
    );
    // A step in another Space is no story of what they do here.
    const isShown = taken.some(
      (one) => one.roles.includes(role) && Object.hasOwn(def.kinds, one.kind),
    );
    return !acts || isShown
      ? []
      : [
          {
            at: `roles.${role}`,
            say: `No example shows what ${role} does here. Tell one as someone who does that job, from start to end: people: {<name>: ${role}} on it, and me or who: <name> for their steps.`,
            same: `untold ${role}`,
          },
        ];
  });

/** Where one Space can't do what its examples say, and who is said to take which step in them. */
export function asTold(
  company: C,
  sources: ReadonlyArray<Source>,
  def: Def,
  home: string,
): { readonly broken: ReadonlyArray<Broken>; readonly taken: ReadonlyArray<Taken> } {
  const c = withHeldRoles(company);
  const all = (def.examples ?? []).entries().toArray();
  const wrong = all.flatMap(([at, one]) => misnamed(def, one, `Example ${at + 1}`));
  const told = all.flatMap(([at, one]) =>
    one.people === undefined
      ? []
      : [replayed(company, sources, def, one, `Example ${at + 1}`, home)],
  );
  const taken = told.flatMap((one) => one.taken);
  const broken = [...wrong, ...told.flatMap((one) => one.broken), ...untold(c, def, taken)];
  return {
    taken,
    broken: broken.filter((one, at) => broken.findIndex(({ same }) => same === one.same) === at),
  };
}

/** Whether an example says an owner takes this step. */
export const isOwners = (taken: ReadonlyArray<Taken>, kind: string, act: string) =>
  taken.some((one) => one.kind === kind && one.act === act && one.roles.includes(OWNER));
