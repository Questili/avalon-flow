// oxlint-disable effecttsgo/node-builtin-import -- Hash the model's texts as Files records them.
import * as NodeCrypto from "node:crypto";

import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { confirm, orgId, owner } from "../files.testkit.ts";
import { actors, fixture, type Fixture } from "./fixture.testkit.ts";
import { diskName, FilesModel, pairedRenames, type Command, type Entry } from "./spec.testkit.ts";

const hash = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
const sorted = <T>(values: Iterable<T>) => [...values].map((value) => JSON.stringify(value)).sort();

type Replay = {
  sample: Fixture;
  ids: Map<string, string>;
  batches: Map<string, string>;
  version: number;
};

const missingId = "F-000000000";
const idOf = (run: Replay, ref: string) => run.ids.get(ref) ?? missingId;

const execute = (
  run: Replay,
  command: Exclude<Command, { op: "overlap" }>,
  oldKind: Entry["kind"] | undefined,
) => {
  const { files, upload, saveDoc } = run.sample;
  const actor = actors[command.actor];
  const id = "id" in command ? idOf(run, command.id) : missingId;
  const parent = "parent" in command ? idOf(run, command.parent) : missingId;
  switch (command.op) {
    case "folder":
      return files.makeFolder(orgId, actor, parent, command.name);
    case "upload":
      return upload(actor, parent, command.name, command.text);
    case "rename":
      return files.rename(orgId, actor, id, command.name);
    case "move":
      return files.move(orgId, actor, [id], parent, "keepNarrow");
    case "copy":
      return files.copy(orgId, actor, [id], parent, "keepNarrow");
    case "replace":
      return saveDoc(command.actor, ++run.version, command.text).pipe(
        Effect.andThen(files.syncDoc(orgId, "brief")),
      );
    case "trash":
      return files.trash(orgId, actor, [id]);
    case "restore":
      return files.restore(orgId, actor, [id]);
    case "audience":
      return confirm((plan) =>
        oldKind === "folder"
          ? files.setAudience(orgId, actor, id, command.label ?? "team", plan)
          : files.label(orgId, actor, id, command.label === "owners" ? "owners" : null, plan),
      );
    case "empty":
      return files
        .list(orgId, actor, { view: "trash" })
        .pipe(
          Effect.flatMap((page) =>
            files.emptyTrash(orgId, actor, command.count, page.trashRevision),
          ),
        );
    case "undo":
      return confirm((plan) =>
        files.undo(orgId, actor, run.batches.get(command.batch) ?? "missing", plan),
      );
  }
};

const overlap = Effect.fn("FilesModel.overlap")(function* (
  run: Replay,
  model: FilesModel,
  command: Extract<Command, { op: "overlap" }>,
) {
  const [first, second] = pairedRenames(command);
  const expected = [model.apply(first), model.apply(second)];
  const rename = ({ actor, id, name }: typeof first | typeof second) =>
    run.sample.files.rename(orgId, actors[actor], idOf(run, id), name).pipe(Effect.result);
  // Both at once: the change lock takes the owner's first, as the model does.
  const ownerChange = yield* rename(first).pipe(Effect.forkChild({ startImmediately: true }));
  const memberChange = yield* rename(second).pipe(Effect.forkChild({ startImmediately: true }));
  const results = [yield* Fiber.join(ownerChange), yield* Fiber.join(memberChange)];
  const actual = [];
  for (const result of results) {
    if (Result.isSuccess(result)) actual.push(result.success._tag);
    else if (result.failure._tag === "AvalonChatError") actual.push(result.failure.reason);
    else return yield* result.failure;
  }
  compare("overlapping renames", expected, actual);
});

const summary = (item: AvalonFileItem | undefined) =>
  item === undefined ? undefined : [item.id, item.name, item.kind, item.audience];

const show = (model: FilesModel, run: Replay, entry: Entry) => [
  idOf(run, entry.id),
  entry.name,
  entry.kind,
  model.ancestry(entry).some((part) => part.label === "owners" || part.avalon === true)
    ? "owners"
    : "team",
];

class Mismatch extends Schema.TaggedError<Mismatch>()("FilesMismatch", {
  area: Schema.String,
  message: Schema.String,
}) {}
const isMismatch = Schema.is(Mismatch);

const compare = (area: string, expected: unknown, actual: unknown) => {
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    throw new Mismatch({
      area,
      message: `${area}\nexpected ${JSON.stringify(expected)}\nactual   ${JSON.stringify(actual)}`,
    });
};

const verify = Effect.fn("FilesModel.verify")(function* (model: FilesModel, run: Replay) {
  const { sql, files, textOf } = run.sample;
  const realId = (ref: string) => idOf(run, ref);
  const entries = [...model.entries.values()];
  const rows = yield* sql`SELECT file_id AS id, parent_id AS parent, name, disk_name AS diskName,
      kind, audience AS label, sha256 AS sha, bytes, doc_version AS version, (trashed_at IS NOT NULL) AS trash
      FROM avalon_files WHERE org_id = ${orgId}`;
  compare(
    "index",
    sorted(
      entries.map((entry) => ({
        id: realId(entry.id),
        parent: entry.parent === null ? null : realId(entry.parent),
        name: entry.name,
        diskName: diskName(entry, realId),
        kind: entry.kind,
        label: entry.label,
        sha: entry.text === null ? null : hash(entry.text),
        bytes: entry.text === null ? null : Buffer.byteLength(entry.text),
        version: entry.id === "brief" ? model.docVersion : null,
        trash: Number(entry.trashGate !== null),
      })),
    ),
    sorted(rows),
  );

  // What a live file serves is its own bytes; Trash serves none.
  const live = entries.filter((entry) => entry.text !== null && !model.inTrash(entry));
  const served = [];
  for (const entry of live) served.push([realId(entry.id), yield* textOf(realId(entry.id))]);
  compare(
    "stored bytes",
    sorted(live.map((entry) => [realId(entry.id), entry.text])),
    sorted(served),
  );

  for (const [who, actor] of Object.entries(actors)) {
    const viewer = who === "owner" ? "owner" : "member";
    const visible = entries.filter((entry) => model.sees(viewer, entry));
    const trashList = yield* files.list(orgId, actor, { view: "trash" });
    compare(
      `${who} Trash list`,
      sorted(
        visible.filter((entry) => entry.trashGate !== null).map((entry) => show(model, run, entry)),
      ),
      sorted(trashList.items.map(summary)),
    );
    const chips = yield* files.chips(
      orgId,
      actor,
      entries.map((entry) => realId(entry.id)),
    );
    compare(
      `${who} visibility`,
      entries.map((entry) => [
        realId(entry.id),
        !model.sees(viewer, entry) ? "locked" : model.inTrash(entry) ? "trashed" : "open",
      ]),
      chips.map((chip) => [chip.id, chip._tag]),
    );
    const folders = visible.filter((entry) => entry.id === "root" || entry.id === "company");
    for (const folder of folders) {
      const children = visible.filter(
        (entry) => entry.parent === folder.id && entry.trashGate === null,
      );
      const list = yield* files.list(orgId, actor, { folderId: realId(folder.id) });
      compare(
        `${who} folder ${folder.id}`,
        sorted(children.map((entry) => show(model, run, entry))),
        sorted(list.items.map(summary)),
      );
    }
  }
});

export type Divergence = { readonly index: number; readonly error: Mismatch };

export const replay = (commands: ReadonlyArray<Command>) =>
  Effect.gen(function* () {
    const sample = yield* fixture;
    const { files, sql } = sample;
    const model = new FilesModel();
    const run: Replay = { sample, ids: new Map(), batches: new Map(), version: 1 };
    yield* sample.addDoc;
    yield* sample.saveDoc("owner", 1, "First draft");
    yield* files.syncDoc(orgId, "brief");
    yield* files.list(orgId, owner, {});
    const loaded = yield* sql<{ id: string; key: string }>`SELECT file_id AS id,
        CASE WHEN parent_id IS NULL THEN 'root' WHEN record_id IS NOT NULL THEN record_id ELSE role END AS key
      FROM avalon_files WHERE org_id = ${orgId}`;
    for (const { key, id } of loaded) run.ids.set(key, id);

    let index = 0;
    return yield* Effect.gen(function* () {
      yield* verify(model, run);
      for (const command of commands) {
        index++;
        if (command.op === "overlap") {
          yield* overlap(run, model, command);
          yield* verify(model, run);
          continue;
        }
        const kind = "id" in command ? model.entries.get(command.id)?.kind : undefined;
        const expected = model.apply(command);
        const effect = execute(run, command, kind);
        const result = yield* Effect.result(
          effect as Effect.Effect<
            Effect.Success<typeof effect>,
            Effect.Error<typeof effect>,
            Effect.Services<typeof effect>
          >,
        );
        if (Result.isFailure(result)) {
          const error = result.failure;
          if (error._tag !== "AvalonChatError") return yield* error;
          compare(`result for ${command.op}`, expected, error.reason);
        } else {
          const value = result.success;
          const actual =
            typeof value === "boolean"
              ? value
                ? "changed"
                : "mirror did not write"
              : "_tag" in value
                ? value._tag
                : "changed";
          compare(`result for ${command.op}`, expected, actual);
          if (typeof value !== "boolean" && "_tag" in value && value._tag === "changed") {
            run.batches.set(command.step, value.batchId);
            if (command.op === "folder" || command.op === "copy") {
              const [item] = value.items;
              compare(`${command.op} returned one new id`, 1, value.items.length);
              run.ids.set(command.step, item!.id);
            }
          }
          if (typeof value !== "boolean" && "removed" in value && command.op === "empty")
            compare("confirmed Trash count", command.count, value.removed);
          if (typeof value !== "boolean" && "id" in value && command.op === "upload")
            run.ids.set(command.step, value.id);
        }
        yield* verify(model, run);
      }
    }).pipe(
      Effect.catchDefect((error) =>
        isMismatch(error)
          ? Effect.succeed({ index, error } satisfies Divergence)
          : Effect.die(error),
      ),
    );
  }).pipe(Effect.scoped);
