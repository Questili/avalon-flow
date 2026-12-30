import type { AvalonEngineRoleLine } from "@t3tools/contracts/avalonEngine";

import type { C, CGrant } from "../lang.ts";
import { heldIn } from "../roles.ts";
import { figureLabel } from "../service/words.ts";
import { allReads, givenBy, maySet, totalsOf } from "../sight.ts";
import { SAYS_WHERE_TO } from "../textShapes.ts";
import { covers, isYesNo, NAMES_THEM, orElse, whichOf, type Which } from "./ruleWords.ts";
import {
  capital,
  counted,
  fieldWord,
  listed,
  manyOf,
  moveWord,
  typeOf,
  wordCount,
  either,
} from "./words.ts";

/** Steps, or the few details shown, that a line can name. */
const NAMED = 4;
/** Hidden details a line can name before it counts the rest. */
const HIDDEN = 5;
/** What is kept back is one short clause; anything longer waits behind the line. */
const LONGEST_EXCEPT = 9;
const quoted = (word: string) => `“${word}”`;

const thoseWords = (which: Which, more: Array<string>) => {
  const some = [which.those, ...which.also].filter((one) => one !== "");
  const those = some.length ? some.map((one) => `those ${one}`).join(", and ") : "all of them";
  if (which.except === undefined) return those;
  if (wordCount(which.except) <= LONGEST_EXCEPT) return `${those}, except any ${which.except}`;
  more.push(`Kept back: any ${which.except}.`);
  return `${those}, except ${which.glance ?? "some a rule here keeps back"}`;
};
const groups = (some: ReadonlyArray<Which>, more: Array<string>) =>
  some.map((one) => thoseWords(one, more)).join(". Also ");

/** A line read at a glance; a longer one gives way to `brief` and waits behind it whole. */
const LONGEST_LINE = 18;
/** A few words less aren't worth leaving anything out. */
const WORTH_IT = 0.8;
/** Which records in a few words: "Those that name them, or marked shared. Not every private one." */
const briefWords = (some: ReadonlyArray<Which>): string | undefined => {
  const which = [...new Set(some.flatMap((one) => one.brief))];
  if (which.length === 0) return undefined;
  const kept = some.flatMap((one) => one.kept ?? []);
  const marks = [...new Set(kept.flatMap((one) => one.marks))];
  const those = `Those ${orElse(which)}`;
  if (kept.length === 0) return those;
  if (marks.length === 0) return `${those}, except some a rule here keeps back`;
  // One kept back from some of them may still be open to them another way.
  if (kept.length < some.length) return `${those}. Not every one ${orElse(marks)}`;
  const others = kept.some((one) => one.more) ? " or kept back by another rule" : "";
  return `${those}, but none ${either(marks)}${others}`;
};

type Held = { readonly grant: CGrant; readonly which: ReadonlyArray<Which> | "all" | undefined };

const shows = (grant: CGrant, name: string) => !grant.show || grant.show.has(name);
const isShownBy = (grants: ReadonlyArray<CGrant>, name: string) =>
  grants.some((grant) => shows(grant, name));
/** What a record has to tell. A yes or no the Space works out for its own rules is no detail of it. */
const detailsOf = (c: C, kind: string) => [
  ...(c.kinds[kind]!.stages.length ? ["stage"] : []),
  ...Object.keys(c.kinds[kind]!.fields),
  ...Object.keys(c.kinds[kind]!.values).filter((name) => !isYesNo(typeOf(c, kind, name))),
];
/** What none of these grants shows of a kind they open. */
export const hiddenOn = (
  c: C,
  kind: string,
  grants: ReadonlyArray<CGrant>,
  isShown = (name: string) => isShownBy(grants, name),
) => {
  // A mark the rule itself goes by is no secret: whatever they open answers it.
  const asked = new Set(
    grants.flatMap(({ see }) =>
      see ? allReads(c, see, kind).flatMap((one) => (one.kind === kind ? [one.name] : [])) : [],
    ),
  );
  return detailsOf(c, kind).filter(
    (name) => !isShown(name) && !(asked.has(name) && isYesNo(typeOf(c, kind, name))),
  );
};

export const moneyFirst = (c: C, kind: string, names: ReadonlyArray<string>) => {
  const rank = (name: string) => {
    const type = typeOf(c, kind, name)?.t;
    return type === "money" ? 0 : type === "person" || type === "people" ? 1 : 2;
  };
  return names.toSorted((a, b) => rank(a) - rank(b));
};
/** Amounts, then how to reach or pay someone, then the rest, by what the definition says a detail holds. */
const telling = (c: C, kind: string, name: string) => {
  if (typeOf(c, kind, name)?.t === "money") return 0;
  const { as = "" } = c.kinds[kind]!.fields[name]?.d ?? {};
  return as === "phone" || SAYS_WHERE_TO.has(as) ? 1 : 2;
};
/** What is shown of a kind, the most telling first. Nothing when it is all shown and nothing special. */
const shownWords = (c: C, kind: string, seen: ReadonlyArray<string>, isAll: boolean) => {
  if (seen.length === 0 || (isAll && seen.every((name) => telling(c, kind, name) === 2)))
    return undefined;
  const order = seen.toSorted((a, b) => telling(c, kind, a) - telling(c, kind, b));
  return capital(
    counted([...new Set(order.map((name) => fieldWord(c.def, kind, name)))], HIDDEN, "more"),
  );
};
/** Hidden details at a glance: money first, then who, then the rest by name or by number. */
export const hiddenWords = (
  c: C,
  kind: string,
  hidden: ReadonlyArray<string>,
  /** What is shown beside them: naming a few of those says a long list sooner. */
  seen: ReadonlyArray<string>,
) => {
  const details = detailsOf(c, kind);
  const named = (names: ReadonlyArray<string>) => names.map((name) => fieldWord(c.def, kind, name));
  if (hidden.length > HIDDEN && seen.length <= NAMED && seen.length > 0)
    return { hides: `Everything but ${listed(named(seen))}`, hidden: named(hidden).map(capital) };
  const money = details.filter((name) => typeOf(c, kind, name)?.t === "money");
  const noMoney = money.length > 1 && money.every((name) => hidden.includes(name));
  const order = moneyFirst(c, kind, hidden);
  if (hidden.length <= HIDDEN) return { hides: capital(listed(named(order))) };
  const said = noMoney ? order.filter((name) => !money.includes(name)) : order;
  const room = noMoney ? HIDDEN - 1 : HIDDEN;
  // One more name takes no more room than saying there is one more.
  const shown = said.length <= room ? said : said.slice(0, room - 1);
  const rest = said.length - shown.length;
  return {
    hides: capital(
      listed([
        ...(noMoney ? ["all amounts"] : []),
        ...named(shown),
        ...(rest > 0 ? [`${rest} other details`] : []),
      ]),
    ),
    hidden: named(order).map(capital),
  };
};

type Acts = {
  readonly add: boolean;
  /** Said of a record itself: "edit those …". */
  readonly own: ReadonlyArray<string>;
  /** Said of a step on it, by its button: "choose “Give back” on those …". */
  readonly steps: ReadonlyArray<string>;
};
const wordsOf = ({ add, own, steps }: Acts) => [...(add ? ["add"] : []), ...own, ...steps];
/** Many steps are said as that, and named behind the line. */
const actsOf = (c: C, kind: string, acts: Iterable<string>, more: Array<string>): Acts => {
  const all = new Set(acts);
  // Two steps of one name, each from its own stage, are one to whoever reads this.
  const said = (some: ReadonlyArray<string>) => [
    ...new Set(some.map((act) => quoted(capital(moveWord(c.def, kind, act))))),
  ];
  const every = Object.keys(c.kinds[kind]!.d.moves ?? {});
  const steps = said(every.filter((act) => all.has(act)));
  const left = said(every.filter((act) => !all.has(act)));
  const most = steps.length >= NAMED && left.length < NAMED;
  if (most) {
    const named = `Actions: ${listed(steps)}.${left.length ? ` Not ${listed(left)}.` : ""}`;
    if (!more.includes(named)) more.push(named);
  }
  return {
    add: all.has("add"),
    own: [...(all.has("edit") ? ["edit"] : []), ...(all.has("reverse") ? ["take back"] : [])],
    steps: most
      ? [left.length ? "take most actions" : "take every action"]
      : steps.length
        ? [`choose ${listed(steps)}`]
        : [],
  };
};

/** What these acts are on a kind, ending where its name follows. */
export const doesOn = (c: C, kind: string, acts: Iterable<string>) => {
  const does = actsOf(c, kind, acts, []);
  return `${listed(wordsOf(does))}${does.steps.length ? " on" : ""}`;
};

const sayKind = (
  c: C,
  kind: string,
  grants: ReadonlyArray<CGrant>,
): Omit<AvalonEngineRoleLine, "of"> => {
  const { def } = c;
  const more: Array<string> = [];
  const held = grants.map((grant): Held => ({
    grant,
    which: grant.see === undefined ? "all" : whichOf(c, kind, grant.see),
  }));
  const within = (inner: Held, outer: Held) =>
    outer.which === "all" ||
    (Array.isArray(outer.which) && Array.isArray(inner.which) && covers(outer.which, inner.which));
  // What one of these opens another may open too: only the widest say which records there are.
  const wide = held.filter(
    (one, at) =>
      !held.some((other, i) => i !== at && within(one, other) && (!within(other, one) || i < at)),
  );
  const every = wide.some((one) => one.which === "all");
  const known = wide.flatMap((one) => (Array.isArray(one.which) ? one.which : []));
  const behind = c.kinds[kind]!.follows.map((link) => fieldWord(def, kind, link));
  const whole = known.length ? capital(groups(known, more)) : "";
  const brief = wordCount(whole) > LONGEST_LINE ? briefWords(known) : undefined;
  const isBrief = brief !== undefined && wordCount(brief) < wordCount(whole) * WORTH_IT;
  if (isBrief) more.unshift(`Sees: ${whole}.`);
  const sees = [
    every
      ? behind.length
        ? "Those"
        : "All of them"
      : known.length
        ? isBrief
          ? brief
          : whole
        : "Some, picked by a rule here",
    ...(!every && known.length && wide.some((one) => one.which === undefined)
      ? [". Also some picked by a rule here"]
      : []),
    ...(behind.length
      ? [`${every ? "" : ". Only those"} whose ${listed(behind)} they can open`]
      : []),
  ].join("");

  const details = detailsOf(c, kind);
  const everywhere = wide.length === 1 ? wide[0]! : undefined;

  const can: Array<string> = [];
  const wideActs = new Set<string>();
  for (const { grant } of everywhere ? held.filter((one) => within(everywhere, one)) : [])
    for (const act of grant.do) wideActs.add(act);
  // Adding is never about one that is there already, so whichever part gives it, it is said first.
  if (held.some((one) => one.grant.do.has("add"))) wideActs.add("add");
  const all = wordsOf(actsOf(c, kind, wideActs, more));
  if (all.length) can.push(listed(all));
  for (const [at, one] of held.entries()) {
    if (everywhere && within(everywhere, one)) continue;
    const said = (act: string) =>
      act === "add" ||
      wideActs.has(act) ||
      held.some(
        (other, i) =>
          within(one, other) && (!within(other, one) || i < at) && other.grant.do.has(act),
      );
    const acts = actsOf(
      c,
      kind,
      [...one.grant.do].filter((act) => !said(act)),
      more,
    );
    const extra = details.filter(
      (name) =>
        shows(one.grant, name) &&
        !held.some((other) => within(one, other) && other !== one && shows(other.grant, name)),
    );
    const does = [
      ...wordsOf(acts),
      ...(extra.length ? [`see ${listed(extra.map((name) => fieldWord(def, kind, name)))}`] : []),
    ];
    if (does.length === 0) continue;
    const on = acts.steps.length > 0 || extra.length > 0 ? "on " : "";
    const doing = narrowed(listed(does), on, one, everywhere, more);
    if (wordCount(doing) <= LONGEST_LINE) can.push(doing);
    else {
      const which = Array.isArray(one.which)
        ? one.which.flatMap((group: Which) => group.brief)
        : [];
      // Not every way of being named on one lets them act, so that is left to the whole line.
      const short = `those ${orElse(which)}`;
      const isSaid =
        which.length > 0 && !which.includes(NAMES_THEM) && wordCount(short) <= LONGEST_LINE;
      can.push(`${listed(does)} ${on}${isSaid ? short : "only some of those"}`);
      more.push(`Can: ${capital(doing)}.`);
    }
  }
  const hidden = hiddenOn(c, kind, grants);
  // What they see, may change the rest of, and can't change: the plainest way two roles differ.
  const acting = held.filter((one) => one.grant.do.has("edit"));
  const fixed = acting.length
    ? Object.values(c.kinds[kind]!.fields)
        .filter(
          ({ name, d }) =>
            !d.auto &&
            d.type !== "serial" &&
            !hidden.includes(name) &&
            !acting.some((one) => maySet(c, one.grant, kind, name)),
        )
        .map(({ name }) => fieldWord(def, kind, name))
    : [];
  if (fixed.length > 0 && fixed.length < NAMED) can.push(`Can't change ${either(fixed)}`);
  else if (fixed.length > 0) more.push(`Can't change ${either(fixed)}.`);
  const full = [...new Set(held.flatMap((one) => [...one.grant.full]))];
  /** Shown on every record they open: what only some of them show is said with those, under `can`. */
  const isOnAll = (name: string) =>
    wide.every((one) =>
      held.some((other) => (other === one || within(one, other)) && shows(other.grant, name)),
    );
  const seen = details.filter(isOnAll);
  const isAll =
    hidden.length === 0 && !details.some((name) => !isOnAll(name) && isShownBy(grants, name));
  const told = shownWords(c, kind, seen, isAll);
  return {
    ...(told === undefined ? {} : { shows: told }),
    sees: `${sees}.`,
    ...(can.length ? { can: `${can.map(capital).join(". ")}.` } : {}),
    ...(hidden.length
      ? {
          hides: hidden.length === 1 ? "1 detail" : `${hidden.length} details`,
          hidden: moneyFirst(c, kind, hidden).map((name) => capital(fieldWord(def, kind, name))),
        }
      : {}),
    ...(full.length || more.length
      ? {
          more: [
            ...more,
            ...(full.length
              ? [
                  `Sees ${listed(full.map((name) => fieldWord(def, kind, name)))} in full, counting what they can't open.`,
                ]
              : []),
          ],
        }
      : {}),
  };
};
/** What they do to only some of what they see: all but a few, or those few, whichever is shorter. */
const narrowed = (
  does: string,
  /** What joins it to the records: "edit those …", "take every action on those …". */
  on: string,
  one: Held,
  outer: Held | undefined,
  more: Array<string>,
): string => {
  if (!Array.isArray(one.which)) return `${does} ${on}some, picked by a rule here`;
  const around = Array.isArray(outer?.which) ? outer.which : [];
  const reached = new Set(one.which.flatMap((which) => which.labels));
  const left = around.flatMap((which) => which.labels).filter((label) => !reached.has(label));
  const short = left.every((label) => !/^(?:$|whose |where |that have )/.test(label));
  if (left.length > 0 && short && left.length <= reached.size)
    return `${does}, except ${on}those only ${either(left)}`;
  // What is kept from them was said once already.
  const said = new Set(around.map((which) => which.except));
  const which = one.which.map((group) =>
    said.has(group.except) ? { ...group, except: undefined } : group,
  );
  return `${does} ${on}${groups(which, more).replaceAll(". Also ", `, and ${on}`)}`;
};

/** What a role of one Space sees and may do, a line for each kind. No agent writes any of it. */
export function roleSays(c: C, space: string, role: string): ReadonlyArray<AvalonEngineRoleLine> {
  const lines: Array<{
    readonly many: string[];
    readonly key: string;
    readonly line: Omit<AvalonEngineRoleLine, "of">;
  }> = [];
  // By its name in its Space, so another Space's role of the same name brings nothing here.
  const brings = (c.also[heldIn(space, role)] ?? []).map((one) => one.slice(space.length + 1));
  const kinds = Map.groupBy(
    [role, ...brings].flatMap((one) =>
      givenBy(c, one).filter(([kind]) => c.kinds[kind]?.space === space),
    ),
    ([kind]) => kind,
  );
  const asked = new Set([role, ...brings]);
  for (const [kind, all] of kinds) {
    const said = sayKind(
      c,
      kind,
      all.map(([, grant]) => grant),
    );
    const waits = c.kinds[kind]!.waits.some((one) => one.who === undefined && asked.has(one.on));
    const line = waits
      ? { ...said, can: `${said.can ?? ""} Is asked about them until someone answers.`.trim() }
      : said;
    const key = JSON.stringify(line);
    // Kinds with the same rights are named together.
    const same = lines.find((one) => one.key === key);
    const many = manyOf(c.def, kind);
    if (same) same.many.push(many);
    else lines.push({ many: [many], key, line });
  }
  const { whole, partly } = totalsOf(c, [role, ...brings], space);
  const labels = (keys: ReadonlyArray<string>) =>
    capital(listed(keys.map((key) => figureLabel(c, key).toLowerCase())));
  const totals = [
    ...(whole.length ? [`${labels(whole)}, over every record.`] : []),
    ...(partly.length ? [`${labels(partly)}, over only what they can open.`] : []),
  ];
  return [
    ...lines.map(({ many, line }) => ({ of: capital(listed(many)), ...line })),
    ...(totals.length ? [{ of: "Totals", sees: totals.join(" ") }] : []),
  ];
}

/** What is hidden as one sentence, on every card alike. */
export const cantSee = (hides: ReadonlyArray<string>, who?: string) =>
  `${who === undefined ? "Can't" : `${who} can't`} see ${hides
    .map((one) => `${one.charAt(0).toLowerCase()}${one.slice(1)}`.replace(/^every/, "any"))
    .join(", or ")}.`;

const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
/** The same as sentences, for a chat or a card that holds only words. */
export const roleText = (lines: ReadonlyArray<AvalonEngineRoleLine>): ReadonlyArray<string> =>
  lines.length === 0
    ? ["Opens nothing yet."]
    : lines.map(({ of, shows, sees, can, hides }) =>
        [
          `${of}: sees ${shows === undefined ? "" : `${lower(shows)} on `}${lower(sees)}`,
          can === undefined ? "Can only look." : `Can ${lower(can)}`,
          ...(hides === undefined ? [] : [cantSee([hides])]),
        ].join(" "),
      );
