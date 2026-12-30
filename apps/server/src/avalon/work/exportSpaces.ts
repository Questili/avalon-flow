import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { decodeStoredFiles, ensureNotesSchema } from "../spaceEngine/notes/store.ts";
import { outlineOf, outlinesFor } from "../spaceEngine/service/compose.ts";
import { rightsOf } from "../spaceEngine/service/rights.ts";
import { cellOf, columnOf, typeIn } from "../spaceEngine/service/shapes.ts";
import { SpaceEngine } from "../spaceEngine/service/SpaceEngine.ts";
import { formatCellForCsv } from "../spaceEngine/transfer/csv.ts";
import { kindCsv, labelOfKind, lookupFor, recordPages } from "../spaceEngine/transfer/exportCsv.ts";
import type { Raw, RawRow } from "../spaceEngine/types.ts";
import { iso } from "./recordRows.ts";

const PAGE = 200;

/** The company's Spaces as this person opens them, read once for one download. */
export const spacesOf = Effect.fn("AvalonExport.spaces")(function* (viewer: PersonIdentity) {
  const asker = yield* (yield* SpaceEngine).asker([viewer], viewer.orgId);
  const company = yield* asker.store.company(asker.org);
  const rights = rightsOf(company.c, asker.who);
  const open = outlinesFor(company).flatMap((space) => {
    const kinds = space.kinds.filter((kind) => rights.opens(kind));
    return kinds.length === 0 ? [] : [{ space, kinds }];
  });
  return { asker, company, open };
});
type Spaces = Effect.Success<ReturnType<typeof spacesOf>>;

/** The ZIP streams one kind at a time. Its columns and rows must use the same live definition. */
const currentKind = Effect.fnUntraced(function* ({ asker, company: start }: Spaces, kind: string) {
  const company = yield* asker.store.company(asker.org);
  const rights = rightsOf(company.c, asker.who);
  if (company.c.kinds[kind]?.space !== start.c.kinds[kind]!.space || !rights.opens(kind))
    return yield* new AvalonChatError({ reason: "not_found", message: "You can't open this." });
  return { company, rights };
});

/** Each list of each Space as a CSV of its own, every record's id first. */
export const recordFiles = (spaces: Spaces, nameOf: (words: string) => string) => {
  const { asker, company, open } = spaces;
  const used = new Set<string>();
  return Stream.fromIterable(
    open.flatMap(({ space, kinds }) =>
      kinds.map((kind) => {
        const path = `Spaces/${nameOf(space.name)}/${nameOf(labelOfKind(company.c, kind))}`;
        // Two Spaces, or two lists in one, may go by the same name.
        const name = used.has(path.toLowerCase()) ? `${path} (${nameOf(kind)})` : path;
        used.add(name.toLowerCase());
        return {
          name: `${name}.csv`,
          data: Stream.fromEffect(currentKind(spaces, kind)).pipe(
            Stream.flatMap(({ company, rights }) => kindCsv(asker, company, rights, kind, true)),
            Stream.map(({ csv }) => `${csv}\r\n`),
          ),
        };
      }),
    ),
  );
};

/** Every Space ever published: how it is set up, who holds which role and what was done to it. */
export const spacesFor = ({ asker, company }: Spaces) =>
  Stream.unwrap(
    Effect.gen(function* () {
      // One nobody has met is left out, as everywhere else. One an owner put away is archived.
      const kept = yield* Effect.filter(yield* asker.store.kept(asker.org), (one) =>
        one.asleep
          ? Effect.map(
              asker.store.notes(asker.org, one.space),
              (notes) =>
                notes.map((one) => one.note).find((note) => note.did === "asleep")?.put === true,
            )
          : Effect.succeed(true),
      );
      const held = yield* asker.store.held(asker.org);
      return Stream.fromIterable(kept).pipe(
        Stream.mapEffect((source) =>
          Effect.gen(function* () {
            const { space, version, body } = source;
            const name = outlineOf([source])[0]!.name;
            const state =
              !source.live || source.asleep
                ? "archived"
                : company.paused.has(space)
                  ? "paused"
                  : "live";
            const roles = held.filter((one) => one.space === space);
            const versions = yield* asker.store.versions(asker.org, space);
            const names = yield* asker.people([
              ...new Set([
                ...roles.flatMap((one) => one.person ?? []),
                ...versions.map((one) => one.by),
              ]),
            ]);
            const row = {
              space,
              name,
              state,
              version,
              roles: roles.map((one) => ({
                person: one.person === null ? "Everyone" : (names.get(one.person) ?? one.person),
                role: one.role,
                since: iso(one.at),
              })),
              versions: versions.map((one) => ({
                version: one.version,
                at: iso(one.at),
                by: names.get(one.by) ?? one.by,
                ...(one.why === null ? {} : { why: one.why }),
                said: one.said,
              })),
              definition: body,
            };
            return {
              row,
              text: [
                `# ${name} (${state}, version ${version})`,
                ...row.roles.map((one) => `${one.person}: ${one.role}`),
                ...row.versions.map((one) =>
                  [`Version ${one.version}, ${one.at}, ${one.by}`, one.why, ...one.said]
                    .filter(Boolean)
                    .join(" · "),
                ),
                "",
                body,
              ].join("\n"),
            };
          }),
        ),
      );
    }),
  );

/** Every change to every record, oldest first on each: who, when and each field before and after. */
export const changesFor = (spaces: Spaces) => {
  const { asker, open } = spaces;
  const said = Effect.fnUntraced(function* (
    { company: { c }, rights }: Effect.Success<ReturnType<typeof currentKind>>,
    row: RawRow,
  ) {
    const changes = (yield* asker.store.history(asker.org, asker.who, row.id)) ?? [];
    const kind = c.kinds[row.kind]!;
    const sides = changes.flatMap(({ was, became }) => [
      { ...row, cells: was },
      { ...row, cells: became },
    ]);
    const lookup = yield* lookupFor(asker, c, sides);
    const names = yield* asker.people([...new Set(changes.map((one) => one.by))]);
    const text = (cells: Readonly<Record<string, Raw>>) =>
      Object.fromEntries(
        Object.entries(cells).map(([name, value]) => {
          const type = typeIn(kind, name);
          // A field the Space has since dropped has no words left to read it by.
          return type === undefined
            ? [name, value]
            : [
                name,
                formatCellForCsv(
                  cellOf(type, value, row.currencies?.[name] ?? row.currency, lookup),
                  columnOf(c, rights, row.kind, name).type,
                ).text,
              ];
        }),
      );
    return changes.map((one) => ({
      row: {
        record: row.id,
        at: iso(one.at),
        by: names.get(one.by) ?? one.by,
        did: one.op,
        was: text(one.was),
        became: text(one.became),
      },
      text: "",
    }));
  });
  const history = (kind: string) =>
    Stream.unwrap(
      Effect.map(currentKind(spaces, kind), (current) =>
        recordPages(asker, current.company, kind).pipe(
          Stream.flatMap((rows) => Stream.fromIterable(rows)),
          Stream.mapEffect((row) => said(current, row)),
          Stream.flatMap((lines) => Stream.fromIterable(lines)),
        ),
      ),
    );
  return Stream.fromIterable(open.flatMap(({ kinds }) => kinds)).pipe(Stream.flatMap(history));
};

/** What people and agents wrote under each record, oldest first, and the files they put there. */
export const notesFor = (
  { asker }: Spaces,
  keep: (record: string, file: { readonly id: string; readonly name: string }) => string,
) =>
  Stream.unwrap(
    Effect.as(
      ensureNotesSchema(),
      Stream.paginate({ record: "", seq: 0 }, (after) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql<{
            record: string;
            seq: number;
            at: number;
            by: string;
            body: string;
            filesJson: string;
          }>`SELECT record_id AS record, seq, created_at AS at, author_id AS by, body,
              files_json AS "filesJson"
            FROM avalon_engine_record_notes
            WHERE org_id = ${asker.org} AND removed_at IS NULL
              AND (record_id, seq) > (${after.record}, ${after.seq})
            ORDER BY record_id, seq LIMIT ${PAGE}`;
          const titles = yield* asker.store.titles(asker.org, asker.who, [
            ...new Set(rows.map((row) => row.record)),
          ]);
          const names = yield* asker.people([...new Set(rows.map((row) => row.by))]);
          const last = rows.at(-1);
          const lines = rows.flatMap((row) => {
            const title = titles.get(row.record);
            if (title === undefined) return [];
            const files = decodeStoredFiles(row.filesJson).map((file) => keep(row.record, file));
            const by = names.get(row.by) ?? row.by;
            return [
              {
                row: {
                  record: row.record,
                  title,
                  at: iso(row.at),
                  by,
                  text: row.body,
                  ...(files.length === 0 ? {} : { files }),
                },
                text: [
                  `# ${title} (${row.record})`,
                  `${iso(row.at)} ${by}`,
                  row.body,
                  ...files,
                ].join("\n"),
              },
            ];
          });
          return [
            lines,
            rows.length < PAGE || last === undefined
              ? Option.none()
              : Option.some({ record: last.record, seq: last.seq }),
          ] as const;
        }),
      ),
    ),
  );
