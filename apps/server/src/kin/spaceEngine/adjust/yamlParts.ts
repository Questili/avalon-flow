import { isMap, isSeq, type Document, type Pair, type YAMLMap } from "yaml";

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
