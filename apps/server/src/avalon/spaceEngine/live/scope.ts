import { eachSteps, kindOfId } from "../engine.ts";
import { ANY, type C, type Node } from "../lang.ts";
import { outlinesFor, type SpaceOutline } from "../service/compose.ts";
import { rightsOf } from "../service/rights.ts";
import { allReads, givenBy, grantsOf, standsOnFull, topKind } from "../sight.ts";
import type { Company, Who } from "../types.ts";

type BlockDef = {
  readonly list?: string;
  readonly figures?: ReadonlyArray<string>;
  readonly record?: ReadonlyArray<string>;
};

export interface PageScope {
  /** True when watching only the Spaces list (no Space open): only definitions & roles matter. */
  readonly definitionsOnly: boolean;
  /** Every kind whose record changes can change what this page displays. */
  readonly kinds: ReadonlySet<string>;
  /** Kinds where a formula shown on this page uses `in_full` for this viewer. */
  readonly fullKinds: ReadonlySet<string>;
  /** Kinds whose records are only relevant via `see:`/`follows:`/`part` of an open kind on this page. */
  readonly sightParentKinds: ReadonlyMap<string, ReadonlySet<string>>;
  /** When on a record page, the record's own id and kind, plus child kinds narrowed by link fields. */
  readonly record?: {
    readonly id: string;
    readonly kind: string;
    readonly linkedFields: ReadonlyMap<string, ReadonlyArray<string>>;
    /** Kinds that also matter through a part of theirs that links here: the page names what it is part of. */
    readonly linkedParts: ReadonlyMap<string, ReadonlyArray<string>>;
  };
}

const addFormulaKinds = (c: C, node: Node, kind: string, target: Set<string>) => {
  for (const read of allReads(c, node, kind)) {
    if (read.kind) target.add(read.kind);
  }
};

const addKindDependencies = (
  c: C,
  who: Who,
  kind: string,
  kinds: Set<string>,
  fullKinds: Set<string>,
  sightParents: Map<string, Set<string>>,
  visited: Set<string>,
) => {
  if (visited.has(kind) || !c.kinds[kind]) return;
  visited.add(kind);
  kinds.add(kind);
  const k = c.kinds[kind]!;
  // Link targets: editing a linked record's title updates how the link cell displays.
  for (const field of Object.values(k.fields)) {
    if (field.ty.t === "link" || field.ty.t === "links") {
      if (field.ty.to === ANY) {
        for (const anyKind of Object.keys(c.kinds)) kinds.add(anyKind);
      } else if (c.kinds[field.ty.to]) {
        kinds.add(field.ty.to);
      }
    }
  }
  for (const value of Object.values(k.values)) {
    addFormulaKinds(c, value.node, kind, kinds);
    if (!who.owner && standsOnFull(c, who, value.node, kind)) {
      addFormulaKinds(c, value.node, kind, fullKinds);
    }
  }
  // What can be done to one goes by whatever closes it.
  for (const { rule } of k.closings) addFormulaKinds(c, rule.node, kind, kinds);
  // Visibility dependencies: `follows`, `part`, and `see:` reads.
  const recordSightParent = (parentKind: string) => {
    if (!c.kinds[parentKind]) return;
    kinds.add(parentKind);
    let children = sightParents.get(parentKind);
    if (!children) {
      children = new Set();
      sightParents.set(parentKind, children);
    }
    children.add(kind);
  };
  for (const link of k.follows) {
    const ty = k.fields[link]?.ty;
    if (ty && (ty.t === "link" || ty.t === "links") && ty.to !== ANY) {
      recordSightParent(ty.to);
      addKindDependencies(c, who, ty.to, kinds, fullKinds, sightParents, visited);
    }
  }
  if (k.part) {
    recordSightParent(k.part.to);
    addKindDependencies(c, who, k.part.to, kinds, fullKinds, sightParents, visited);
  }
  if (!who.owner) {
    for (const grant of grantsOf(c, who, topKind(c, kind))) {
      if (!grant.see) continue;
      for (const read of allReads(c, grant.see, topKind(c, kind))) {
        if (read.kind && read.kind !== kind) recordSightParent(read.kind);
      }
    }
  }
};

const pickScreen = (
  outline: SpaceOutline,
  asked: string | undefined,
  aboutKind: string | undefined,
): string | undefined => {
  if (aboutKind !== undefined) {
    const own = Object.entries(outline.screens).find(([, screen]) => screen.of === aboutKind);
    return own?.[0];
  }
  const chosen =
    asked ?? Object.keys(outline.screens).find((name) => outline.screens[name]!.of === undefined);
  return chosen !== undefined && outline.screens[chosen]?.of === undefined ? chosen : undefined;
};

/** Exact set of kinds whose changes can alter what a Space page or record page shows. */
export function pageScopeFor(
  company: Company,
  who: Who,
  target: {
    readonly space?: string | undefined;
    readonly screen?: string | undefined;
    readonly record?: string | undefined;
  },
): PageScope {
  const kinds = new Set<string>();
  const fullKinds = new Set<string>();
  const sightParents = new Map<string, Set<string>>();
  if (target.space === undefined) {
    return { definitionsOnly: true, kinds, fullKinds, sightParentKinds: sightParents };
  }
  const { c } = company;
  const outlines = outlinesFor(company);
  const rights = rightsOf(c, who);
  const askedOutline = outlines.find((one) => one.space === target.space);
  if (askedOutline === undefined) {
    return { definitionsOnly: true, kinds, fullKinds, sightParentKinds: sightParents };
  }
  const visited = new Set<string>();
  if (target.record !== undefined) {
    const aboutKind = kindOfId(target.record);
    if (!c.kinds[aboutKind] || !rights.opens(aboutKind)) {
      return { definitionsOnly: true, kinds, fullKinds, sightParentKinds: sightParents };
    }
    const homeOutline = outlines.find((one) => one.kinds.includes(aboutKind)) ?? askedOutline;
    const outline =
      pickScreen(askedOutline, target.screen, aboutKind) === undefined ? homeOutline : askedOutline;
    const screenName = pickScreen(outline, target.screen, aboutKind);
    addKindDependencies(c, who, aboutKind, kinds, fullKinds, sightParents, visited);
    // How many a step would add to it turns on the records it adds one for.
    for (const { mk } of eachSteps(c.kinds[aboutKind]))
      addKindDependencies(c, who, mk.each!.kind, kinds, fullKinds, sightParents, visited);
    const figureKinds = new Set<string>();
    const aboutUpKinds = new Set<string>();
    for (const field of Object.values(c.kinds[aboutKind]!.fields)) {
      if (field.ty.t === "link" || field.ty.t === "links") {
        if (field.ty.to === ANY) {
          for (const anyKind of Object.keys(c.kinds)) aboutUpKinds.add(anyKind);
        } else {
          aboutUpKinds.add(field.ty.to);
        }
      }
    }
    const candidateLinked = new Map<string, Array<string>>();
    // Reverse-linked kinds shown automatically by `linkedSpecs` on every record page.
    for (const [otherKind, k] of Object.entries(c.kinds)) {
      if (!rights.opens(otherKind)) continue;
      for (const field of Object.values(k.fields)) {
        if (
          (field.ty.t === "link" || field.ty.t === "links") &&
          (field.ty.to === aboutKind || field.ty.to === ANY) &&
          rights.reads(otherKind, field.name)
        ) {
          addKindDependencies(c, who, otherKind, kinds, fullKinds, sightParents, visited);
          const held = candidateLinked.get(otherKind) ?? [];
          held.push(field.name);
          candidateLinked.set(otherKind, held);
        }
      }
    }
    if (screenName !== undefined) {
      collectScreenBlocks(
        c,
        who,
        outline,
        screenName,
        kinds,
        fullKinds,
        sightParents,
        visited,
        figureKinds,
      );
    }
    const linkedFields = new Map<string, ReadonlyArray<string>>();
    const linkedParts = new Map<string, ReadonlyArray<string>>();
    const isLinkingPart = (part: string, of: string) =>
      c.kinds[part]!.part?.to === of && candidateLinked.has(part);
    for (const [otherKind, fields] of candidateLinked) {
      if (
        otherKind !== aboutKind &&
        !aboutUpKinds.has(otherKind) &&
        !figureKinds.has(otherKind) &&
        [...(sightParents.get(otherKind) ?? [])].every((child) => isLinkingPart(child, otherKind))
      ) {
        linkedFields.set(otherKind, fields);
        linkedParts.set(otherKind, [...(sightParents.get(otherKind) ?? [])]);
      }
    }
    return {
      definitionsOnly: false,
      kinds,
      fullKinds,
      sightParentKinds: sightParents,
      record: { id: target.record, kind: aboutKind, linkedFields, linkedParts },
    };
  }
  const screenName = pickScreen(askedOutline, target.screen, undefined);
  if (screenName !== undefined) {
    collectScreenBlocks(c, who, askedOutline, screenName, kinds, fullKinds, sightParents, visited);
  }
  // A Space's own kinds matter when the screen could transition out of `unused`.
  for (const kind of askedOutline.kinds) {
    if (rights.opens(kind)) {
      addKindDependencies(c, who, kind, kinds, fullKinds, sightParents, visited);
    }
  }
  return { definitionsOnly: false, kinds, fullKinds, sightParentKinds: sightParents };
}

function collectScreenBlocks(
  c: C,
  who: Who,
  outline: SpaceOutline,
  screenName: string,
  kinds: Set<string>,
  fullKinds: Set<string>,
  sightParents: Map<string, Set<string>>,
  visited: Set<string>,
  figureKinds?: Set<string>,
) {
  const rights = rightsOf(c, who);
  const screen = outline.screens[screenName] ?? {};
  for (const [name, raw] of Object.entries(screen)) {
    if (typeof raw !== "object" || raw === null) continue;
    const block = raw as BlockDef;
    const listId = `${outline.space}__${screenName}.${name}`;
    if (block.list !== undefined) {
      const list = c.lists.find((one) => one.id === listId);
      if (list && rights.list(list)) {
        addKindDependencies(c, who, list.kind, kinds, fullKinds, sightParents, visited);
        if (list.where) addFormulaKinds(c, list.where, list.kind, kinds);
      }
    }
    if (block.figures !== undefined) {
      for (const written of block.figures) {
        const figName = `${outline.space}__${written.split(" ")[0]}`;
        const fig = c.figures[figName];
        if (!fig || !rights.figure(figName)) continue;
        addFormulaKinds(c, fig.node, "", kinds);
        if (figureKinds) addFormulaKinds(c, fig.node, "", figureKinds);
        if (!who.owner && standsOnFull(c, who, fig.node, "")) {
          addFormulaKinds(c, fig.node, "", fullKinds);
        }
      }
    }
  }
}

/**
 * Fields on `kind` whose modification could change whether ANY non-owner role can see a record of
 * `kind` (directly via `see:`/`follows:`/`part`, or indirectly via a child kind's `see:`).
 */
export function sightAffectingFields(c: C, kind: string): ReadonlySet<string> {
  const fields = new Set<string>();
  const k = c.kinds[kind];
  if (!k) return fields;
  for (const link of k.follows) fields.add(link);
  if (k.part) fields.add(k.part.field);
  for (const role of Object.keys(c.roles)) {
    for (const [grantKind, grant] of givenBy(c, role)) {
      if (!grant.see) continue;
      for (const read of allReads(c, grant.see, grantKind)) {
        if (read.kind === kind && read.name !== "#" && read.name !== "today") {
          fields.add(read.name);
        }
      }
    }
  }
  return fields;
}
