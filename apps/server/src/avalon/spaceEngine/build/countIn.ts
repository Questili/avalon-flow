import type { AvalonEnginePublishCard } from "@t3tools/contracts";
import { isMap, parseDocument } from "yaml";

import type { C, CKind, Def } from "../lang.ts";
import type { Company, Source } from "../types.ts";
import type { SpaceDraft } from "./drafts.ts";
import { listed, manyOf } from "./words.ts";

export const COUNT_IN_YES = "Yes, include it";
export const COUNT_IN_NO = "No, keep it separate";

export type CountInChoice = {
  readonly checkId: string;
  readonly host: string;
  readonly hostName: string;
  readonly kinds: ReadonlyArray<string>;
  readonly included?: boolean;
};

export type CountInCandidate = {
  readonly host: string;
  readonly hostName: string;
  readonly fromSpaces: ReadonlyArray<string>;
  readonly kinds: ReadonlyArray<string>;
  /** What an owner calls those kinds. */
  readonly words: string;
};

const traitsOf = (kind: CKind) => {
  const fields = Object.values(kind.fields);
  const values = Object.values(kind.values);
  return {
    money:
      fields.some((field) => field.ty.t === "money") ||
      values.some((value) => value.node.ty.t === "money"),
    date:
      fields.some((field) => field.ty.t === "date") ||
      values.some((value) => value.node.ty.t === "date"),
    waits: kind.waits.length > 0,
  };
};

/**
 * Live composite Spaces whose screens collect kinds of the same shape as the draft's new kinds.
 * Never guesses: each match becomes a question on the publish card so the owner chooses.
 */
export function countInCandidates(input: {
  readonly company: Company;
  readonly draft: SpaceDraft;
  readonly beside: ReadonlyArray<SpaceDraft>;
  readonly c: C;
  readonly defs: ReadonlyMap<string, Def>;
}): ReadonlyArray<CountInCandidate> {
  const { company, draft, beside, c, defs } = input;
  const drafted = new Set([draft.space, ...beside.map((one) => one.space)]);
  const freshKinds = [...drafted].flatMap((space) =>
    Object.keys(defs.get(space)?.kinds ?? {}).filter(
      (kind) => company.c.kinds[kind] === undefined && c.kinds[kind]?.part === undefined,
    ),
  );
  if (freshKinds.length === 0) return [];

  const out: CountInCandidate[] = [];
  for (const source of company.sources) {
    if (drafted.has(source.space) || company.paused.has(source.space)) continue;
    const hostDef = defs.get(source.space);
    if (hostDef === undefined) continue;
    const listedKinds = new Set<string>();
    for (const screen of Object.values(hostDef.screens ?? {})) {
      if (!screen || typeof screen !== "object" || typeof screen.of === "string") continue;
      for (const [key, block] of Object.entries(screen)) {
        if (key === "of" || key === "words" || !block || typeof block !== "object") continue;
        const kind = (block as { list?: unknown }).list;
        if (typeof kind === "string" && c.kinds[kind] && c.kinds[kind]!.space !== source.space)
          listedKinds.add(kind);
      }
    }
    const fromIds = [...new Set([...listedKinds].map((kind) => c.kinds[kind]!.space))];
    if (fromIds.length < 2) continue;

    const held = [...listedKinds].map((kind) => traitsOf(c.kinds[kind]!));
    const need = {
      money: held.every((one) => one.money),
      date: held.every((one) => one.date),
      waits: held.every((one) => one.waits),
    };
    if (!need.money && !need.date && !need.waits) continue;

    const matched = freshKinds.filter((kind) => {
      if (hostDef.uses !== undefined && kind in hostDef.uses) return false;
      const has = traitsOf(c.kinds[kind]!);
      return (!need.money || has.money) && (!need.date || has.date) && (!need.waits || has.waits);
    });
    if (matched.length === 0) continue;

    out.push({
      host: source.space,
      hostName: hostDef.name,
      fromSpaces: fromIds.map((space) => defs.get(space)?.name ?? space),
      kinds: matched,
      words: listed(matched.map((kind) => manyOf(c.def, kind))),
    });
  }
  return out;
}

/** Appends one yes/no card per matching composite Space, keeping part numbers in order. */
export function appendCountInCards(input: {
  readonly cards: ReadonlyArray<AvalonEnginePublishCard>;
  readonly candidates: ReadonlyArray<CountInCandidate>;
  readonly draftId: string;
  readonly draftName: string;
  readonly checkId: string;
}): {
  readonly cards: ReadonlyArray<AvalonEnginePublishCard>;
  readonly countIn: ReadonlyArray<CountInChoice>;
} {
  const { cards, candidates, draftId, draftName, checkId } = input;
  if (candidates.length === 0) return { cards, countIn: [] };
  const total = cards.length + candidates.length;
  const base = cards.map((card, at): AvalonEnginePublishCard => ({
    ...card,
    checkId: `${checkId}:${at + 1}`,
    part: { at: at + 1, of: total },
  }));
  const countIn: CountInChoice[] = [];
  const added = candidates.map((candidate, index): AvalonEnginePublishCard => {
    const at = cards.length + index + 1;
    const id = `${checkId}:${at}`;
    countIn.push({
      checkId: id,
      host: candidate.host,
      hostName: candidate.hostName,
      kinds: candidate.kinds,
    });
    return {
      draftId,
      checkId: id,
      name: draftName,
      lines: [`${candidate.hostName} already shows ${listed(candidate.fromSpaces)} together.`],
      question: {
        ask: `Should ${candidate.hostName} show ${candidate.words} too?`,
        answers: [COUNT_IN_YES, COUNT_IN_NO],
      },
      part: { at, of: total },
    };
  });
  return { cards: [...base, ...added], countIn };
}

const listBlockFor = (kind: CKind) => {
  const fields = Object.values(kind.fields).filter(
    (field) => (field.d as { readonly long?: boolean }).long !== true,
  );
  const first = (type: string) => fields.find((field) => field.ty.t === type)?.name;
  const waitBy = kind.waits[0]?.by;
  const dateField =
    waitBy !== undefined && (kind.fields[waitBy] !== undefined || kind.values[waitBy] !== undefined)
      ? waitBy
      : first("date");
  const moneyField = first("money");
  const show = [
    ...new Set(
      [
        kind.title[0],
        kind.stages.length > 0 ? "stage" : undefined,
        first("person"),
        dateField,
        moneyField,
      ].filter((name): name is string => name !== undefined),
    ),
  ];
  return {
    list: kind.name,
    ...(show.length > 0 ? { show } : {}),
    ...(dateField !== undefined ? { sort: dateField } : {}),
    ...(moneyField !== undefined ? { total: moneyField } : {}),
  };
};

/** Adds chosen kinds to a composite Space's `uses` and home screen without disturbing existing YAML. */
export function includeInComposite(
  host: Source,
  kinds: ReadonlyArray<string>,
  c: C,
): Source | undefined {
  const doc = parseDocument(host.body);
  if (doc.errors.length > 0) return undefined;
  const screens = doc.getIn(["screens"]);
  if (!isMap(screens)) return undefined;
  const homeEntry = screens.items.find((item) => {
    const val = item.value;
    return isMap(val) && !val.has("of");
  });
  if (homeEntry === undefined) return undefined;
  const screenName = String(homeEntry.key);
  const screenMap = homeEntry.value;
  if (!isMap(screenMap)) return undefined;

  if (!doc.hasIn(["uses"])) doc.setIn(["uses"], doc.createNode({}));
  for (const kindName of kinds) {
    const kind = c.kinds[kindName];
    if (kind === undefined) continue;
    if (!doc.hasIn(["uses", kindName]))
      doc.setIn(["uses", kindName], doc.createNode({}, { flow: true }));
    let blockKey = kindName;
    if (screenMap.has(blockKey)) blockKey = `${kindName}_list`;
    if (screenMap.has(blockKey)) continue;
    doc.setIn(
      ["screens", screenName, blockKey],
      doc.createNode(listBlockFor(kind), { flow: true }),
    );
  }
  return {
    space: host.space,
    version: host.version + 1,
    body: doc.toString({ lineWidth: 0 }),
  };
}
