import {
  AvalonChatError,
  AvalonWorkCreateInput,
  AvalonWorkUpdateInput,
  type AvalonOrgId,
  type AvalonSpaceChange,
  type AvalonSpaceField,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type FieldValue } from "../work/lists.ts";
import { principalOfText } from "../work/projectSpine.ts";
import type { ListDef } from "../work/registers.ts";
import type { AvalonViewer } from "../work/teamView.ts";
import { resolveRegisterLinks } from "./customRegisterSource.ts";

export const decodeEntryCreate = Schema.decodeUnknownEffect(
  Schema.Struct({
    ...AvalonWorkCreateInput.fields,
    listCategory: AvalonWorkUpdateInput.fields.listCategory,
    dateAt: AvalonWorkUpdateInput.fields.dateAt,
    dateAllDay: AvalonWorkUpdateInput.fields.dateAllDay,
    amount: AvalonWorkUpdateInput.fields.amount,
  }),
);

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Turn display keys into stored record IDs in the write transaction. Titles are never input. */
export const entryPatch = Effect.fn("AvalonSpaces.entryPatch")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  change: Extract<AvalonSpaceChange, { _tag: "add" | "edit" }>,
  offered: readonly AvalonSpaceField[],
  def: ListDef,
) {
  const { values, files } = change;
  const names = Object.keys(values);
  if (!names.length && !Object.keys(files ?? {}).length)
    return yield* invalid("Nothing to change.");
  const writable = new Set(offered.filter((f) => f.writes).map((f) => f.name));
  const fields: Record<string, FieldValue | null> = {};
  const keys: Record<string, string> = {};
  const linkFields = def.fields.filter((f) => f.type === "link" && writable.has(f.key));
  for (const [name, ids] of Object.entries(files ?? {})) {
    if (
      !writable.has(name) ||
      Object.hasOwn(values, name) ||
      !def.fields.some((f) => f.type === "file" && f.key === name)
    )
      return yield* invalid("Choose a file field on this list.");
    fields[name] = ids;
  }
  const patch: Record<string, unknown> = {};
  for (const name of names) {
    if (!writable.has(name)) return yield* invalid(`${name} isn't a writable field of this list.`);
    const raw = values[name];
    const value = raw === "" ? null : raw;
    if (value === undefined) return yield* invalid("Missing value.");
    const spec = def.fields.find((f) => f.key === name);
    if (spec) {
      if (spec.type === "file") return yield* invalid("Choose attachments by file ID.");
      if (spec.type === "link" && value !== null) {
        const key = typeof value === "object" && "key" in value ? value.key : value;
        if (typeof key !== "string") return yield* invalid("Choose a record key.");
        keys[name] = key;
      } else if (value !== null && typeof value === "object" && "key" in value)
        return yield* invalid("Choose a link field.");
      else fields[name] = typeof value === "number" ? String(value) : value;
      continue;
    }
    switch (name) {
      case "title":
        if (typeof value !== "string" || !value.trim())
          return yield* invalid("An entry needs a title.");
        patch.title = value.trim();
        break;
      case "state":
        if (change._tag === "add" && value !== def.defaultState)
          return yield* invalid("New entries must start with the list's default status.");
        if (change._tag === "edit") patch.state = value;
        break;
      case "owner": {
        const owner = typeof value === "string" ? principalOfText(value) : null;
        if (!owner) return yield* invalid("Choose a person or agent.");
        patch.owner = owner;
        break;
      }
      case "category":
        patch.listCategory = value;
        break;
      case "amount":
        patch.amount = value;
        break;
      case "date":
      case "due":
        if (value !== null || change._tag === "edit") {
          patch[name + "At"] = value;
          patch[name + "AllDay"] = typeof value === "string" && DAY.test(value);
        }
        break;
      default:
        return yield* invalid("That field is read-only.");
    }
  }
  if (Object.keys(keys).length) {
    const links = yield* resolveRegisterLinks(orgId, viewer, linkFields, [keys], true);
    for (const field of linkFields) {
      const key = keys[field.key];
      if (!key) continue;
      const target = links.get(`${field.linkList ?? field.link}:${key}`);
      if (!target) return yield* invalid("Choose a record you can read on the linked list.");
      fields[field.key] = target.id;
    }
  }
  return { ...patch, ...(Object.keys(fields).length ? { fields } : {}) };
});
