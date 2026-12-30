import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { kindOfId } from "../engine.ts";
import type { C, CKind } from "../lang.ts";
import type { Cmd, RawRow, SpaceStore, Who } from "../types.ts";
import { listed } from "./words.ts";

const LOOKED = 50;
const NAMED = 5;

const prints = (kind: CKind) =>
  Object.values(kind.fields).filter((field) => field.d.print !== undefined);
const isWords = (value: unknown) =>
  (typeof value === "string" && value !== "") || (Array.isArray(value) && value.length > 0);

/**
 * PDFs the app made of these records, or of records that link to them, before a correction to what
 * they say in words: a made file is never rewritten, so an old phone number stays in it. Read before
 * the save, and only what the asker may open. Undefined when nothing in words is changed or removed.
 */
export const madeBefore = Effect.fn("SpaceMadeBefore.read")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  who: Who,
  c: C,
  commands: ReadonlyArray<Cmd>,
) {
  const kinds = Object.values(c.kinds);
  if (!kinds.some((kind) => prints(kind).length > 0)) return undefined;
  const found = new Map<string, string>();
  let more = false;
  for (const cmd of commands) {
    if (cmd.do === "add" || cmd.id.startsWith("$")) continue;
    const row = yield* store.record(orgId, who, cmd.id);
    if (row === undefined) continue;
    const { fields } = c.kinds[row.kind]!;
    const changes =
      cmd.do === "reverse" ||
      Object.entries(cmd.with ?? {}).some(([name, value]) => {
        const type = fields[name]?.ty.t;
        return (
          (type === "text" || type === "texts") &&
          isWords(row.cells[name]) &&
          JSON.stringify(row.cells[name]) !== JSON.stringify(value)
        );
      });
    if (!changes) continue;
    const keep = (one: RawRow) => {
      for (const field of prints(c.kinds[one.kind]!)) {
        const file = one.cells[field.name];
        if (typeof file === "string") found.set(file, one.id);
      }
    };
    keep(row);
    for (const kind of kinds) {
      if (prints(kind).length === 0) continue;
      for (const { name, ty } of Object.values(kind.fields)) {
        if ((ty.t !== "link" && ty.t !== "links") || ty.to !== kindOfId(cmd.id)) continue;
        const page = yield* store.list(orgId, who, {
          kind: kind.name,
          linked: { field: name, to: cmd.id },
          size: LOOKED,
        });
        page?.rows.forEach(keep);
        more ||= page?.next !== undefined;
      }
    }
  }
  if (found.size === 0) return undefined;
  const files = yield* store.files(orgId, [...found.keys()]);
  const names = [...found].map(([file, id]) => `${files.get(file)?.name ?? "a PDF"} (${id})`);
  const left = names.length - NAMED;
  const said =
    left > 0 || more
      ? `${names.slice(0, NAMED).join(", ")} and ${more ? "more" : `${left} more`}`
      : listed(names);
  return `Made before this, so they may still say what it said then: ${said}. Tell them. Making one again replaces it here; a copy that was sent stays as it is.`;
});
