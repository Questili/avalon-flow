import type { AvalonOrgId, AvalonShell as Shell } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { listDef } from "../work/registers.ts";
import { peopleSeeingMoney, seenBy, teamLists, type AvalonViewer } from "../work/teamView.ts";
import { getForDisplay, listOfSection } from "./AvalonShell.ts";
import type { ListShown } from "./words.ts";

const PEOPLE_PER_STATEMENT = 16;

/**
 * The lists among `ids` each viewer reaches as Lists shows them (`ownerMoney.lists`): live, and for
 * a teammate not sensitive, and either a team list or one with Money on and an entry they see.
 * What every viewer shares is read once, and a statement asks several viewers' entries together.
 */
const listsSeenByEach = Effect.fn("AvalonShell.listsSeenByEach")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
  viewers: ReadonlyArray<AvalonViewer>,
) {
  if (ids.length === 0 || viewers.length === 0) return viewers.map(() => new Set<string>());
  const sql = yield* SqlClient.SqlClient;
  const live = yield* sql<{ id: string; sensitive: number }>`SELECT register_id AS id,
      json_type(definition_json, '$.sensitive') = 'true' AS sensitive
    FROM avalon_registers WHERE org_id = ${orgId} AND built_in = 0 AND archived_at IS NULL
      AND register_id IN ${sql.in(ids)} ORDER BY register_id`;
  const open = live.filter((row) => row.sensitive !== 1).map((row) => row.id);
  const teammates = viewers.flatMap((viewer) => (viewer._tag === "people" ? [viewer] : []));
  if (open.length === 0 || teammates.length === 0)
    return viewers.map((viewer) =>
      viewer._tag === "ownerLevel" ? new Set(live.map((row) => row.id)) : new Set<string>(),
    );
  // A teammate's reads failing leaves their list sections out; the owner level's never rest on them.
  const reached = yield* Effect.gen(function* () {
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
    // Each person's rule is a long piece of SQL with many bound values, so a statement asks for a
    // few people's worth of viewers and a large chat takes several statements, not one too big to run.
    const batches = money.reduce<{
      readonly all: ReadonlyArray<ReadonlyArray<(typeof money)[number]>>;
      readonly people: number;
    }>(
      ({ all, people }, viewer) => {
        const last = all.at(-1);
        return last === undefined || people + viewer.people.length > PEOPLE_PER_STATEMENT
          ? { all: [...all, [viewer]], people: viewer.people.length }
          : {
              all: [...all.slice(0, -1), [...last, viewer]],
              people: people + viewer.people.length,
            };
      },
      { all: [], people: 0 },
    ).all;
    const seen = new Map<(typeof money)[number], Set<string>>();
    const sees = new Map(money.map((viewer) => [viewer, seenBy(sql, viewer)]));
    for (const batch of batches) {
      // One entry a viewer sees is enough: each list stops at its first, not after reading them all.
      const entries = yield* sql<Record<string, unknown>>`SELECT l.register_id AS id, ${sql.csv(
        batch.map(
          (viewer, index) => sql`EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = l.org_id
            AND r.register_id = l.register_id AND ${sees.get(viewer)!}) AS ${sql(`seen${index}`)}`,
        ),
      )}
        FROM avalon_registers l
        WHERE l.org_id = ${orgId} AND l.register_id IN ${sql.in(rest)}
        ORDER BY l.register_id`;
      batch.forEach((viewer, index) =>
        seen.set(
          viewer,
          new Set(entries.flatMap((row) => (row[`seen${index}`] === 1 ? [String(row.id)] : []))),
        ),
      );
    }
    return (viewer: (typeof teammates)[number]) =>
      new Set(open.filter((id) => team.has(id) || seen.get(viewer)?.has(id) === true));
  }).pipe(
    Effect.catch(() =>
      Effect.logWarning(
        "Avalon couldn't read which list sections teammates see; leaving them out.",
        {
          orgId,
        },
      ).pipe(Effect.as(() => new Set<string>())),
    ),
  );
  return viewers.map((viewer) =>
    viewer._tag === "ownerLevel" ? new Set(live.map((row) => row.id)) : reached(viewer),
  );
});

/**
 * The shell as each viewer reads it, in their order: a list section they don't reach, or an
 * archived list's, is left out.
 */
export const shellsFor = Effect.fn("AvalonShell.shellsFor")(function* (
  orgId: AvalonOrgId,
  viewers: ReadonlyArray<AvalonViewer>,
) {
  const shell: Shell = yield* getForDisplay(orgId);
  const ids = shell.sections.flatMap((section) => listOfSection(section.id) ?? []);
  if (ids.length === 0) return viewers.map(() => shell);
  const seen = yield* listsSeenByEach(orgId, ids, viewers).pipe(
    Effect.catch(() =>
      Effect.logWarning("Avalon couldn't read who sees the list sections; leaving them out.", {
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
export const shellFor = Effect.fn("AvalonShell.shellFor")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
) {
  const [shell] = yield* shellsFor(orgId, [viewer]);
  return shell!;
});

/** The list sections switched on that this viewer reaches, as an agent's prompt names them. */
export const listSectionsShown = Effect.fn("AvalonShell.listSectionsShown")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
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
        team: def.team === true,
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
