import { type Document, parseDocument } from "yaml";

import type { Def } from "../lang.ts";
import type { Raw, Source } from "../types.ts";
import type { Brought } from "./bringOver.ts";
import { fieldFor, type Given, nameFrom, placesIn, TAKEN } from "./ownLists.ts";

type Extra = { readonly words: string; readonly given: Map<string, Given> };
type Screen = Readonly<Record<string, unknown>>;

/**
 * The starter Spaces made to fit one company: its own categories, deal stages, number style and
 * check-in days, and a field for whatever its entries say that no starter has a place for. Nothing
 * an entry said is ever turned into a note, which people who couldn't read it before would read.
 */
export const openFit = (sources: ReadonlyArray<Source>) => {
  const docs = sources.map((source) => {
    const doc: Document = parseDocument(source.body);
    return { source, doc, def: doc.toJS() as Def };
  });
  const home = (kind: string) => {
    const found = docs.find((one) => one.def.kinds?.[kind] !== undefined);
    if (found === undefined) throw new Error(`No starter Space has the kind ${kind}.`);
    return found;
  };
  const taken = new Map<string, Set<string>>();
  const takenOn = (kind: string) => {
    const held =
      taken.get(kind) ??
      new Set([
        ...TAKEN,
        ...docs.flatMap(({ def }) =>
          [def.kinds?.[kind], def.uses?.[kind]].flatMap((one) => [
            ...Object.keys(one?.fields ?? {}),
            ...Object.keys(one?.values ?? {}),
          ]),
        ),
      ]);
    taken.set(kind, held);
    return held;
  };
  const extras = new Map<string, Map<string, Extra>>();

  const offered = new Set<string>();
  const choice = (kind: string, field: string, value: string) => {
    const said = `${kind}.${field}=${value}`;
    if (offered.has(said)) return;
    offered.add(said);
    const { doc } = home(kind);
    const path = ["kinds", kind, "fields", field, "of"];
    const of = (doc.toJS() as Def).kinds![kind]!.fields[field]!.of!.map(String);
    if (!of.includes(value)) doc.addIn(path, value);
  };
  /** Says what an entry holds that no field of its kind does, in a field of its own. */
  const extra = (kind: string, key: string, words: string, id: string, given: Given) => {
    const all = extras.get(kind) ?? new Map<string, Extra>();
    extras.set(kind, all);
    const one = all.get(key) ?? { words, given: new Map<string, Given>() };
    all.set(key, one);
    one.given.set(id, given);
  };
  /** A field the company added to a list, there whether or not an entry uses it yet. */
  const offers = (kind: string, key: string, words: string) => {
    const all = extras.get(kind) ?? new Map<string, Extra>();
    extras.set(kind, all);
    if (!all.has(key)) all.set(key, { words, given: new Map() });
  };
  const places = (kind: string, field: string, value: string | null) => {
    if (value === null) return;
    const { doc } = home(kind);
    const path = ["kinds", kind, "fields", field, "places"];
    const now = Number(doc.getIn(path) ?? 2);
    if (placesIn(value) > now) doc.setIn(path, Math.min(6, placesIn(value)));
  };
  const words = (kind: string, name: string) => {
    home(kind).doc.setIn(["kinds", kind, "words", "many"], name);
  };
  const pattern = (kind: string, text: string) => {
    home(kind).doc.setIn(["kinds", kind, "fields", "number", "pattern"], text);
  };
  const value = (kind: string, name: string, from: string, into: string) => {
    const { doc } = home(kind);
    const path = ["kinds", kind, "values", name];
    const text = String(doc.getIn(path));
    if (!text.includes(from)) throw new Error(`${kind}.${name} no longer says ${from}.`);
    doc.setIn(path, text.replaceAll(from, into));
  };
  /** A deal stage of the company's own beside the starter's: every open stage can go to it and back. */
  const stage = (
    kind: string,
    id: string,
    name: string,
    open: ReadonlySet<string>,
    role: string,
  ) => {
    const { doc } = home(kind);
    const def = (doc.toJS() as Def).kinds![kind]!;
    if (def.stages![id] !== undefined) {
      if (def.stages![id]!.words === name) return;
      doc.setIn(["kinds", kind, "stages", id, "words"], name);
      if (doc.hasIn(["kinds", kind, "moves", `to_${id}`]))
        doc.setIn(["kinds", kind, "moves", `to_${id}`, "words"], `Move to ${name}`);
      return;
    }
    const before = Object.keys(def.stages!).filter((one) => open.has(one));
    doc.setIn(["kinds", kind, "stages", id], doc.createNode({ words: name }, { flow: true }));
    for (const [move, one] of Object.entries(def.moves!))
      if ([one.from].flat().some((from) => open.has(from)))
        doc.addIn(["kinds", kind, "moves", move, "from"], id);
    doc.setIn(
      ["kinds", kind, "moves", `to_${id}`],
      doc.createNode({ words: `Move to ${name}`, from: before, to: id }, { flow: true }),
    );
    if (doc.hasIn(["roles", role, kind, "do"])) doc.addIn(["roles", role, kind, "do"], `to_${id}`);
  };

  const finish = (records: ReadonlyArray<Brought>) => {
    const cells = new Map<string, Record<string, Raw>>();
    for (const [kind, all] of extras) {
      const { doc, def } = home(kind);
      for (const [key, { words: said, given }] of all) {
        const { def: field, read } = fieldFor(said, [...given.values()]);
        const name = nameFrom(key, takenOn(kind));
        takenOn(kind).add(name);
        doc.setIn(["kinds", kind, "fields", name], doc.createNode(field, { flow: true }));
        const to = field.type === "link" && field.to !== "any record" ? field.to : undefined;
        if (to !== undefined && def.kinds?.[to] === undefined && !doc.hasIn(["uses", to]))
          doc.setIn(["uses", to], doc.createNode({}, { flow: true }));
        for (const [screen, blocks] of Object.entries(
          (def.screens ?? {}) as Readonly<Record<string, Screen>>,
        )) {
          if (blocks.of !== kind) continue;
          const block = Object.entries(blocks).find(
            ([, one]) => typeof one === "object" && one !== null && "record" in one,
          )?.[0];
          if (block !== undefined) doc.addIn(["screens", screen, block, "record"], name);
        }
        for (const [id, one] of given) {
          const held = cells.get(id) ?? {};
          cells.set(id, held);
          held[name] = read(one);
        }
      }
    }
    return {
      sources: docs.map(({ source, doc }): Source => ({
        ...source,
        body: doc.toString({ lineWidth: 0 }),
      })),
      records: records.map((rec) => {
        const more = cells.get(rec.id);
        return more === undefined ? rec : { ...rec, cells: { ...rec.cells, ...more } };
      }),
    };
  };
  return {
    kinds: docs.flatMap(({ def }) => Object.keys(def.kinds ?? {})),
    choice,
    extra,
    offers,
    places,
    words,
    pattern,
    value,
    stage,
    finish,
  };
};
export type Fit = ReturnType<typeof openFit>;
