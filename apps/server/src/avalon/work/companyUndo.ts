import {
  AvalonAgentId,
  AvalonChatError,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonCompanyEntry,
  AvalonCompanyHistoryInput,
  AvalonCompanyUndoInput,
} from "@t3tools/contracts/avalonCompanyFile";
import { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonBudget } from "../lead/AvalonBudget.ts";
import { setTeamAgent } from "../lead/AvalonLeadProvision.ts";
import { AvalonMemoryChanges } from "../memory/MemoryChanges.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import * as Handovers from "../people/AvalonHandovers.ts";
import type { AvalonPeople } from "../people/AvalonPeople.ts";
import { holds } from "../people/handoverRows.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import {
  askingOwner,
  type Change,
  changerOf,
  nowIs,
  placeOf,
  saveChanges,
  unavailable,
} from "./companyChange.ts";
import { type ChangedLine, type CompanyFacts, factsOf, PROFILE_KEY } from "./companyFacts.ts";
import { companyReaders, readBy } from "./companyFile.ts";
import { decodeLines, settleHistory } from "./companyHistory.ts";
import { ownerOnly, workFailure } from "./recordRows.ts";
import { viewerOfPeople } from "./teamView.ts";

/** The company's history as one person may read it, and putting an entry back. */

const PAGE = 30;
interface Row {
  readonly number: number;
  readonly at: number;
  readonly kind: AvalonCompanyEntry["kind"];
  readonly by: string | null;
  readonly byName: string | null;
  readonly asked: string | null;
  readonly askedName: string | null;
  readonly undoes: number | null;
  readonly lines: string;
}

/** What this person may read and change, asked once for all the lines. */
const rightsOf = Effect.fn("AvalonCompanyUndo.rights")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const readers = yield* companyReaders(orgId, viewerOfPeople([personId]));
  const isOwner = yield* ownerLevel(orgId, personId);
  const held = new Set<string>();
  for (const thing of ["company", "agents", "connections", "people"] as const)
    if (yield* holds(orgId, personId, thing)) held.add(thing);
  const reads = ({ at, key }: ChangedLine) => {
    const place = placeOf(at);
    const seen = place !== undefined && readBy(place, readers);
    return seen === "self" ? key.startsWith(`people/${personId}/`) : seen;
  };
  const changes = ({ at }: ChangedLine) => isOwner || held.has(changerOf(at) ?? "");
  return { reads, changes: (line: ChangedLine) => reads(line) && changes(line) };
});

// The company always has these, so there is no going back to having none.
const ALWAYS = ["country", "homeCurrency", "financialYearStartMonth", "daysOff", "openHours"];
/** Nobody joined or left by it, it had a value to go back to, and nothing changed it since. */
const stands = (facts: CompanyFacts) => (line: ChangedLine) =>
  line.fixed !== true &&
  (line.from !== undefined || !ALWAYS.includes(line.key.slice(PROFILE_KEY.length))) &&
  nowIs(facts, line.key, line.to);

const signedIn = (people: ReadonlyArray<PersonIdentity>, orgId: AvalonOrgId) => {
  const person = people.find((one) => one.orgId === orgId);
  return person === undefined ? Effect.fail(ownerOnly) : Effect.succeed(person);
};

export const companyHistory = Effect.fn("AvalonCompanyUndo.history")(function* (
  people: ReadonlyArray<PersonIdentity>,
  { orgId, before }: AvalonCompanyHistoryInput,
) {
  const { personId } = yield* signedIn(people, orgId);
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const rights = yield* rightsOf(orgId, personId);
      const isStanding = stands(yield* factsOf(yield* settleHistory(orgId)));
      const name = (id: "by_id" | "asked_id") =>
        sql.literal(`COALESCE(
        (SELECT display_name FROM avalon_people p WHERE p.org_id = f.org_id AND p.person_id = f.${id}),
        (SELECT display_name FROM avalon_agents a WHERE a.org_id = f.org_id AND a.agent_id = f.${id}))`);
      const rows =
        yield* sql<Row>`SELECT number, at, kind, by_id AS by, ${name("by_id")} AS "byName",
          asked_id AS asked, ${name("asked_id")} AS "askedName", undoes, changes_json AS lines
        FROM avalon_company_files f WHERE org_id = ${orgId}
          AND (${before ?? null} IS NULL OR number < ${before ?? null})
        ORDER BY number DESC LIMIT ${PAGE + 1}`;
      const shown = rows.slice(0, PAGE);
      const entries = yield* Effect.forEach(shown, (row) =>
        Effect.gen(function* () {
          const lines = (yield* decodeLines(row.lines)).filter(rights.reads);
          return {
            number: row.number,
            at: DateTime.formatIso(DateTime.makeUnsafe(row.at)),
            kind: row.kind,
            ...(row.byName === null ? {} : { by: row.byName }),
            ...(row.askedName === null ? {} : { asked: row.askedName }),
            ...(row.undoes === null ? {} : { undo: true as const }),
            lines: lines.map(({ at, names, was, now }) => ({
              at,
              names,
              ...(was === undefined ? {} : { was }),
              ...(now === undefined ? {} : { now }),
            })),
            canUndo: lines.some((line) => rights.changes(line) && isStanding(line)),
          } satisfies AvalonCompanyEntry;
        }),
      );
      return {
        entries: entries.filter((one) => one.kind === "first" || one.lines.length > 0),
        ...(rows.length > PAGE ? { before: shown.at(-1)!.number } : {}),
      };
    }),
  );
}, workFailure);

const isThing = Schema.is(AvalonHandoverThing);
/** Saves what only this app's own screens change: levels, hand-overs, Space roles and agents. */
const saveAccess = Effect.fn("AvalonCompanyUndo.saveAccess")(function* (
  session: AuthenticatedSession,
  setAccess: AvalonPeople["Service"]["setAccess"],
  person: PersonIdentity,
  changes: ReadonlyArray<Change>,
) {
  const { orgId, personId: by } = person;
  const parts = changes.map(({ key, to }) => ({ path: key.split("/"), to }));
  // A level first: becoming a member or an owner clears what they held.
  for (const { path, to } of parts)
    if (path[0] === "people" && path[2] === "kind")
      yield* setAccess(session, {
        orgId,
        personId: AvalonPersonId.make(path[1]!),
        access: to === "owner" ? "co_owner" : "member",
      });
  const handovers = yield* Handovers.make;
  for (const { path, to } of parts) {
    const [what, id = "", part, which = ""] = path;
    const thing = part === "mailbox" ? part : which;
    if (what !== "people" || (part !== "holds" && part !== "mailbox") || !isThing(thing)) continue;
    yield* (to === undefined ? handovers.takeBack : handovers.give)(
      { orgId, personId: by, via: "rpc" },
      {
        orgId,
        personId: AvalonPersonId.make(id),
        thing,
        ...(part === "mailbox" ? { scope: which } : {}),
      },
    );
  }
  const store = yield* spaceStore();
  for (const { path, to } of parts) {
    const at = path.indexOf("space");
    if (at < 0 || (path[0] !== "everyone" && path[0] !== "people")) continue;
    const role = path.slice(at + 2).join("/");
    const isSet = yield* store.setRoles(orgId, {
      space: path[at + 1]!,
      person: path[0] === "everyone" ? null : path[1]!,
      roles: (had) =>
        to === undefined ? had.filter((one) => one !== role) : [...new Set([...had, role])],
      by,
      asOwner: true,
    });
    if (!isSet)
      return yield* new AvalonChatError({
        reason: "conflict",
        message: "Who can open that Space changed just now, so nothing was undone. Try again.",
      });
  }
  for (const { path, to } of parts) {
    if (path[0] !== "agents") continue;
    if (path[1] === "team")
      yield* setTeamAgent({
        editor: { _tag: "person", personId: by },
        orgId,
        agentId: typeof to === "string" ? AvalonAgentId.make(to) : null,
      });
    if (path[1] === "memory")
      yield* (yield* AvalonMemoryChanges).setTeamMemory([person], { orgId, on: to === true });
  }
  const limits = new Map(
    parts.flatMap(({ path, to }) =>
      path[1] === "limit" ? [[path[2], typeof to === "number" ? to : null] as const] : [],
    ),
  );
  if (limits.size > 0) {
    const budget = yield* AvalonBudget;
    const now = (yield* budget.view([person], orgId)).limits;
    const limit = (what: string, had: number | null) =>
      limits.has(what) ? limits.get(what)! : had;
    yield* budget.set([person], {
      orgId,
      limits: {
        leadUnits: limit("agents", now.leadUnits),
        workerUnits: limit("tasks", now.workerUnits),
        teammateUnits: limit("teammates", now.teammateUnits ?? null),
      },
    });
  }
});

/**
 * Puts back what an entry changed, each value only while it is still as that entry left it. What
 * someone changed since stays theirs, and nobody who left comes back.
 */
export const undoCompany = Effect.fn("AvalonCompanyUndo.undo")(function* (
  session: AuthenticatedSession,
  setAccess: AvalonPeople["Service"]["setAccess"],
  people: ReadonlyArray<PersonIdentity>,
  { orgId, number }: AvalonCompanyUndoInput,
) {
  const person = yield* signedIn(people, orgId);
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [row] = yield* sql<{ lines: string }>`SELECT changes_json AS lines
        FROM avalon_company_files WHERE org_id = ${orgId} AND number = ${number}`;
      if (row === undefined) return yield* unavailable;
      const rights = yield* rightsOf(orgId, person.personId);
      const lines = (yield* decodeLines(row.lines)).filter(rights.changes);
      const isStanding = stands(yield* factsOf(yield* settleHistory(orgId)));
      const back = lines.filter(isStanding).map(({ key, from }): Change => ({ key, to: from }));
      const left = lines.length - back.length;
      if (back.length === 0) return { undone: 0, left, waiting: 0 };
      const save = (changes: ReadonlyArray<Change>) =>
        Effect.andThen(
          saveAccess(session, setAccess, person, changes),
          saveChanges(orgId, person.personId, changes),
        );
      const { waiting } = yield* askingOwner(
        { orgId, by: person.personId, undoes: number },
        save(back),
        save,
      );
      return { undone: Math.max(0, back.length - waiting), left, waiting };
    }),
  );
}, workFailure);
