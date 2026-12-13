import {
  kinSpaceFits,
  kinSpaceIsBuiltin,
  type KinSpaceBlock,
  type KinSpaceBody,
  type KinSpaceField,
  type KinSpaceList,
  type KinSpaceSource,
} from "@t3tools/contracts";
import { projectBlocks } from "./composition.ts";

const fieldMap = (fields: readonly KinSpaceField[]) =>
  new Map(fields.map((field) => [field.name, field]));

function projectDataPart(
  block: Extract<KinSpaceBlock, { source: KinSpaceSource }>,
  fields: ReadonlyMap<string, KinSpaceField> | undefined,
) {
  if (kinSpaceIsBuiltin(block.source.list)) return block;
  if (!fields) return undefined;
  const fits = (name: string | undefined, test: (field: KinSpaceField) => boolean) => {
    if (name === undefined) return true;
    const field = fields.get(name);
    return field !== undefined && test(field);
  };
  const { where, sort } = block.source;
  if (sort && !fields.has(sort.field)) return undefined;
  if (where?.some(({ field, op }) => !fits(field, (f) => kinSpaceFits.op(f, op)))) return undefined;
  if ("groupBy" in block && !fits(block.groupBy, kinSpaceFits.group)) return undefined;
  if (block.type === "list") {
    if (!fits(block.total, kinSpaceFits.sum)) return undefined;
    if (block.layout === "calendar" && !fits(block.dateField, kinSpaceFits.date)) return undefined;
    const columns = block.columns.filter((name) => fields.has(name));
    return columns.length ? { ...block, columns } : undefined;
  }
  if (block.agg.op === "sum" && !fits(block.agg.field, kinSpaceFits.sum)) return undefined;
  if (block.type === "chart" && !fits(block.axis, kinSpaceFits.axis)) return undefined;
  return block;
}

export function visibleRegisterPart(
  block: KinSpaceBlock,
  fields: readonly KinSpaceField[],
): boolean {
  return "source" in block && projectDataPart(block, fieldMap(fields)) !== undefined;
}

// A shared revision may name fields this reader cannot discover, even by key. Prune display
// fields, but never silently change a query or an action by removing one of its inputs.
export function visibleRegisterRecords(
  body: KinSpaceBody,
  lists: readonly { list: KinSpaceList; fields: readonly KinSpaceField[] }[],
): KinSpaceBody {
  const byList = new Map(lists.map(({ list, fields }) => [list, fieldMap(fields)]));
  return projectBlocks(body, (block) => {
    if (block.type === "actions") {
      const items = block.items.filter((item) => {
        if (kinSpaceIsBuiltin(item.list)) return true;
        const fields = byList.get(item.list);
        return (
          fields && [...item.ask, ...Object.keys(item.set ?? {})].every((key) => fields.has(key))
        );
      });
      return items.length ? { ...block, items } : undefined;
    }
    if (block.type === "record") {
      if (kinSpaceIsBuiltin(block.list)) return block;
      const offered = byList.get(block.list);
      if (!offered) return undefined;
      const fields = block.fields.filter((name) => offered.has(name));
      if (!fields.length && offered.has("title")) fields.push("title");
      return fields.length ? { ...block, fields } : undefined;
    }
    return "source" in block ? projectDataPart(block, byList.get(block.source.list)) : block;
  });
}
