import {
  AVALON_SPACE_BLOCK_TYPES,
  AVALON_SPACE_OP_NAMES,
  AvalonSpaceBody,
  AvalonSpaceList,
  AvalonSpaceOp,
  AvalonSpacePart,
  avalonSpaceComposeHome,
  avalonSpaceFits,
  avalonSpaceMisfits,
  avalonSpacePropsOf,
  avalonSpaceVisibleBlocks,
  type AvalonSpaceBlockType,
  type AvalonSpaceField,
  type AvalonSpaceOpInput,
  type AvalonSpaceProblem,
} from "@t3tools/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

/**
 * Small changes to one person's definition, addressed by id and applied in order, all or none.
 * Every problem in a batch comes back at once, each with where, what would fit and, when only one
 * thing would, a ready op. Pure, so the tool, the screen's RPC and the tests share it.
 */

type Json = Record<string, unknown>;
interface Place {
  readonly id: string;
  readonly page: boolean;
  readonly blocks: Array<Json>;
}

const isOp = Schema.is(AvalonSpaceOp);
const isList = Schema.is(AvalonSpaceList);
const ARCHIVE_SPACE = {
  code: "not_a_space_change",
  message:
    "Keep something visible. To remove a Space, choose Archive space in its menu (for a team Space, ask an owner to open Team layout).",
} as const;
const hasHomeContent = (space: string, body: AvalonSpaceBody) =>
  avalonSpaceComposeHome(space, body).pages.some(
    (page) =>
      !page.param &&
      avalonSpaceVisibleBlocks(page.blocks).some((part) => part.type !== "container"),
  );
const decodeBody = Schema.decodeUnknownExit(AvalonSpaceBody);
const decodePart = Schema.decodeUnknownExit(AvalonSpacePart);
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isType = (value: unknown): value is AvalonSpaceBlockType =>
  typeof value === "string" && (AVALON_SPACE_BLOCK_TYPES as ReadonlyArray<string>).includes(value);

const WHO_SEES = new Set([
  "sensitive",
  "private",
  "visibleTo",
  "visibility",
  "audience",
  "share",
  "shared",
  "people",
  "who",
  "access",
  "roles",
  "teamShared",
]);
const NOT_SHAPE_OPS = new Set(["share", "publish", "grant", "invite", "unshare", "visible"]);
const DATA_OPS = /^(record|deal|deals|client|clients|row)[._]|^(update|edit|create|delete)$/;
const WHO_SEES_WORDS =
  "Who sees what is set in Settings → Team, by a person; a space only arranges what its person can already read.";
const DATA_WORDS =
  "A space changes how records look, not the records: change one with the record tools or on its own page.";

/** Props people reach for by another name, and the one a part takes. */
const ALIASES: Record<string, string> = {
  group: "groupBy",
  groupby: "groupBy",
  show: "columns",
  shows: "columns",
  date: "dateField",
  sum: "total",
  parts: "blocks",
  kind: "type",
  view: "layout",
  filter: "source",
  where: "source",
};

const propNames = (type: AvalonSpaceBlockType) =>
  avalonSpacePropsOf(type).map((name) => name.replace(/\?$/, ""));

/** A JSON copy; unlike `structuredClone` it has no depth a nested space can overflow. */
const copyJson = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

/**
 * Every place parts sit and every part by id, built once from the body; `enter` and `leave` keep
 * it current as ops add and take away parts, so a batch costs its ops, not its ops times its parts.
 */
const indexOf = (body: Json) => {
  const pages = body.pages as Array<Json>;
  const places = new Map<string, Place>();
  const parts = new Map<string, { place: Place; readonly block: Json }>();
  const enter = (place: Place) => {
    places.set(place.id, place);
    const stack = [place];
    while (stack.length > 0) {
      const at = stack.pop()!;
      for (const block of at.blocks) {
        if (!isObject(block) || typeof block.id !== "string") continue;
        parts.set(block.id, { place: at, block });
        if (block.type === "container" && Array.isArray(block.blocks)) {
          const inner = { id: block.id, page: false, blocks: block.blocks as Array<Json> };
          places.set(block.id, inner);
          stack.push(inner);
        }
      }
    }
  };
  const leave = (block: Json) => {
    for (const one of [block, ...inside(block)]) {
      parts.delete(String(one.id));
      places.delete(String(one.id));
    }
  };
  // Last page first, so the first page keeps an id two pages share, as it always has.
  for (const page of pages.toReversed())
    enter({ id: String(page.id), page: true, blocks: page.blocks as Array<Json> });
  return { pages, places, parts, enter, leave };
};

/** The parts inside a container, nested ones too. */
const inside = (block: Json): Array<Json> => {
  if (block.type !== "container" || !Array.isArray(block.blocks)) return [];
  const out: Array<Json> = [];
  const stack: Array<unknown> = [];
  for (let i = block.blocks.length - 1; i >= 0; i -= 1) stack.push(block.blocks[i]);
  while (stack.length > 0) {
    const current = stack.pop();
    if (!isObject(current)) continue;
    out.push(current);
    if (current.type === "container" && Array.isArray(current.blocks)) {
      for (let i = current.blocks.length - 1; i >= 0; i -= 1) stack.push(current.blocks[i]);
    }
  }
  return out;
};
const problemKey = (one: AvalonSpaceProblem) => `${one.part ?? ""}\0${one.code}\0${one.message}`;

// With `count` ids taken, one of the next `count + 1` suffixes is always free.
const freeId = (taken: (id: string) => boolean, id: string, count: number) =>
  Array.from({ length: count + 1 }, (_, n) => `${id}-${n + 2}`).find((free) => !taken(free)) ??
  `${id}-${count + 2}`;

const shortIssue = (cause: unknown) =>
  String(cause)
    .replace(/\s+/g, " ")
    .replace(/^.*?Error:\s*/, "")
    .slice(0, 300);

export type ApplyResult =
  | {
      readonly ok: true;
      readonly body: AvalonSpaceBody;
      readonly kept?: ReadonlyArray<string>;
    }
  | { readonly ok: false; readonly errors: ReadonlyArray<AvalonSpaceProblem> };

/**
 * `ops` applied to `body`, checked against the lists this person may read (`fieldsOf` gives
 * undefined for any other). A part's fit is checked only where an op touched it, so a starter
 * part over a list someone can't read doesn't block their other changes.
 */
export function applyOps(
  body: AvalonSpaceBody,
  ops: ReadonlyArray<AvalonSpaceOpInput>,
  fieldsOf: (list: AvalonSpaceList) => ReadonlyArray<AvalonSpaceField> | undefined,
  agentSpace?: string,
): ApplyResult {
  const next = copyJson(body) as unknown as Json;
  const errors: Array<AvalonSpaceProblem> = [];
  const touched = new Map<string, string>();
  const kept = new Map<string, { where: boolean; sort: boolean }>();
  const before = new Set(avalonSpaceMisfits(body, fieldsOf).map(problemKey));
  const { pages, places, parts, enter, leave } = indexOf(next);

  for (const [index, raw] of ops.entries()) {
    const at = `ops[${index}]`;
    const fail = (problem: Omit<AvalonSpaceProblem, "at">) => errors.push({ at, ...problem });
    const taken = (id: string) => places.has(id) || parts.has(id);
    const name = String(raw.op);
    if (!isOp(raw)) {
      if (name === "archive" || name === "delete" || name === "remove_space") fail(ARCHIVE_SPACE);
      else if (NOT_SHAPE_OPS.has(name))
        fail({ code: "not_a_space_change", message: WHO_SEES_WORDS });
      else if (DATA_OPS.test(name)) fail({ code: "not_a_space_change", message: DATA_WORDS });
      else if (AVALON_SPACE_OP_NAMES.includes(name as (typeof AVALON_SPACE_OP_NAMES)[number]))
        fail({
          code: "bad_value",
          message: `${name} is missing something or has a value it can't take; see space_catalogue for its shape.`,
        });
      else
        fail({
          code: "unknown_op",
          message: `There is no ${name} change.`,
          allowed: [...AVALON_SPACE_OP_NAMES],
        });
      continue;
    }
    const op = raw;
    const findPage = (id: string) => {
      const page = pages.find((one) => one.id === id);
      if (page === undefined)
        fail({
          code: "unknown_part",
          part: id,
          message: `There is no page ${id}.`,
          allowed: pages.map((one) => String(one.id)),
        });
      return page;
    };
    const findPart = (id: string) => {
      const found = parts.get(id);
      if (found === undefined) {
        const ids = [...parts.keys()];
        fail({
          code: "unknown_part",
          part: id,
          message: `There is no part ${id}.`,
          ...(ids.length <= 20 ? { allowed: ids } : {}),
        });
      }
      return found;
    };
    /** Where `after` puts a new item among `siblings`, or null when it names none of them. */
    const spot = (siblings: ReadonlyArray<Json>, after: string | undefined, part?: string) => {
      if (after === undefined) return siblings.length;
      if (after === "start") return 0;
      const found = siblings.findIndex((one) => one.id === after);
      if (found >= 0) return found + 1;
      fail({
        code: "unknown_part",
        ...(part === undefined ? {} : { part }),
        message: `${after} isn't beside it to go after.`,
        allowed: ["start", ...siblings.map((one) => String(one.id))],
      });
      return null;
    };
    /** Props checked by name: who-sees props and unknown ones are refused, with the right name. */
    const propsFit = (type: AvalonSpaceBlockType, props: Json, part: string) => {
      const allowed = propNames(type);
      let fine = true;
      for (const key of Object.keys(props)) {
        if (WHO_SEES.has(key)) {
          fail({ code: "not_a_space_change", part, message: WHO_SEES_WORDS });
          fine = false;
        } else if (!allowed.includes(key)) {
          const meant = ALIASES[key.toLowerCase()];
          fail({
            code: "bad_value",
            part,
            message: `A ${type} doesn't take ${key}${type === "list" && key === "sort" ? "; it goes in source.sort" : ""}.`,
            allowed,
            ...(meant !== undefined && allowed.includes(meant)
              ? { fix: { op: "set", part, props: { [meant]: props[key] } } }
              : {}),
          });
          fine = false;
        }
      }
      return fine;
    };

    switch (op.op) {
      case "name":
        next.name = op.name;
        break;
      case "dock":
        if (op.show) delete next.dock;
        else next.dock = false;
        break;
      case "page.add": {
        if (taken(op.page.id)) {
          const id = freeId(taken, op.page.id, places.size + parts.size);
          fail({
            code: "duplicate_id",
            part: op.page.id,
            message: `${op.page.id} is taken.`,
            allowed: [id],
            fix: { ...op, page: { ...op.page, id } },
          });
          break;
        }
        const where = spot(pages, op.after);
        if (where === null) break;
        const page = { ...op.page, blocks: [] };
        pages.splice(where, 0, page);
        enter({ id: op.page.id, page: true, blocks: page.blocks });
        touched.set(op.page.id, at);
        break;
      }
      case "page.set": {
        const page = findPage(op.page);
        if (page === undefined) break;
        for (const key of ["title", "param"] as const) {
          const value = op[key];
          if (value === null) delete page[key];
          else if (value !== undefined) page[key] = value;
        }
        touched.set(op.page, at);
        break;
      }
      case "page.move": {
        const page = findPage(op.page);
        if (page === undefined) break;
        pages.splice(pages.indexOf(page), 1);
        const where = spot(pages, op.after);
        if (where === null) {
          pages.splice(0, 0, page);
          break;
        }
        pages.splice(where, 0, page);
        break;
      }
      case "page.remove": {
        const page = findPage(op.page);
        if (page === undefined) break;
        if (pages.length === 1) {
          fail({ code: "limit", part: op.page, message: "A space keeps at least one page." });
          break;
        }
        pages.splice(pages.indexOf(page), 1);
        for (const block of page.blocks as Array<Json>)
          if (isObject(block)) {
            leave(block);
            for (const one of [block, ...inside(block)]) kept.delete(String(one.id));
          }
        places.delete(op.page);
        break;
      }
      case "add": {
        const part = op.part;
        const id = typeof part.id === "string" ? part.id : undefined;
        if (id === undefined || !isType(part.type)) {
          fail({
            code: "bad_value",
            ...(id === undefined ? {} : { part: id }),
            message: "A new part needs an id and a type.",
            allowed: [...AVALON_SPACE_BLOCK_TYPES],
          });
          break;
        }
        if (taken(id)) {
          const free = freeId(taken, id, places.size + parts.size);
          fail({
            code: "duplicate_id",
            part: id,
            message: `${id} is taken.`,
            allowed: [free],
            fix: { ...op, part: { ...part, id: free } },
          });
          break;
        }
        const nested = inside(part).map((child) => String(child.id));
        const seen = new Set([id]);
        const clash = nested.find((one) => {
          if (seen.has(one) || taken(one)) return true;
          seen.add(one);
          return false;
        });
        if (clash !== undefined) {
          fail({
            code: "duplicate_id",
            part: clash,
            message: `${clash} is taken; every part in a space has its own id.`,
          });
          break;
        }
        const place = places.get(op.into);
        if (place === undefined) {
          fail({
            code: "unknown_part",
            part: op.into,
            message: `There is no page or container ${op.into} to put it in.`,
            allowed: [...places.keys()],
          });
          break;
        }
        const { id: _id, type, ...props } = part;
        if (!propsFit(part.type, { type, ...props }, id)) break;
        const where = spot(place.blocks, op.after, id);
        if (where === null) break;
        const copy = copyJson(part) as Json;
        place.blocks.splice(where, 0, copy);
        parts.set(id, { place, block: copy });
        if (copy.type === "container" && Array.isArray(copy.blocks))
          enter({ id, page: false, blocks: copy.blocks as Array<Json> });
        touched.set(id, at);
        for (const child of nested) touched.set(child, at);
        break;
      }
      case "set": {
        const found = findPart(op.part);
        if (found === undefined) break;
        if ("id" in op.props) {
          fail({
            code: "bad_value",
            part: op.part,
            message: "A part keeps its id; add a new one and remove this one instead.",
          });
          break;
        }
        if ("blocks" in op.props) {
          fail({
            code: "bad_value",
            part: op.part,
            message: "A container's parts change one at a time, with add, move and remove.",
          });
          break;
        }
        const type = op.props.type ?? found.block.type;
        if (!isType(type)) {
          fail({
            code: "bad_value",
            part: op.part,
            message: `There is no ${String(type)} part.`,
            allowed: [...AVALON_SPACE_BLOCK_TYPES],
          });
          break;
        }
        if (!propsFit(type, op.props, op.part)) break;
        for (const [key, value] of Object.entries(op.props)) {
          if (value === null) {
            delete found.block[key];
            if (key === "source") kept.delete(op.part);
          } else if (key === "source" && agentSpace && isObject(value)) {
            const merged = copyJson(value);
            const prev = isObject(found.block.source) ? found.block.source : undefined;
            if (merged.where === null) delete merged.where;
            if (merged.sort === null) delete merged.sort;
            if (prev !== undefined && typeof prev.list === "string" && merged.list === prev.list) {
              const keptWhere =
                value.where === undefined && Array.isArray(prev.where) && prev.where.length > 0;
              const keptSort = value.sort === undefined && isObject(prev.sort);
              if (keptWhere) merged.where = copyJson(prev.where);
              if (keptSort) merged.sort = copyJson(prev.sort);
              if (keptWhere || keptSort) kept.set(op.part, { where: keptWhere, sort: keptSort });
              else kept.delete(op.part);
            } else {
              kept.delete(op.part);
            }
            found.block.source = merged;
          } else {
            found.block[key] = copyJson(value);
          }
        }
        if (type !== found.block.type) found.block.type = type;
        // A part that changed kind keeps only what its new kind takes; its source stays.
        const keeps = new Set(propNames(type));
        for (const key of Object.keys(found.block)) if (!keeps.has(key)) delete found.block[key];
        if (!("source" in found.block)) kept.delete(op.part);
        const wasPlace = places.get(op.part);
        if (wasPlace !== undefined && wasPlace.blocks !== found.block.blocks) {
          for (const block of wasPlace.blocks) if (isObject(block)) leave(block);
          places.delete(op.part);
        }
        touched.set(op.part, at);
        break;
      }
      case "move": {
        const found = findPart(op.part);
        const place = places.get(op.into);
        if (found === undefined) break;
        const within = new Set(inside(found.block).map((child) => String(child.id)));
        if (place === undefined || op.into === op.part || within.has(op.into)) {
          fail({
            code: "unknown_part",
            part: op.into,
            message: `There is no page or container ${op.into} to move it into.`,
            allowed: [...places.keys()].filter((id) => id !== op.part && !within.has(id)),
          });
          break;
        }
        found.place.blocks.splice(found.place.blocks.indexOf(found.block), 1);
        const where = spot(place.blocks, op.after, op.part);
        if (where === null) {
          found.place.blocks.push(found.block);
          break;
        }
        place.blocks.splice(where, 0, found.block);
        found.place = place;
        break;
      }
      case "remove": {
        const found = findPart(op.part);
        if (found === undefined) break;
        found.place.blocks.splice(found.place.blocks.indexOf(found.block), 1);
        leave(found.block);
        for (const one of [found.block, ...inside(found.block)]) kept.delete(String(one.id));
        touched.delete(op.part);
        break;
      }
      case "record.set": {
        const page = findPage(op.page);
        if (page === undefined) break;
        const record = (page.blocks as Array<Json>).find((block) => block.type === "record");
        if (record === undefined) {
          const withRecord = pages
            .filter((one) => (one.blocks as Array<Json>).some((block) => block.type === "record"))
            .map((one) => String(one.id));
          fail({
            code: "unknown_part",
            part: op.page,
            message: `Page ${op.page} has no record part.`,
            allowed: withRecord,
          });
          break;
        }
        record.fields = [...op.fields];
        touched.set(String(record.id), at);
        break;
      }
    }
  }
  const opErrors = errors.length;
  for (const [id, at] of touched) {
    const found = parts.get(id);
    if (found === undefined) continue;
    const block = found.block.type === "container" ? { ...found.block, blocks: [] } : found.block;
    const decoded = decodePart(block);
    if (Exit.isFailure(decoded)) {
      const type = found.block.type;
      if (type === "list" && isObject(block.source) && isList(block.source.list)) {
        const board = block.layout === "board";
        const key = board ? "groupBy" : "dateField";
        const fields = fieldsOf(block.source.list);
        if ((board || block.layout === "calendar") && block[key] === undefined && fields) {
          const allowed = fields
            .filter(board ? avalonSpaceFits.group : avalonSpaceFits.date)
            .map((field) => field.name);
          const preferred =
            (board ? ["stage", "state"] : ["due", "expected"]).find((name) =>
              allowed.includes(name),
            ) ?? allowed[0];
          const props = {
            layout: block.layout,
            [key]: preferred,
            ...(block.hidden === true ? { hidden: null } : {}),
          };
          errors.push({
            at,
            part: id,
            code: "bad_value",
            message: board
              ? "A board needs groupBy (a choice or person field)."
              : "A calendar needs dateField (a date field).",
            allowed,
            ...(preferred ? { fix: { op: "set", part: id, props } } : {}),
          });
          continue;
        }
      }
      const missing = isType(type)
        ? avalonSpacePropsOf(type).filter(
            (prop) => !prop.endsWith("?") && found.block[prop] === undefined,
          )
        : [];
      errors.push({
        at,
        part: id,
        code: "bad_value",
        message:
          missing.length > 0
            ? `${id} needs ${missing.join(", ")}.`
            : `${id} doesn't fit a ${String(type)}: ${shortIssue(decoded.cause)}`,
        ...(isType(type) ? { allowed: avalonSpacePropsOf(type) } : {}),
      });
    }
  }
  // A part that decodes is checked against the lists even when other ops failed, so one
  // answer names every problem; the whole body is decoded only once each part fits.
  const decoded = decodeBody(next);
  if (Exit.isFailure(decoded) && errors.length === 0)
    return {
      ok: false,
      errors: [
        { code: "bad_value", message: `That doesn't fit a space: ${shortIssue(decoded.cause)}` },
      ],
    };
  if (Exit.isFailure(decoded)) return { ok: false, errors };
  if (agentSpace && !hasHomeContent(agentSpace, decoded.value) && hasHomeContent(agentSpace, body))
    errors.push(ARCHIVE_SPACE);
  // Every problem a change brings is reported, however deep; one already there before it only
  // where the change touched its part, so a starter part over a list someone can't read stays.
  const malformed = new Set(errors.slice(opErrors).map((one) => one.part));
  const misfits = avalonSpaceMisfits(decoded.value, fieldsOf).flatMap((problem) => {
    const at = problem.part === undefined ? undefined : touched.get(problem.part);
    if (problem.part !== undefined && malformed.has(problem.part)) return [];
    if (at === undefined && before.has(problemKey(problem))) return [];
    return [at === undefined ? problem : { ...problem, at }];
  });
  const order = (one: AvalonSpaceProblem) => Number(/\d+/.exec(one.at ?? "")?.[0] ?? -1);
  const all = [...errors, ...misfits].sort((a, b) => order(a) - order(b));
  const keptNotes = [...kept.entries()].map(([part, what]) => {
    const fields = what.where && what.sort ? "filter and sort" : what.where ? "filter" : "sort";
    return `kept ${part} ${fields}`;
  });
  return all.length > 0
    ? { ok: false, errors: all }
    : { ok: true, body: decoded.value, ...(keptNotes.length > 0 ? { kept: keptNotes } : {}) };
}

/** A change in a few words for its receipt, when its maker gave no reason. */
export function describeOps(body: AvalonSpaceBody, ops: ReadonlyArray<AvalonSpaceOpInput>): string {
  const { parts } = indexOf(body as unknown as Json);
  const named = (id: string) => {
    const title = parts.get(id)?.block.title;
    return typeof title === "string" ? title : id;
  };
  const words = ops.map((op) => {
    if (!isOp(op)) return op.op;
    switch (op.op) {
      case "set":
        return op.props.type !== undefined || op.props.layout !== undefined
          ? `${named(op.part)} as ${String(op.props.layout ?? op.props.type)}`
          : `${named(op.part)} changed`;
      case "add":
        return `${String(op.part.title ?? op.part.id)} added`;
      case "remove":
        return `${named(op.part)} removed`;
      case "move":
        return `${named(op.part)} moved`;
      case "name":
        return `named ${op.name}`;
      case "dock":
        return `prospects ${op.show ? "have their own Space" : "show in Clients"}; the bottom bar is unchanged`;
      case "record.set":
        return `${op.page} shows ${op.fields.join(", ")}`;
      default:
        return `page ${op.page === undefined ? "" : typeof op.page === "string" ? op.page : op.page.id} changed`;
    }
  });
  return words.join("; ");
}
