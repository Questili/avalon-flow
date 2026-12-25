import type { C, CGrant } from "../lang.ts";
import { heldIn, withAlso } from "../roles.ts";
import { allReads, givenBy, grantsBy, maySet, shows, topKind, totalsOf } from "../sight.ts";
import { isYesNo, NAMES_THEM, whichOf } from "./ruleWords.ts";
import { counted, either, fieldWord, listed, manyOf, typeOf, wordCount } from "./words.ts";

/** Kinds a line names before it counts the rest. */
const NAMED = 4;
/** So short that it is said just as the rule has it: "expenses funded by them". */
const SHORT = 4;
/** Which records, in as many words as a line takes. */
const LONGEST_WHICH = 6;

type Given = { readonly kind: string; readonly grants: ReadonlyArray<CGrant> };
type Part = { readonly space: string; readonly role: string };

const givenIn = (c: C, { space, role }: Part): ReadonlyArray<Given> =>
  [
    ...Map.groupBy(
      withAlso(c, [heldIn(space, role)]).flatMap((one) => givenBy(c, one)),
      ([kind]) => kind,
    ),
  ]
    .filter(([kind]) => c.kinds[kind]?.space === space)
    .map(([kind, all]) => ({ kind, grants: all.map(([, grant]) => grant) }));

/** What a role keeps back of a kind by a mark, as "marked “owners only”". */
const marksOf = (c: C, kind: string, grants: ReadonlyArray<CGrant>) =>
  grants.map((grant) => {
    const [first, ...rest] = grant.see === undefined ? [] : (whichOf(c, kind, grant.see) ?? []);
    const marks = first?.kept?.marks ?? [];
    return new Set(
      marks.filter(
        (mark) => mark.startsWith("marked ") && rest.every((one) => one.kept?.marks.includes(mark)),
      ),
    );
  });

/** Marks another role never sees past, and this one does. */
const seesPast = (c: C, { kind, grants }: Given): ReadonlyArray<string> => {
  const kept = new Set(
    Object.keys(c.roles).flatMap((role) =>
      marksOf(c, kind, grantsBy(c, role, kind)).flatMap((one) => [...one]),
    ),
  );
  const own = marksOf(c, kind, grants);
  return [...kept].filter((mark) => own.some((one) => !one.has(mark)));
};

/** Whether what they may change on a record decides who else opens it. */
const opensToOthers = (c: C, { kind, grants }: Given) => {
  const asked = new Set(
    Object.values(c.roles).flatMap((given) =>
      Object.entries(given).flatMap(([on, all]) =>
        all.flatMap((grant) =>
          grant.see === undefined
            ? []
            : allReads(c, grant.see, on).flatMap((one) => (one.kind === kind ? [one.name] : [])),
        ),
      ),
    ),
  );
  return [...asked].some((name) => {
    const type = typeOf(c, kind, name);
    return (
      c.kinds[kind]!.fields[name] !== undefined &&
      (type?.t === "person" || type?.t === "people" || isYesNo(type)) &&
      grants.some((grant) => grant.do.has("edit") && maySet(c, grant, kind, name))
    );
  });
};

/** Being part of what a record hangs under is being part of it, however many links up that is. */
const nearest = (which: string) =>
  which.replace(/^whose (?:.*'s )?(“[^”]+”|\S+) they are part of$/, "whose $1 they are part of");
/** Which records of a kind: all, those a few words say, or some. */
const scopeOf = (c: C, { kind, grants }: Given) => {
  const which = grants.map((grant) => (grant.see === undefined ? [] : whichOf(c, kind, grant.see)));
  if (
    which.some(
      (one) => one?.length === 0 || one?.some((group) => group.those === "" && !group.also.length),
    )
  )
    return "all";
  const groups = which.flatMap((one) => one ?? []);
  const whole = [...new Set(groups.flatMap((group) => [group.those, ...group.also]))];
  if (whole.length === 1 && !which.includes(undefined) && wordCount(whole[0]!) < SHORT)
    return whole[0]!;
  const said = [...new Set(groups.flatMap((group) => group.brief))];
  const [first] = said.map(nearest);
  if (first === undefined || which.includes(undefined) || wordCount(first) > LONGEST_WHICH)
    return "some";
  return said.length === 1 ? first : first === NAMES_THEM ? `${first}, or some others` : "some";
};
const named = (scope: string, kinds: ReadonlyArray<string>) =>
  scope === "all" || scope === "some"
    ? `${scope} ${counted(kinds, NAMED)}`
    : `${counted(kinds, NAMED)} ${scope}`;

/**
 * What a role gives, in one line a person would say: "Sees and adds expenses funded by them, with
 * amounts." Whatever gives more than its name lets on is always in it: amounts, long notes, records
 * kept from others, and opening records to others. The rest waits behind the line (`roleSays`).
 */
export const roleGlance = (c: C, parts: ReadonlyArray<Part>): string => {
  const given = parts.flatMap((part) => givenIn(c, part));
  if (given.length === 0) return "Opens nothing yet.";
  const many = (some: ReadonlyArray<Given>) => some.map(({ kind }) => manyOf(c.def, kind));
  const does = ({ grants }: Given, act: string) => grants.some((grant) => grant.do.has(act));
  const changes = (one: Given) =>
    one.grants.some((grant) => [...grant.do].some((act) => act !== "add"));
  const own = new Map(given.map((one) => [one.kind, scopeOf(c, one)]));
  /** One that follows another is open only as far as that is. */
  const reached = (kind: string): string =>
    own.get(kind) === "all" &&
    c.kinds[kind]!.follows.some(
      (link) => (own.get(topKind(c, c.kinds[kind]!.fields[link]!.d.to!)) ?? "all") !== "all",
    )
      ? "some"
      : own.get(kind)!;
  const which = new Map(given.map((one) => [one, reached(one.kind)]));
  // Several rules at once are too many for a line, which then says only that it isn't all.
  const rules = new Set([...which.values()].filter((one) => one !== "all"));
  const scopes = [
    ...Map.groupBy(given, (one) =>
      rules.size > 1 && which.get(one) !== "all" ? "some" : which.get(one)!,
    ),
  ];
  const adds = given.filter((one) => does(one, "add"));
  const edits = given.filter(changes);

  const details = given.flatMap(({ kind, grants }) =>
    [...Object.keys(c.kinds[kind]!.fields), ...Object.keys(c.kinds[kind]!.values)].map((name) => ({
      money: typeOf(c, kind, name)?.t === "money",
      long:
        c.kinds[kind]!.fields[name]?.d.long === true &&
        c.kinds[kind]!.fields[name]?.d.as === undefined,
      word: fieldWord(c.def, kind, name),
      isShown: grants.some((grant) => shows(c, grant, kind, name)),
    })),
  );
  const money = details.filter((one) => one.money);
  const notes = (isShown: boolean) =>
    [
      ...new Set(
        details.filter((one) => one.long && one.isShown === isShown).map((one) => one.word),
      ),
    ].toSorted((a, b) => a.length - b.length);
  const totals = parts.map(({ space, role }) => {
    const brought = withAlso(c, [heldIn(space, role)]).map((one) => one.slice(space.length + 1));
    const { whole, partly } = totalsOf(c, brought, space);
    const isMoney = (key: string) => c.figures[key]!.node.ty.t === "money";
    return { whole: whole.some(isMoney), some: partly.some(isMoney) };
  });
  const seesMoney = [...money.map((one) => one.isShown), ...totals.map((one) => one.some)].includes(
    true,
  );
  // A total over every record tells of those they can't open.
  const seesTotals = totals.some((one) => one.whole);
  const shown = [
    ...(seesMoney ? ["amounts"] : []),
    ...(seesTotals ? ["totals of everything"] : []),
    ...notes(true),
  ];
  const hidden = [
    ...(money.length > 0 && !seesMoney ? ["amounts"] : []),
    ...notes(false).filter((word) => !notes(true).includes(word)),
  ];
  const past = given.flatMap((one) =>
    seesPast(c, one).map((mark) => `${which.get(one) === "all" ? "those" : "some"} ${mark}`),
  );
  const tail = [
    ...(shown.length ? [`, with ${counted(shown, 4, "more")}`] : []),
    ...(past.length ? [`, even ${listed([...new Set(past)])}`] : []),
  ].join("");

  const isOne = scopes.length === 1 && scopes[0]![0] !== "all";
  const isSame = (some: ReadonlyArray<Given>) => some.length === 0 || some.length === given.length;
  const together = isOne && isSame(adds) && isSame(edits);
  const verbs = together
    ? listed(["sees", ...(adds.length ? ["adds"] : []), ...(edits.length ? ["changes"] : [])])
    : "sees";
  const isBoth = adds.length === edits.length && adds.every((one) => edits.includes(one));
  const acts = (verb: string, some: ReadonlyArray<Given>) =>
    some.length === 0
      ? []
      : [
          `${verb} ${some.length === given.length && !(adds.length && edits.length && !isBoth) ? "them" : counted(many(some), NAMED)}`,
        ];
  const acting = together
    ? ""
    : isBoth
      ? listed(acts("adds and changes", adds))
      : listed([...acts("adds", adds), ...acts("changes", edits)]);
  const opened = given.filter((one) => opensToOthers(c, one));
  return [
    `${verbs} ${listed(scopes.map(([scope, some]) => named(scope, many(some))))}${tail}`,
    acting,
    opened.length === 0
      ? ""
      : `can open ${opened.length === given.length && given.length === 1 ? "them" : counted(many(opened), NAMED)} to others`,
    hidden.length === 0 ? "" : `can't see ${either(hidden)}`,
  ]
    .filter((one) => one !== "")
    .map((one) => `${one.charAt(0).toUpperCase()}${one.slice(1)}.`)
    .join(" ");
};
