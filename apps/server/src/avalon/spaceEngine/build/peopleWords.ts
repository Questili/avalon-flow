// peopleWords.ts: who sees or may do more or less than before, person by person. Someone's roles and
// everyone's count together, so nobody is told of a change another role of theirs undoes.
import { allReads, topKind, givers, grantsOf, isWholeValue, maySet } from "../sight.ts";
import { walk, type C, type CGrant, type Node } from "../lang.ts";
import { givesName, heldIn, isWhole, withAlso, withHeldRoles } from "../roles.ts";
import type { HeldRole, WrittenThen } from "../types.ts";
import type { Side } from "./card.ts";
import type { CompanyPerson } from "./govern.ts";
import { cantSee, doesOn, hiddenOn, hiddenWords, moneyFirst } from "./roleWords.ts";
import {
  capital,
  counted,
  fieldLabel,
  fieldWord,
  listed,
  manyOf,
  moveWord,
  roleWord,
  typeOf,
} from "./words.ts";

/** Names a chat card holds before it counts the rest, and the full list. */
const FEW = 3;
const MANY = 8;

/** One role somebody has, by the name a card gives them. Null is everyone, now and later. */
export type Holder = {
  readonly space: string;
  readonly role: string;
  readonly person: string | null;
  readonly name: string;
  /** When it was given. */
  readonly at?: number;
};
/** What was given to people still here. Owners hold no role. */
export const namedHolders = (
  held: ReadonlyArray<Pick<HeldRole, "space" | "role" | "person"> & Pick<Holder, "at">>,
  everyone: ReadonlyArray<CompanyPerson>,
) =>
  held.flatMap(({ space, role, person, at }): ReadonlyArray<Holder> => {
    const since = at === undefined ? {} : { at };
    if (person === null) return [{ space, role, person, name: "everyone", ...since }];
    const them = everyone.find(({ id }) => id === person);
    return them?.here && !them.owner ? [{ space, role, person, name: them.name, ...since }] : [];
  });
type Person = { readonly id: string; readonly name: string };
/** People a line is about: those named, or everyone but those. */
type Who = { readonly everyone: boolean; readonly people: ReadonlyArray<Person> };
/** Someone, or everyone else, with the roles they have on each side. */
type Them = {
  readonly id: string | null;
  readonly name: string;
  readonly was: ReadonlyArray<string>;
  readonly now: ReadonlyArray<string>;
};
const themOf = (was: ReadonlyArray<Holder>, now: ReadonlyArray<Holder>): ReadonlyArray<Them> => {
  const rolesOf = (held: ReadonlyArray<Holder>, id: string | null) => [
    ...new Set(
      held
        .filter(({ person }) => person === null || person === id)
        .map(({ space, role }) => heldIn(space, role)),
    ),
  ];
  const names = new Map([...was, ...now].map(({ person, name }) => [person, name] as const));
  return [...names]
    .toSorted(([a], [b]) => Number(b === null) - Number(a === null))
    .map(([id, name]) => ({ id, name, was: rolesOf(was, id), now: rolesOf(now, id) }));
};
const callOf = ({ everyone, people }: Who, most: number) => {
  const names = counted(
    people.map((one) => one.name),
    most,
  );
  return everyone ? `Everyone${names && ` but ${names}`}` : names;
};

type Said<A> = { readonly who: Who; readonly also: boolean; readonly parts: ReadonlyArray<A> };
/**
 * What each of them is told, said once for all who are told the same. Whoever is told all that
 * everyone is and more gets only the rest; whoever isn't is left out of everyone's.
 */
const shared = <A>(
  them: ReadonlyArray<Them>,
  tell: (one: Them) => ReadonlyArray<A>,
): ReadonlyArray<Said<A>> => {
  const known = new Map<string, ReadonlyArray<A>>();
  const told = them.map((one) => {
    const key = JSON.stringify([one.was, one.now]);
    const parts = known.get(key) ?? tell(one);
    known.set(key, parts);
    return { one, parts };
  });
  const base = told.find(({ one }) => one.id === null)?.parts ?? [];
  const basis = new Set(base.map((part) => JSON.stringify(part)));
  const named = told.flatMap(({ one, parts }) => {
    if (one.id === null) return [];
    const theirs = new Set(parts.map((part) => JSON.stringify(part)));
    const also = basis.size > 0 && basis.isSubsetOf(theirs);
    const rest = also ? parts.filter((part) => !basis.has(JSON.stringify(part))) : parts;
    return [{ who: { id: one.id, name: one.name }, also, parts: rest }];
  });
  const everyone = {
    everyone: true,
    people: named.filter(({ also }) => !also).map(({ who }) => who),
  };
  return [
    ...(base.length ? [{ who: everyone, also: false, parts: base }] : []),
    ...[
      ...Map.groupBy(
        named.filter(({ parts }) => parts.length > 0),
        ({ also, parts }) => JSON.stringify([also, parts]),
      ).values(),
    ].map((some) => ({
      who: { everyone: false, people: some.map(({ who }) => who) },
      also: some[0]!.also,
      parts: some[0]!.parts,
    })),
  ];
};

/** One side as somebody with these roles meets it. */
type Eye = {
  readonly c: C;
  readonly who: { readonly owner: false; readonly roles: ReadonlyArray<string> };
};
const eyeOf = (c: C, roles: ReadonlyArray<string>): Eye => ({
  c,
  who: { owner: false, roles: withAlso(c, roles) },
});
const kindsOf = ({ c, who }: Eye) => [
  ...new Set(who.roles.flatMap((role) => Object.keys(c.roles[role] ?? {}))),
];
/** The kinds some roles open. */
export const openedBy = (c: C, roles: ReadonlyArray<string>) =>
  kindsOf(eyeOf(withHeldRoles(c), roles));
const grantsOn = ({ c, who }: Eye, kind: string) =>
  c.kinds[kind] === undefined ? [] : grantsOf(c, who, kind);
export const exists = (c: C, kind: string, name: string) =>
  name === "stage"
    ? !!c.kinds[kind]?.stages.length
    : c.kinds[kind]?.fields[name] !== undefined || c.kinds[kind]?.values[name] !== undefined;
const giving = ({ c, who }: Eye, kind: string, name: string) =>
  exists(c, kind, name) ? givers(c, who, kind, name) : [];
const visible = (eye: Eye, kind: string) => {
  const { stages, fields, values } = eye.c.kinds[kind]!;
  return [
    ...(stages.length ? ["stage"] : []),
    ...Object.keys(fields),
    ...Object.keys(values),
  ].filter((name) => giving(eye, kind, name).length > 0);
};

/** A formula with everything it leans on, so a change further down counts as a change here. */
export const meaningOf = (c: C, node: Node, seen: ReadonlySet<string> = new Set()): string => {
  const leans: string[] = [];
  walk(node, (one) => {
    if (one.op !== "value") return;
    const key = `${one.kind}.${one.name}`;
    const value = c.kinds[one.kind]?.values[one.name];
    if (value !== undefined && !seen.has(key))
      leans.push(`${key}=${meaningOf(c, value.node, new Set([...seen, key]))}`);
  });
  // A step more or less on a list changes a choice's options, not what the formula works out.
  return JSON.stringify([node, leans], (key, value) =>
    key === "ty" && value?.t === "choice" ? "choice" : value,
  );
};

/** Which records some grants reach: any of these, each a set of tests that must all hold. */
type Reach = ReadonlyArray<ReadonlySet<string>>;
const reachOf = (c: C, grants: ReadonlyArray<CGrant>): Reach => {
  const split = (node: Node, op: "or" | "and"): ReadonlyArray<Node> =>
    node.op === op ? [...split(node.a, op), ...split(node.b, op)] : [node];
  return grants.flatMap(({ see }) =>
    see === undefined
      ? [new Set<string>()]
      : split(see, "or").map((one) => new Set(split(one, "and").map((test) => meaningOf(c, test)))),
  );
};
/** What of `more` isn't within `less`. Two tests nobody can tell apart from their words count as apart. */
const beyond = (less: Reach, more: Reach): Reach =>
  more.filter((one) => !less.some((wide) => wide.isSubsetOf(one)));
const isEach = (reach: Reach) => reach.some((one) => one.size === 0);
/** Whether every one of these names whoever is asking, such as "added_by = me". */
const isTheirs = (reach: Reach) =>
  reach.length > 0 &&
  reach.every((one) =>
    [...one].some((test) => {
      const [node] = JSON.parse(test) as [Node];
      if (node.op === "has") return node.b.op === "me" && node.a.op === "field";
      if (node.op !== "cmp" || node.o !== "=") return false;
      const other = node.a.op === "me" ? node.b : node.b.op === "me" ? node.a : undefined;
      return other?.op === "field" || (other?.op === "fact" && other.name === "added_by");
    }),
  );
/** Whether some may have been lost only on paper: another test stands in the place of theirs. */
const isUnsure = (less: Reach, more: Reach) =>
  !isEach(beyond(less, more)) && beyond(more, less).length > 0;
/** Whether any of these new records were open already, and only lacked what they newly show. */
const isOnOpen = (by: Reach, gave: Reach, open: Reach) =>
  by.some((one) => open.some((was) => beyond(gave, [one.union(was)]).length > 0));

/** What somebody has on one side and not on the other. */
type Part =
  | {
      readonly t: "kind";
      readonly kind: string;
      /** "" for all of them, or "some ", "their own ", "some other ". */
      readonly which: string;
      /** Amounts they are shown on those. */
      readonly amounts?: string;
      /** What they aren't shown on those. */
      readonly hides: ReadonlyArray<string>;
      readonly maybe: boolean;
    }
  | {
      readonly t: "field";
      readonly kind: string;
      readonly name: string;
      readonly which: string;
      readonly full?: true;
      readonly maybe: boolean;
    }
  | {
      readonly t: "act" | "set";
      readonly kind: string;
      readonly name: string;
      readonly which: string;
      /** On a kind they didn't open before. */
      readonly fresh?: true;
      readonly maybe: boolean;
    };

/** What they aren't shown on records they open, or only on some: what an owner most wants to be sure of. */
const withheld = (eye: Eye, kind: string): ReadonlyArray<string> => {
  const { c } = eye;
  const grants = grantsOn(eye, kind);
  const many = manyOf(c.def, kind);
  const seen = visible(eye, kind);
  const none = hiddenOn(c, kind, grants, (name) => seen.includes(name));
  const [whole, partly] = [true, false].map((is) =>
    seen.filter((name) => isWhole(grants, givesName(name)) === is),
  ) as [string[], string[]];
  const say = (names: ReadonlyArray<string>, on: string) =>
    names.length
      ? [
          `${hiddenWords(c, kind, names, names === none ? [...whole, ...partly] : whole).hides} on ${on}`,
        ]
      : [];
  return [...say(none, many), ...say(partly, `some ${many}`)];
};

/** The amounts they are shown on a kind: what an owner least wants to learn afterwards. */
const amountsOn = (eye: Eye, kind: string): string | undefined => {
  const names = visible(eye, kind).filter((name) => typeOf(eye.c, kind, name)?.t === "money");
  return names.length === 0
    ? undefined
    : `${counted(
        names.map((name) => fieldWord(eye.c.def, kind, name)),
        FEW,
        "more",
      )} on ${manyOf(eye.c.def, kind)}`;
};

/** Whether a record that goes with another is met more often, since more of those are. */
const followsMore = (less: Eye, more: Eye, kind: string, isLoss: boolean): boolean => {
  const [had, has] = [less, more].map(({ c }) => c.kinds[kind]?.follows ?? []) as [
    string[],
    string[],
  ];
  // One that goes with more than before is said for everybody at once.
  if (!isLoss && had.some((link) => !has.includes(link))) return true;
  return has
    .filter((link) => had.includes(link))
    .some((link) => {
      const ty = more.c.kinds[kind]!.fields[link]?.ty;
      if (ty === undefined || !("to" in ty) || typeof ty.to !== "string") return false;
      const to = topKind(more.c, ty.to);
      return (
        beyond(reachOf(less.c, grantsOn(less, to)), reachOf(more.c, grantsOn(more, to))).length >
          0 || followsMore(less, more, to, isLoss)
      );
    });
};

/** What `more` has that `less` hasn't: what is gained, or the other way round what is lost. */
function partsOf(
  less: Eye,
  more: Eye,
  isSaid: (kind: string) => boolean,
  isLoss: boolean,
): ReadonlyArray<Part> {
  const out: Part[] = [];
  const { c } = more;
  for (const kind of kindsOf(more).filter(isSaid)) {
    const [had, has] = [grantsOn(less, kind), grantsOn(more, kind)];
    const open = reachOf(less.c, had);
    const all = isEach(reachOf(c, has)) && c.kinds[kind]!.follows.length === 0;
    const limited = isTheirs(reachOf(c, has)) ? "their own " : "some ";
    const isFresh = had.length === 0;
    const opened = beyond(open, reachOf(c, has));
    const followed = !isFresh && followsMore(less, more, kind, isLoss);
    const amounts = isLoss ? undefined : amountsOn(more, kind);
    if (isFresh || opened.length || followed)
      out.push({
        t: "kind",
        kind,
        ...(amounts === undefined ? {} : { amounts }),
        which:
          isFresh && isLoss ? "" : isLoss ? "some " : all ? "" : isFresh ? limited : "some other ",
        hides: isLoss ? [] : withheld(more, kind),
        maybe: isLoss && !isFresh && (!opened.length || isUnsure(open, reachOf(c, has))),
      });
    if (isFresh && isLoss) continue;
    /** Where one thing newly is, given what gave it and what gives it now. */
    const newly = (
      gave: ReadonlyArray<CGrant>,
      gives: ReadonlyArray<CGrant>,
      isEverywhere: boolean,
    ): { readonly which: string; readonly maybe: boolean; readonly by: Reach } | undefined => {
      const [had, has] = [reachOf(less.c, gave), reachOf(c, gives)];
      const by = beyond(had, has);
      if (by.length === 0) return undefined;
      if (gave.length === 0)
        return {
          which: isLoss || isEverywhere ? "" : isTheirs(has) ? "their own " : "some ",
          maybe: false,
          by,
        };
      return { which: isLoss ? "some " : "other ", maybe: isLoss && isUnsure(had, has), by };
    };
    for (const name of moneyFirst(c, kind, Object.keys(c.kinds[kind]!.values))) {
      const inFull = (grants: ReadonlyArray<CGrant>) => grants.filter(({ full }) => full.has(name));
      if (
        !inFull(has).length ||
        (exists(less.c, kind, name) && isWholeValue(less.c, less.who, kind, name))
      )
        continue;
      if (isLoss && !giving(less, kind, name).length) continue;
      const some = newly(inFull(had), inFull(has), true);
      if (some)
        out.push({ t: "field", kind, name, which: some.which, full: true, maybe: some.maybe });
    }
    if (!isFresh)
      for (const name of moneyFirst(c, kind, visible(more, kind))) {
        const isThere = exists(less.c, kind, name);
        if (!isThere && (isLoss || typeOf(c, kind, name)?.t !== "money")) continue;
        if (out.some((one) => one.t === "field" && one.kind === kind && one.name === name))
          continue;
        const gave = giving(less, kind, name);
        const some = newly(gave, giving(more, kind, name), isWhole(has, givesName(name)));
        // What comes or goes with the records themselves is said of those.
        if (
          some === undefined ||
          (gave.length > 0 && !isOnOpen(some.by, reachOf(less.c, gave), open))
        )
          continue;
        out.push({ t: "field", kind, name, which: some.which, maybe: some.maybe });
      }
    for (const name of new Set(has.flatMap((grant) => [...grant.do]))) {
      const does = (grants: ReadonlyArray<CGrant>) => grants.filter((grant) => grant.do.has(name));
      const isEverywhere = (!isFresh || all) && isWhole(has, (grant) => grant.do.has(name));
      const some = newly(does(had), does(has), isEverywhere);
      if (some === undefined) {
        if (followed && !isLoss && name !== "add")
          out.push({ t: "act", kind, name, which: "other ", maybe: false });
        continue;
      }
      if (isLoss && does(had).length > 0 && !isOnOpen(some.by, reachOf(less.c, does(had)), open))
        continue;
      out.push({
        t: "act",
        kind,
        name,
        which: some.which,
        ...(isFresh ? { fresh: true as const } : {}),
        maybe: some.maybe,
      });
    }
    const editors = (grants: ReadonlyArray<CGrant>) =>
      grants.filter((grant) => grant.do.has("add") || grant.do.has("edit"));
    if (!editors(had).length) continue;
    const doing = beyond(reachOf(less.c, editors(had)), reachOf(c, editors(has)));
    for (const name of Object.keys(c.kinds[kind]!.fields)) {
      // One they are newly shown there is theirs to change at once, which seeing it doesn't say.
      const isTold = out.some((one) => one.t === "field" && one.kind === kind && one.name === name);
      if (!giving(less, kind, name).length && (isLoss || !isTold)) continue;
      const sets = ({ c: at }: Eye, grants: ReadonlyArray<CGrant>) =>
        editors(grants).filter((grant) => maySet(at, grant, kind, name));
      const gave = sets(less, had);
      const some = newly(gave, sets(more, has), true);
      if (
        some === undefined ||
        (doing.length > 0 &&
          !isOnOpen(some.by, reachOf(less.c, gave), reachOf(less.c, editors(had))))
      )
        continue;
      out.push({ t: "set", kind, name, which: some.which, maybe: some.maybe });
    }
  }
  return out;
}

/** "add, edit and use “hand out” on some pieces": a step's own name is quoted, never made a verb. */
export const actsWord = (
  { def }: C,
  kind: string,
  acts: ReadonlyArray<string>,
  which = "",
): string => {
  const own = { add: "add", edit: "edit", reverse: "take back" } as Record<string, string>;
  const steps = [
    ...new Set(
      acts.filter((act) => own[act] === undefined).map((act) => `“${moveWord(def, kind, act)}”`),
    ),
  ];
  return `${listed([...acts.flatMap((act) => own[act] ?? []), ...(steps.length ? [`use ${listed(steps)}`] : [])])} ${steps.length ? "on " : ""}${which}${manyOf(def, kind)}`;
};
const groupsOf = <A extends Part>(parts: ReadonlyArray<A>) =>
  [
    ...Map.groupBy(parts, (one) =>
      JSON.stringify([one.kind, one.t, one.which, "full" in one, "fresh" in one]),
    ).values(),
  ].map((some) => ({ first: some[0]!, some }));
type Named = Extract<Part, { readonly name: string }>;
/** "pay on candidates", each group of details with the records it is on. */
const fieldsSay = ({ def }: C, parts: ReadonlyArray<Part>) =>
  groupsOf(parts.filter((one): one is Extract<Part, { t: "field" }> => one.t === "field")).map(
    ({ first: { kind, which, full }, some }) =>
      `${listed(some.map(({ name }) => fieldLabel(def, kind, name)))} on ${which}${manyOf(def, kind)}${full ? ", counting what they can't open" : ""}`,
  );
const actsSay = (c: C, parts: ReadonlyArray<Part>) =>
  groupsOf(parts.filter((one): one is Named => one.t === "act" || one.t === "set")).map(
    ({ first: { t, kind, which, ...rest }, some }) => {
      const names = some.map(({ name }) => name);
      const those = `${which}${manyOf(c.def, kind)}`;
      return t === "set"
        ? `change ${listed(names.map((name) => fieldLabel(c.def, kind, name)))} on ${those}`
        : "fresh" in rest
          ? `${doesOn(c, kind, names)} ${those}`
          : actsWord(c, kind, names, which);
    },
  );
const kindsSay = ({ def }: C, parts: ReadonlyArray<Part>, all: string) =>
  [...Map.groupBy(parts, (one) => (one.t === "kind" ? one.which : undefined))].flatMap(
    ([which, some]) =>
      which === undefined
        ? []
        : [
            which === ""
              ? `${all}${listed(some.map(({ kind }) => manyOf(def, kind)))}`
              : which.startsWith("some ")
                ? `some ${listed(some.map(({ kind }) => `${which.slice("some ".length)}${manyOf(def, kind)}`))}`
                : `${which}${listed(some.map(({ kind }) => manyOf(def, kind)))}`,
          ],
  );

/** What people may newly see or do, with a shorter way to say it when the card is full. */
export type Access = {
  /** With as many names as the full list holds; the others name fewer. */
  readonly full: string;
  readonly long: string;
  /** Without what each may do, but with everything they see and don't. */
  readonly named: string;
  readonly short: string;
  /** Whether even the long way counts some of what stays hidden. */
  readonly counts: boolean;
  /** The steps `long` names, as "kind.move". */
  readonly steps: ReadonlyArray<string>;
  readonly who: Who;
};
const gainSays = (c: C, { who, also, parts }: Said<Part>, isGiven: boolean): Access => {
  const kinds = kindsSay(c, parts, "all ").toSorted(
    (a, b) => Number(b.startsWith("all ")) - Number(a.startsWith("all ")),
  );
  const fields = fieldsSay(c, parts);
  const sees = [...kinds, ...fields];
  const acts = actsSay(c, parts);
  const hidden = parts.flatMap((one) => (one.t === "kind" ? one.hides : []));
  // With one kind in the sentence before it, what stays hidden needs no "on orders".
  const [kind, another] = new Set(parts.map((one) => one.kind));
  const on = another === undefined && kind !== undefined ? ` on ${manyOf(c.def, kind)}` : "";
  const bare = (one: string) => (one.endsWith(on) ? one.slice(0, one.length - on.length) : one);
  const cant = hidden.length ? [cantSee(hidden.map(bare))] : [];
  const amounts = parts.flatMap((one) =>
    one.t === "kind" && one.amounts !== undefined ? [bare(one.amounts)] : [],
  );
  const shown = amounts.length ? [`That includes ${listed(amounts)}.`] : [];
  const more = also ? " also" : "";
  const call = (most: number) => `${callOf(who, most)}${isGiven ? ", now and later," : ""}`;
  const long = (them: string) =>
    [
      `${[
        ...(sees.length ? [`${them} will${more} see ${listed(sees)}`] : []),
        ...(acts.length
          ? [sees.length ? `and can ${listed(acts)}` : `${them} can${more} ${listed(acts)}`]
          : []),
      ].join(" ")}.`,
      ...shown,
      ...cant,
    ].join(" ");
  const them = call(FEW);
  return {
    who,
    full: long(call(MANY)),
    long: long(them),
    named: [
      `${them} will${more} ${sees.length ? `see ${listed(sees)}` : "do more here"}${acts.length && sees.length ? ", and can change some of it" : ""}.`,
      ...shown,
      ...cant,
    ].join(" "),
    short: kinds.length
      ? `${them} will${more} see ${listed([...kinds, ...(fields.length ? ["more details"] : [])])}${hidden.length ? ", but not everything on them" : ""}.`
      : `${them} will ${sees.length ? "see" : "do"} more here.`,
    counts: hidden.some((line) => line.includes("other details")),
    steps: parts.flatMap((one) => (one.t === "act" ? [`${one.kind}.${one.name}`] : [])),
  };
};

/** A sentence with as many names as the full list holds, and one for a chat card. */
type Both = { readonly say: string; readonly short: string };
const lossSays = (c: C, { who, also, parts }: Said<Part>): ReadonlyArray<Both> => {
  const [sure, maybe] = [parts.filter((one) => !one.maybe), parts.filter((one) => one.maybe)];
  const sees = (some: ReadonlyArray<Part>) => [...kindsSay(c, some, ""), ...fieldsSay(c, some)];
  const more = also ? "also " : "";
  return [
    [`will ${more}no longer see`, sees(sure)] as const,
    [`may ${more}no longer see`, sees(maybe)] as const,
    [`can ${more}no longer`, actsSay(c, sure)] as const,
    [`may ${more}no longer be able to`, actsSay(c, maybe)] as const,
  ].flatMap(([verb, what]) => {
    const say = (most: number) => `${callOf(who, most)} ${verb} ${listed(what)}.`;
    return what.length ? [{ say: say(MANY), short: say(FEW) }] : [];
  });
};

/** Everybody these are about, in one sentence. */
export const allOf = (some: ReadonlyArray<{ readonly who: Who }>, does: "more" | "less") => {
  const those = some.filter(({ who }) => !who.everyone).flatMap(({ who }) => who.people);
  const all = some.find(({ who }) => who.everyone)?.who;
  const once = (people: ReadonlyArray<Person>) => [
    ...new Map(people.map((one) => [one.id, one])).values(),
  ];
  const who =
    all === undefined
      ? { everyone: false, people: once(those) }
      : {
          everyone: true,
          people: all.people.filter(({ id }) => !those.some((one) => one.id === id)),
        };
  return `${callOf(who, FEW)} will see or do ${does}.`;
};

/**
 * What a change means for each person: all their roles and everyone's together before it, against
 * after it. Owners see everything and are never among them.
 */
export const peopleSay = (input: {
  readonly before: Side;
  readonly after: Side;
  readonly held: ReadonlyArray<Holder>;
  /** Who has what after it, where it gives or takes any. */
  readonly now?: ReadonlyArray<Holder>;
  readonly isSaid?: (kind: string) => boolean;
}) => {
  const { held, now = held, isSaid = () => true } = input;
  const [before, after] = [input.before, input.after].map(({ c }) => withHeldRoles(c)) as [C, C];
  const them = themOf(held, now);
  const gained = (was: Eye, has: Eye) => partsOf(was, has, isSaid, false);
  const gains = shared(them, (one) => gained(eyeOf(before, one.was), eyeOf(after, one.now)));
  const given = now.filter(
    ({ space, role, person }) =>
      !held.some((one) => one.space === space && one.role === role && one.person === person),
  );
  const isGiven = given.some(({ person }) => person === null);
  /** Given now, and no more than they could see and do without it: its name is all there is to say. */
  const idle = given.filter((one) => {
    const theirs = them.find(({ id }) => id === one.person)!;
    const without = theirs.now.filter((role) => role !== heldIn(one.space, one.role));
    const has = eyeOf(after, theirs.now);
    return (
      gained(eyeOf(before, theirs.was), has).length === 0 ||
      gained(eyeOf(after, without), has).length === 0
    );
  });
  const lost = shared(them, (one) =>
    partsOf(eyeOf(after, one.now), eyeOf(before, one.was), isSaid, true),
  );
  return {
    /** Whether anyone sees or does more, and isn't only given a role by name. */
    isMore: gains.length > 0,
    gains: [
      ...gains.map((one) => gainSays(after, one, one.who.everyone && isGiven)),
      ...[...Map.groupBy(idle, ({ role }) => role)].map(([role, some]): Access => {
        const everyone = some.some(({ person }) => person === null);
        const who = {
          everyone,
          people: everyone ? [] : some.map(({ person, name }) => ({ id: person!, name })),
        };
        const say = (most: number) =>
          `${callOf(who, most)}${everyone ? ", now and later," : ""} will have ${roleWord(role)}.`;
        const short = say(FEW);
        return { who, full: say(MANY), long: short, named: short, short, counts: false, steps: [] };
      }),
    ],
    losses: lost.flatMap((one) => lossSays(before, one)),
    /** All of `losses` in one line, for a card with no room for them. */
    less: allOf(lost, "less"),
    /** What is new on what they open already and they aren't shown. */
    hides: shared(them, (one) => {
      const [was, has] = [eyeOf(before, one.was), eyeOf(after, one.now)];
      return kindsOf(has).flatMap((kind) => {
        if (!isSaid(kind) || !grantsOn(was, kind).length) return [];
        const seen = visible(has, kind);
        const hidden = hiddenOn(after, kind, grantsOn(has, kind), (name) =>
          seen.includes(name),
        ).filter((name) => !exists(before, kind, name));
        return hidden.length
          ? [`${hiddenWords(after, kind, hidden, []).hides} on ${manyOf(after.def, kind)}`]
          : [];
      });
    }).map(({ who, also, parts }): Both => {
      const names = (most: number) =>
        who.everyone
          ? callOf(who, most)
              .replace("Everyone but", "The team except")
              .replace("Everyone", "The team")
          : callOf(who, most);
      const say = (most: number) => cantSee(parts, `${names(most)}${also ? " also" : ""}`);
      return { say: say(MANY), short: say(FEW) };
    }),
    /** Whether anyone could open a kind before. */
    opened: (kind: string) =>
      isSaid(kind) && them.some((one) => grantsOn(eyeOf(before, one.was), kind).length > 0),
  };
};

/** What a role that nobody has yet will show or let do more, for whoever is given it later. */
export const gainsUnheld = (input: {
  readonly before: Side;
  readonly after: Side;
  readonly held: ReadonlyArray<Holder>;
  readonly isNew: (kind: string) => boolean;
}): ReadonlyArray<Both & { readonly must: true }> => {
  const { before, after, held, isNew } = input;
  const c = withHeldRoles(after.c);
  const had = new Set(
    withAlso(
      c,
      held.map(({ space, role }) => heldIn(space, role)),
    ),
  );
  return Object.keys(c.roles).flatMap((id) => {
    const [space = "", role] = id.split("/");
    if (role === undefined || had.has(id)) return [];
    const one = {
      space,
      role,
      person: `\0${id}`,
      name: `Anyone you give the role ${roleWord(role)}`,
    };
    const { gains } = peopleSay({
      before,
      after,
      held: [...held.filter(({ person }) => person === null), one],
      isSaid: (kind) => !isNew(kind),
    });
    return gains.flatMap(({ who, full, short }) =>
      who.people.some(({ id }) => id === one.person) && !who.everyone
        ? [{ say: full, short, must: true as const }]
        : [],
    );
  });
};

/** By kind, the details of it. */
type Details = Map<string, Set<string>>;
/**
 * What going back would show of what was written while it was hidden, by role, or before someone had
 * the role, by person: nobody sees that without an owner having read who and what. `past` is the
 * company as each of those versions had it; one that can't be read any more is taken to have shown
 * nothing.
 */
export const shownAgain = (input: {
  readonly before: C;
  readonly after: C;
  readonly past: ReadonlyMap<number, C>;
  readonly written: ReadonlyArray<WrittenThen>;
  readonly held: ReadonlyArray<Holder>;
  readonly people: ReadonlyArray<CompanyPerson>;
}): ReadonlyArray<string> => {
  const { written, held, people } = input;
  const [before, after] = [withHeldRoles(input.before), withHeldRoles(input.after)];
  const past = new Map([...input.past].map(([version, c]) => [version, withHeldRoles(c)]));
  const shows = (less: Eye, more: Eye, kind: string, name: string) =>
    beyond(reachOf(less.c, giving(less, kind, name)), reachOf(more.c, giving(more, kind, name)))
      .length > 0 || followsMore(less, more, kind, false);
  /** What was written since, by role. */
  const found = new Map<string, Details>();
  /** What was there before someone had their role, by person. */
  const late = new Map<string, Details>();
  const add = (to: Map<string, Details>, who: string, kind: string, name: string) => {
    const kinds: Details = to.get(who) ?? new Map();
    to.set(who, kinds.set(kind, (kinds.get(kind) ?? new Set<string>()).add(name)));
  };
  /** Kinds a role newly opens records of. */
  const opens = new Set<string>();
  const joined = new Map(people.map((one) => [one.id, one.joined ?? 0]));
  // Whoever came since has everyone's roles only from then on.
  const came = people.flatMap(({ id, name, here, owner, joined: at = 0 }) =>
    here && !owner && written.some(({ until }) => until !== undefined && at > until)
      ? held.flatMap((one) => (one.person === null ? [{ ...one, person: id, name }] : []))
      : [],
  );
  for (const { id, name: who, now: roles } of themOf([], [...held, ...came])) {
    const [had, has] = [eyeOf(before, roles), eyeOf(after, roles)];
    /** The roles they had by the end of a version. */
    const rolesBy = (until = Infinity) =>
      (joined.get(id ?? "") ?? 0) > until
        ? []
        : held.flatMap(({ space, role, person, at = 0 }) =>
            (person === null || person === id) && at <= until ? [heldIn(space, role)] : [],
          );
    for (const kind of kindsOf(has))
      for (const name of visible(has, kind)) {
        const value = after.kinds[kind]!.values[name];
        const reads = value ? allReads(after, value.node, kind) : [{ kind, name }];
        const isNew = (rolesThen: (one: WrittenThen) => ReadonlyArray<string>) =>
          written.some((one) => {
            if (!reads.some((read) => read.kind === one.kind && read.name === one.name))
              return false;
            if (one.isLive && !shows(had, has, kind, name)) return false;
            const c = past.get(one.version);
            return c === undefined || shows(eyeOf(c, rolesThen(one)), has, kind, name);
          });
        if (!isNew(() => roles)) {
          if (isNew(({ until }) => rolesBy(until))) add(late, who, kind, name);
          continue;
        }
        for (const role of roles) {
          const own = eyeOf(after, [role]);
          if (giving(own, kind, name).length === 0) continue;
          add(found, role, kind, name);
          if (
            beyond(reachOf(before, grantsOn(had, kind)), reachOf(after, grantsOn(own, kind))).length
          )
            opens.add(`${role} ${kind}`);
        }
      }
  }
  const whatOf = (kinds: Details, isWholly: (kind: string) => boolean = () => false) =>
    listed(
      [...kinds].map(([kind, names]) =>
        isWholly(kind)
          ? manyOf(after.def, kind)
          : `${listed([...names].map((name) => fieldWord(after.def, kind, name)))} on ${manyOf(after.def, kind)}`,
      ),
    );
  // Someone is named beside everyone only for more than everyone sees.
  const all = late.get("everyone");
  const lately = [...late].flatMap(([who, kinds]): ReadonlyArray<readonly [string, string]> => {
    const more = [...kinds].flatMap(([kind, names]) => {
      const left = who === "everyone" ? names : names.difference(all?.get(kind) ?? new Set());
      return left.size > 0 ? [[kind, left] as const] : [];
    });
    return more.length > 0 ? [[who, whatOf(new Map(more))]] : [];
  });
  return [
    ...[...found].map(([role, kinds]) => {
      const isAll = held.some((one) => one.person === null && heldIn(one.space, one.role) === role);
      const who = isAll ? "Everyone" : roleWord(role.slice(role.indexOf("/") + 1));
      const what = whatOf(kinds, (kind) => opens.has(`${role} ${kind}`));
      return `${who} will see ${what}, also what was written since.`;
    }),
    ...[...Map.groupBy(lately, ([, what]) => what)].map(
      ([what, some]) =>
        `${capital(
          counted(
            some.map(([who]) => who),
            MANY,
          ),
        )} will see ${what}, also what was written before.`,
    ),
  ];
};
