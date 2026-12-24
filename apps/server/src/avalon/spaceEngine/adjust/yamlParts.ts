import { isMap, isSeq, type Document, type Pair, type YAMLMap } from "yaml";

import { alsoIn, grantsIn, type Def } from "../lang.ts";

export const asMap = (doc: Document, path: ReadonlyArray<string>): YAMLMap | undefined => {
  const found = doc.getIn(path, true);
  return isMap(found) ? found : undefined;
};

export const ensureMap = (doc: Document, path: ReadonlyArray<string>): YAMLMap => {
  const existing = asMap(doc, path);
  if (existing !== undefined) return existing;
  doc.setIn(path, doc.createNode({}));
  return doc.getIn(path, true) as YAMLMap;
};

export const stringList = (node: unknown): Array<string> =>
  isSeq(node) ? node.items.map((item) => String((item as { value?: unknown })?.value ?? item)) : [];

export const flowList = (doc: Document, items: ReadonlyArray<string>) =>
  doc.createNode([...items], { flow: true });

export const keyOf = (pair: Pair): string =>
  String((pair.key as { value?: unknown } | null)?.value ?? pair.key);

/** Changes the label people read now. Where there is one for each language, the others stay. */
export const setLabel = (at: YAMLMap, key: string, label: string) => {
  const held = at.get(key, true);
  if (!isMap(held)) {
    at.set(key, label);
    return;
  }
  const shown =
    ["one", "label", "en"].find((name) => held.has(name)) ??
    held.items.map(keyOf).find((name) => typeof held.get(name) === "string");
  held.set(shown ?? "en", label);
};

export type MoveNode = {
  readonly id: string;
  readonly node: YAMLMap;
  readonly from: ReadonlyArray<string>;
  readonly to: string;
};
export const movesIn = (moves: YAMLMap): ReadonlyArray<MoveNode> =>
  moves.items.flatMap((pair) =>
    isMap(pair.value)
      ? [
          {
            id: keyOf(pair),
            node: pair.value,
            from: stringList(pair.value.get("from", true)),
            to: String(pair.value.get("to") ?? ""),
          },
        ]
      : [],
  );

/** Every grant a role gives on a kind: one, or a list of them. */
export const grantsAt = (role: YAMLMap, kind: string): ReadonlyArray<YAMLMap> => {
  const given = role.get(kind, true);
  return (isSeq(given) ? given.items : [given]).filter((one) => isMap(one));
};

/**
 * Who takes a step put into a story by hand: whoever is nearest of those the story says may, else an
 * owner. Nothing where the story says nobody's role, or its teller may.
 */
export const takenIn = (
  doc: Document,
  story: YAMLMap,
  kind: string,
  move: string,
  near: ReadonlyArray<unknown>,
): { readonly who?: string } => {
  const told = story.toJS(doc) as NonNullable<Def["examples"]>[number];
  if (told.people === undefined) return {};
  const people = told.people;
  const me = told.me ?? "owner";
  const def = doc.toJS() as Def;
  const may = (person: string) =>
    [people[person] ?? "owner"]
      .flat()
      .some(
        (role) =>
          role === "owner" ||
          [role, ...alsoIn(def, role)].some((one) =>
            grantsIn(def, one).some(
              ([on, grants]) =>
                on === kind && [grants].flat().some((grant) => grant.do?.includes(move)),
            ),
          ),
      );
  const beside = near.flatMap((one) =>
    isMap(one) && one.has("who") ? [String(one.get("who"))] : [],
  );
  const who = [...beside, me, ...Object.keys(people)].find(may);
  if (who === undefined) story.setIn(["people", "owner"], "owner");
  return who === me ? {} : { who: who ?? "owner" };
};
