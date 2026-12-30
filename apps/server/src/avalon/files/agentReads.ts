import { AvalonChatError, AvalonFileId } from "@t3tools/contracts/avalonChat";
import { AvalonFilesGetInput, AvalonFilesSearchInput } from "@t3tools/contracts/avalonFiles";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { privateTo } from "../connections/privateTurn.ts";
import { effectiveAudience } from "../lead/Audience.ts";
import {
  fileOutsideStamp,
  fileOutsideStamps,
  markOutside,
  rememberTextLinks,
  renderLabelledForAgent,
} from "../lead/OutsideContent.ts";
import { admitted, leadTool } from "../work/leadWork.ts";
import { filesForTurn } from "./turnFiles.ts";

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
  folderId: Schema.optional(AvalonFileId),
  view: Schema.optional(Schema.Literal("trash")),
  query: Schema.optional(AvalonFilesSearchInput.fields.query),
  offset,
});
export const ListResult = Schema.Struct({
  /** The folder listed, the top of Files included. A search or Trash lists none. */
  folderId: Schema.optional(Schema.String),
  items: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      kind: Schema.Literals(["file", "folder"]),
      path: Schema.Array(Schema.String),
      /** A doc's key, for doc_read. */
      key: Schema.optional(Schema.String),
      sensitive: Schema.optional(Schema.Literal(true)),
      afterReading: Schema.optional(Schema.String),
    }),
  ),
  more: Schema.Boolean,
  nextOffset: offset,
});
export const ReadInput = Schema.Struct({
  id: Schema.optional(AvalonFileId),
  path: Schema.optional(AvalonFilesGetInput.members[1].fields.path),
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
  afterReading: Schema.optional(Schema.String),
});

const LIMIT = 50;
const isChatError = Schema.is(AvalonChatError);

const labelViewer = Effect.fnUntraced(function* (lead: Parameters<typeof effectiveAudience>[0]) {
  const detailed = (yield* effectiveAudience(lead)) === "owner_only";
  const reader = (yield* privateTo(lead).pipe(Effect.orElseSucceed(() => null))) ?? undefined;
  return { detailed, reader };
});

export const list = leadTool(
  "AvalonFiles.agentList",
  Effect.fnUntraced(function* (lead, input: typeof ListInput.Type) {
    yield* admitted(lead, "files_list", input);
    const { files, actor } = yield* filesForTurn(lead);
    const viewer = yield* labelViewer(lead);
    const renderLabels = Effect.fnUntraced(function* (
      items: ReadonlyArray<{ readonly id: string; readonly kind: "file" | "folder" }>,
    ) {
      const stamps = yield* fileOutsideStamps(
        lead.orgId,
        items.filter((item) => item.kind === "file").map((item) => item.id),
      );
      const rendered = new Map<string, string>();
      for (const [id, stamp] of stamps)
        rendered.set(
          id,
          yield* renderLabelledForAgent({
            turn: lead,
            kind: "file",
            id,
            stamp,
            detailed: viewer.detailed,
            reader: viewer.reader,
          }),
        );
      return rendered;
    });
    if (input.view && (input.query !== undefined || input.folderId !== undefined))
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "List Trash without a folder or query.",
      });
    const start = input.offset ?? 0;
    const next = start + LIMIT;
    if (input.query !== undefined) {
      if (input.folderId !== undefined)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "Pass query to search by name, or folderId to list a folder, not both.",
        });
      const { hits } = yield* files.search(lead.orgId, actor, input.query, LIMIT + 1, start);
      const shown = hits.slice(0, LIMIT);
      const labels = yield* renderLabels(shown.map(({ item }) => item));
      return {
        items: shown.map(({ item, path }) => {
          const afterReading = labels.get(item.id);
          return {
            ...shape(item),
            path: path.flatMap(({ name }) => (name === "" ? [] : [name])),
            ...(afterReading === undefined ? {} : { afterReading }),
          };
        }),
        more: hits.length > LIMIT,
        ...(hits.length > LIMIT ? { nextOffset: next } : {}),
      };
    }
    const { folder, path, items } = yield* files.list(lead.orgId, actor, input);
    const names = path.flatMap(({ name }) => (name === "" ? [] : [name]));
    if (folder?.name) names.push(folder.name);
    const shown = items.slice(start, next);
    const labels = yield* renderLabels(shown);
    return {
      ...(folder === undefined ? {} : { folderId: folder.id }),
      items: shown.map((item) => {
        const afterReading = labels.get(item.id);
        return {
          ...shape(item),
          path: names,
          ...(afterReading === undefined ? {} : { afterReading }),
        };
      }),
      more: items.length > next,
      ...(items.length > next ? { nextOffset: next } : {}),
    };
  }),
);

export const read = leadTool(
  "AvalonFiles.agentRead",
  Effect.fnUntraced(function* (lead, input: typeof ReadInput.Type) {
    yield* admitted(lead, "files_read", input);
    const { files, actor, audience } = yield* filesForTurn(lead);
    const { id, path } = input;
    if ((id === undefined) === (path === undefined))
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message:
          id === undefined
            ? "Nothing says which file. Pass id from files_list, or path when you only know its path or name."
            : "Pass id alone and leave path out: id already names one file.",
      });
    const ref = id === undefined ? { path: path! } : { id };
    const chat = path === undefined || path.includes("/") ? undefined : actor.chatId;
    const result = yield* files.readForAgent(lead.orgId, actor, ref, input.offset ?? 0).pipe(
      Effect.catchIf(
        (error) => chat !== undefined && isChatError(error) && error.reason === "not_found",
        () =>
          files.readSent(lead.orgId, chat!, path!, input.offset ?? 0, audience !== "owner_only"),
      ),
    );
    const stamp = yield* fileOutsideStamp(lead.orgId, result.id);
    if (result.untrusted === true) {
      yield* markOutside(lead, "files-read", [{ k: "service", label: "an outside file" }]);
    }
    let afterReading: string | undefined;
    // An outside file is text this turn read, unless an agent wrote it under the stored-words
    // rule's exclusions (this turn, a running one, or one after an outside read) or it still
    // carries that mark; company files are decided by `findStoredWebAddress`.
    if (
      result.untrusted === true &&
      stamp === undefined &&
      !(yield* files.agentWroteOutsideRule(lead.orgId, actor, result.id, result.revision))
    )
      yield* rememberTextLinks(lead, [result.text]);
    if (stamp !== undefined) {
      const viewer = yield* labelViewer(lead);
      afterReading = yield* renderLabelledForAgent({
        turn: lead,
        kind: "file",
        id: result.id,
        stamp,
        detailed: viewer.detailed,
        reader: viewer.reader,
      });
    }
    return { ...result, ...(afterReading === undefined ? {} : { afterReading }) };
  }),
);
