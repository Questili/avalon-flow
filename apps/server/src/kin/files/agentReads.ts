import { KinChatError, KinFileId, KinFilesGetInput, KinFilesSearchInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { markOutside, rememberTextLinks } from "../lead/OutsideContent.ts";
import { admitted, leadTool } from "../work/leadWork.ts";
import { filesForTurn } from "./agentActor.ts";

const shape = (item: {
  readonly id: string;
  readonly name: string;
  readonly kind: "file" | "folder";
  readonly audience: "owners" | "team";
  readonly doc?: { readonly key: string } | undefined;
}) => ({
  id: item.id,
  name: item.name,
  kind: item.kind,
  ...(item.doc === undefined ? {} : { key: item.doc.key }),
  ...(item.audience === "owners" ? { sensitive: true as const } : {}),
});

const offset = Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));
export const ListInput = Schema.Struct({
  folderId: Schema.optional(KinFileId),
  query: Schema.optional(KinFilesSearchInput.fields.query),
  offset,
});
export const ListResult = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      kind: Schema.Literals(["file", "folder"]),
      path: Schema.Array(Schema.String),
      /** A doc's key, for doc_read. */
      key: Schema.optional(Schema.String),
      sensitive: Schema.optional(Schema.Literal(true)),
    }),
  ),
  more: Schema.Boolean,
  nextOffset: offset,
});
export const ReadInput = Schema.Struct({
  id: Schema.optional(KinFileId),
  path: Schema.optional(KinFilesGetInput.members[1].fields.path),
  offset,
});
export const ReadResult = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  text: Schema.String,
  revision: Schema.String,
  nextOffset: Schema.optional(Schema.Int),
  sensitive: Schema.optional(Schema.Literal(true)),
  untrusted: Schema.optional(Schema.Literal(true)),
});

const LIMIT = 50;
export const list = leadTool(
  "KinFiles.agentList",
  Effect.fnUntraced(function* (lead, input: typeof ListInput.Type) {
    yield* admitted(lead, "files_list", input);
    const { files, actor } = yield* filesForTurn(lead);
    if (input.query !== undefined) {
      if (input.folderId !== undefined || input.offset !== undefined)
        return yield* new KinChatError({
          reason: "invalid_state",
          message: "Search by name, or list a folder with an optional offset.",
        });
      const { hits } = yield* files.search(lead.orgId, actor, input.query, LIMIT + 1);
      return {
        items: hits.slice(0, LIMIT).map(({ item, path }) => ({
          ...shape(item),
          path: path.flatMap(({ name }) => (name === "" ? [] : [name])),
        })),
        more: hits.length > LIMIT,
      };
    }
    const { folder, path, items } = yield* files.list(lead.orgId, actor, input);
    const names = path.flatMap(({ name }) => (name === "" ? [] : [name]));
    if (folder?.name) names.push(folder.name);
    const start = input.offset ?? 0;
    const next = start + LIMIT;
    return {
      items: items.slice(start, next).map((item) => ({ ...shape(item), path: names })),
      more: items.length > next,
      ...(items.length > next ? { nextOffset: next } : {}),
    };
  }),
);

export const read = leadTool(
  "KinFiles.agentRead",
  Effect.fnUntraced(function* (lead, input: typeof ReadInput.Type) {
    yield* admitted(lead, "files_read", input);
    const { files, actor } = yield* filesForTurn(lead);
    const { id, path } = input;
    if ((id === undefined) === (path === undefined))
      return yield* new KinChatError({
        reason: "invalid_state",
        message: "Choose a file ID or a path.",
      });
    const ref = id === undefined ? { path: path! } : { id };
    const result = yield* files.readForAgent(lead.orgId, actor, ref, input.offset ?? 0);
    if (result.untrusted === true) {
      yield* markOutside(lead, "files-read", [{ k: "service", label: "an outside file" }]);
      yield* rememberTextLinks(lead, [result.text]);
    }
    return result;
  }),
);
