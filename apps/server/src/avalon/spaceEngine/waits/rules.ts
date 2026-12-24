// rules.ts: a wait has to reach someone who can open the record and answer it. What would not is refused here.
import { asksWho, OWNERS, type C, type CKind, type OnlyIf, type Wait } from "../lang.ts";
import { Problem } from "../parse.ts";
import { withAlso } from "../roles.ts";
import { directReads, grantsOf, isLink, mayRead, shows, topKind } from "../sight.ts";

const roleProblems = (c: C, k: CKind, w: Wait, at: string): ReadonlyArray<Problem> => {
  const role = w.on;
  const asker = { owner: false, roles: withAlso(c, [role]) };
  const grants = grantsOf(c, asker, k.name);
  if (grants.length === 0)
    return [
      new Problem(
        at,
        `${role} can't open ${k.name}, so they would never be asked. Let them see it under roles.`,
      ),
    ];
  const moves = new Set(grants.flatMap((grant) => [...grant.do]));
  if (moves.size === 0)
    return [
      new Problem(
        at,
        `${role} can't do anything to ${k.name}, so there is nothing to ask them for. Say what they may do under roles.`,
        [`roles.${role}.${topKind(c, k.name)}.do`],
      ),
    ];
  const out: Problem[] = [];
  for (const node of [k.done, w.while])
    if (node && !mayRead(c, asker, node, k.name)) {
      const hidden = directReads(c, node, k.name).flatMap((read) => {
        const by = read.kind ? grantsOf(c, asker, read.kind) : [];
        const isShown =
          !read.kind || by.some((one) => isLink(read) || shows(c, one, read.kind, read.name));
        return isShown ? [] : [read.kind === k.name ? read.name : `${read.kind}.${read.name}`];
      });
      out.push(
        new Problem(
          at,
          `${role} isn't shown ${[...new Set(hidden)].join(", ")}, which says when it waits, so they would never be asked. Add it to their \`show\`.`,
        ),
      );
    }
  if (k.part || (w.while && asksWho(c, w.while))) return out;
  for (const move of moves) {
    if (!k.only[move]?.some((rule) => asksWho(c, rule.node))) continue;
    const written = k.d.moves![move]!.only_if!;
    const tests = typeof written.is === "string" ? [written as OnlyIf] : Object.values(written);
    out.push(
      new Problem(
        at,
        `"${move}" is refused to some people by who they are. Say in \`while\` who isn't asked: \`me\` there is the person asked.`,
        tests.map((one) => one.is),
      ),
    );
  }
  return out;
};

export const waitProblems = (c: C): ReadonlyArray<Problem> =>
  Object.values(c.kinds).flatMap((k) =>
    k.waits.flatMap((w) => {
      const at =
        typeof k.d.waits?.on === "string"
          ? `kinds.${k.name}.waits`
          : `kinds.${k.name}.waits.${w.name}`;
      // An owner opens and may do everything, so there is nothing to ask of a role.
      if (w.who === undefined)
        return w.on === OWNERS && !(OWNERS in c.roles) ? [] : roleProblems(c, k, w, at);
      return w.while && asksWho(c, w.while)
        ? [
            new Problem(
              at,
              "`me` in `while` is the person asked, so it goes with a wait on a role. Name the field instead.",
            ),
          ]
        : [];
    }),
  );
