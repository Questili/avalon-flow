import type { KinOrgId, KinShell as Shell } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { listDef } from "../work/registers.ts";
import { peopleSeeingMoney, seenBy, teamLists, type KinViewer } from "../work/teamView.ts";
import { getForDisplay, listOfSection } from "./KinShell.ts";
import type { ListShown } from "./words.ts";

/**
 * The lists among `ids` each viewer reaches as Lists shows them (`ownerMoney.lists`): live, and for
 * a teammate not sensitive, and either a team list or one with Money on and an entry they see.
 * What every viewer shares is read once, and one statement asks each viewer's entries together.
 */
const listsSeenByEach = Effect.fn("KinShell.listsSeenByEach")(function* (
  orgId: KinOrgId,
  ids: ReadonlyArray<string>,
  viewers: ReadonlyArray<KinViewer>,
) {
  if (ids.length === 0 || viewers.length === 0) return viewers.map(() => new Set<string>());
  const sql = yield* SqlClient.SqlClient;
  const live = yield* sql<{ id: string; sensitive: number }>`SELECT register_id AS id,
      json_type(definition_json, '$.sensitive') = 'true' AS sensitive
    FROM kin_registers WHERE org_id = ${orgId} AND built_in = 0 AND archived_at IS NULL
      AND register_id IN ${sql.in(ids)} ORDER BY register_id`;
  const open = live.filter((row) => row.sensitive !== 1).map((row) => row.id);
  const teammates = viewers.flatMap((viewer) => (viewer._tag === "people" ? [viewer] : []));
  if (open.length === 0 || teammates.length === 0)
    return viewers.map((viewer) =>
      viewer._tag === "ownerLevel" ? new Set(live.map((row) => row.id)) : new Set<string>(),
    );
  const team = yield* teamLists(orgId);
  const rest = open.filter((id) => !team.has(id));
  const seeing =
    rest.length > 0
      ? yield* peopleSeeingMoney(
          orgId,
          teammates.flatMap((viewer) => viewer.people),
        )
      : new Set<string>();
  const money = teammates.filter(
    (viewer) => viewer.people.length > 0 && viewer.people.every((person) => seeing.has(person)),
  );
  // One entry a viewer sees is enough: each list stops at its first, not after reading them all.
  const entries =
    money.length > 0
      ? yield* sql<Record<string, unknown>>`SELECT l.register_id AS id, ${sql.csv(
          money.map(
            (viewer, index) => sql`EXISTS (SELECT 1 FROM kin_records r WHERE r.org_id = l.org_id
              AND r.register_id = l.register_id AND ${seenBy(sql, viewer)}) AS ${sql(`seen${index}`)}`,
          ),
        )}
        FROM kin_registers l
        WHERE l.org_id = ${orgId} AND l.register_id IN ${sql.in(rest)}
        ORDER BY l.register_id`
      : [];
  return viewers.map((viewer) => {
    if (viewer._tag === "ownerLevel") return new Set(live.map((row) => row.id));
    const index = money.indexOf(viewer);
    const seen = new Set(
      index < 0
        ? []
        : entries.flatMap((row) => (row[`seen${index}`] === 1 ? [String(row.id)] : [])),
    );
    return new Set(open.filter((id) => team.has(id) || seen.has(id)));
  });
});

/**
 * The shell as each viewer reads it, in their order: a list section they don't reach, or an
 * archived list's, is left out.
 */
export const shellsFor = Effect.fn("KinShell.shellsFor")(function* (
  orgId: KinOrgId,
  viewers: ReadonlyArray<KinViewer>,
) {
  const shell: Shell = yield* getForDisplay(orgId);
  const ids = shell.sections.flatMap((section) => listOfSection(section.id) ?? []);
  if (ids.length === 0) return viewers.map(() => shell);
  const seen = yield* listsSeenByEach(orgId, ids, viewers).pipe(
    Effect.catch(() =>
      Effect.logWarning("Kin couldn't read who sees the list sections; leaving them out.", {
        orgId,
      }).pipe(Effect.as(viewers.map(() => new Set<string>()))),
    ),
  );
  return seen.map((lists) => ({
    ...shell,
    sections: shell.sections.filter((section) => {
      const list = listOfSection(section.id);
      return list === undefined || lists.has(list);
    }),
  }));
});

/** The shell as this viewer reads it: a list section they don't reach, or an archived list's, is left out. */
export const shellFor = Effect.fn("KinShell.shellFor")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  const [shell] = yield* shellsFor(orgId, [viewer]);
  return shell!;
});

/** The list sections switched on that this viewer reaches, as an agent's prompt names them. */
export const listSectionsShown = Effect.fn("KinShell.listSectionsShown")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  const shell = yield* shellFor(orgId, viewer);
  const ids = shell.sections.flatMap((section) =>
    section.on ? (listOfSection(section.id) ?? []) : [],
  );
  const defs = yield* Effect.forEach(ids, (id) => listDef(orgId, id));
  return defs.flatMap((def): ReadonlyArray<ListShown> => {
    if (def === undefined) return [];
    const other = def.check?.below ?? def.check?.above;
    return [
      {
        id: def.id,
        name: def.name,
        fields: def.fields
          .filter((one) => one.retired !== true)
          .map((one) => ({ key: one.key, type: one.type })),
        states: def.states.map((state) => ({ state, label: def.stateLabels[state] })),
        ...(def.check === undefined || other === undefined
          ? {}
          : {
              check: {
                field: def.check.field,
                side: def.check.below === undefined ? "above" : "below",
                other: String(other),
              },
            }),
        ...(def.remindOn === undefined ? {} : { remindOn: def.remindOn }),
      },
    ];
  });
});
