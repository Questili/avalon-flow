import {
  KinChatError,
  KinSpaceBody,
  KinSpaceBodyRead,
  type KinOrgId,
  type KinSpaceBlockRead,
  type KinSpaceData,
  type KinSpaceDefinition,
  type KinSpaceId,
  type KinSpaceSetInput,
  type KinSpaceSubscribeInput,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshHub, KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { coalesced, viewHash } from "../hashedLive.ts";
import { sectionOnFor } from "../shell/KinShell.ts";
import { KinRecords } from "../work/KinRecords.ts";
import * as Money from "../work/ownerMoney.ts";
import * as MoneyAnswers from "../work/ownerMoneyAnswers.ts";
import { theOwner } from "../work/ownerWork.ts";
import { KIN_SPACE_PRESETS } from "./presets.ts";

/**
 * Spaces: what a screen shows, stored as data (`kin_definitions`, every version in
 * `kin_definition_versions`), changed by one owner-level command over the revision the writer read,
 * and drawn per viewer from the host's own reads. A definition names reads; it never carries data
 * or authority, so a viewer gets exactly what those reads give them and nothing more.
 */

const KIND = "space";
const BodyJson = Schema.fromJsonString(KinSpaceBody);
const decodeStoredBody = Schema.decodeUnknownEffect(Schema.fromJsonString(KinSpaceBodyRead));
const encodeBody = Schema.encodeEffect(BodyJson);

const conflict = new KinChatError({
  reason: "conflict",
  message: "Someone else changed this space just now, so nothing was saved. Look again and save.",
});
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't read or save this space.",
});

/** The stored definition, or the preset at revision 0 while nobody has changed it. */
export const definition = Effect.fn("KinSpaces.definition")(function* (
  orgId: KinOrgId,
  space: KinSpaceId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ rev: number; bodyJson: string; setAt: number }>`SELECT rev,
      body_json AS "bodyJson", set_at AS "setAt" FROM kin_definitions
    WHERE org_id = ${orgId} AND kind = ${KIND} AND id = ${space}`;
  if (row === undefined)
    return {
      space,
      rev: 0,
      body: KIN_SPACE_PRESETS[space],
      changedAt: null,
    } satisfies KinSpaceDefinition;
  return {
    space,
    rev: row.rev,
    body: yield* decodeStoredBody(row.bodyJson),
    changedAt: DateTime.formatIso(DateTime.makeUnsafe(row.setAt)),
  } satisfies KinSpaceDefinition;
});

/**
 * The one way a space changes: an owner-level person, over the revision they read. The version
 * row and the live row commit together; open screens hear it through the shell topic.
 */
export const set = Effect.fn("KinSpaces.set")(
  function* (people: ReadonlyArray<PersonIdentity>, input: KinSpaceSetInput) {
    const person = yield* theOwner(people, input.orgId);
    const sql = yield* SqlClient.SqlClient;
    const refresh = yield* KinRefreshObserver;
    const bodyJson = yield* encodeBody(input.body);
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [stored] = yield* sql<{ rev: number }>`SELECT rev FROM kin_definitions
          WHERE org_id = ${input.orgId} AND kind = ${KIND} AND id = ${input.space}`;
        if (input.rev !== (stored?.rev ?? 0)) return yield* conflict;
        const rev = input.rev + 1;
        const at = yield* Clock.currentTimeMillis;
        yield* sql`INSERT INTO kin_definition_versions
            (org_id, kind, id, rev, body_json, set_by, set_at, why)
          VALUES (${input.orgId}, ${KIND}, ${input.space}, ${rev}, ${bodyJson},
            ${person.personId}, ${at}, ${input.why ?? null})`;
        yield* sql`INSERT INTO kin_definitions (org_id, kind, id, rev, body_json, set_by, set_at)
          VALUES (${input.orgId}, ${KIND}, ${input.space}, ${rev}, ${bodyJson},
            ${person.personId}, ${at})
          ON CONFLICT (org_id, kind, id) DO UPDATE SET rev = excluded.rev,
            body_json = excluded.body_json, set_by = excluded.set_by, set_at = excluded.set_at`;
        // A space is part of the company's shell: the screens that draw one already hear it.
        yield* refresh.touch(input.orgId, "shell");
        return { rev };
      }),
    );
  },
  Effect.catchTags({
    SqlError: () => Effect.fail(unavailable),
    SchemaError: () =>
      Effect.fail(
        new KinChatError({ reason: "invalid_state", message: "That space isn't valid." }),
      ),
  }),
);

type Read = "summary" | "cash" | "outlook" | "lists";

/** The reads a definition's shown blocks need. Hidden blocks and rows read nothing. */
const readsOf = (blocks: ReadonlyArray<KinSpaceBlockRead>): ReadonlySet<Read> => {
  const reads = new Set<Read>();
  const of = (source: string) => {
    if (source.startsWith("bank.") || source === "partners") reads.add("cash");
    else if (source === "outlook.next30") reads.add("outlook");
    else {
      reads.add("summary");
      reads.add("lists");
    }
  };
  for (const block of blocks) {
    if (block.hidden === true) continue;
    switch (block.type) {
      case "figure":
      case "list":
        if ("of" in block) of(block.of);
        break;
      case "group":
        if ("rows" in block)
          for (const row of block.rows) {
            if (row.hidden === true) continue;
            if (row.type === "figure") of(row.of);
            if (row.type === "needsYou") of("needsYou.money");
          }
        break;
    }
  }
  return reads;
};

/** A read this viewer is refused is left out, as the screen leaves out what that read refuses. */
const unlessRefused = <A, R>(read: Effect.Effect<A, KinChatError, R>) =>
  read.pipe(
    Effect.map((value): A | undefined => value),
    Effect.catchIf(
      (error) => error.reason === "not_allowed" || error.reason === "not_found",
      () => Effect.undefined,
    ),
  );

/** The space and what its blocks read, for this viewer, each read checked as its own RPC is. */
export const view = Effect.fn("KinSpaces.view")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceSubscribeInput,
) {
  const { orgId } = input;
  const found = yield* definition(orgId, input.space).pipe(
    Effect.catchTags({
      SqlError: () => Effect.fail(unavailable),
      SchemaError: () => Effect.fail(unavailable),
    }),
  );
  const reads = readsOf(found.body.blocks);
  const [summary, cash, outlook, lists, invoicesOn] = yield* Effect.all(
    [
      reads.has("summary")
        ? unlessRefused(Money.money(people, { orgId, upcomingRows: false }))
        : Effect.undefined,
      reads.has("cash") ? unlessRefused(MoneyAnswers.cash(people, { orgId })) : Effect.undefined,
      reads.has("outlook")
        ? unlessRefused(MoneyAnswers.outlook(people, { orgId }))
        : Effect.undefined,
      reads.has("lists") ? unlessRefused(Money.lists(people, { orgId })) : Effect.undefined,
      sectionOnFor(orgId, "invoices").pipe(Effect.orElseSucceed(() => true)),
    ],
    { concurrency: "unbounded" },
  );
  const data: KinSpaceData = {
    ...(summary === undefined ? {} : { summary }),
    ...(cash === undefined ? {} : { cash }),
    ...(outlook === undefined ? {} : { outlook }),
    ...(lists === undefined ? {} : { lists }),
    invoicesOn,
  };
  return { definition: found, data } satisfies KinSpaceView;
});

/** What two builds are compared by: without when each read was taken. */
const settledHash = (built: KinSpaceView) =>
  viewHash(
    JSON.stringify(built, (key, value: unknown) =>
      key === "asOf" || key === "expected" ? undefined : value,
    ),
  );

const BATCH_WINDOW = Duration.millis(50);

/**
 * `kin.space.subscribe`: the view at once, then again whenever an entry, a refresh topic or the
 * definition moves and the viewer's view differs from what they hold. Built per viewer each time,
 * so a level taken away takes its figures away with the next build.
 */
export const subscribe = (people: ReadonlyArray<PersonIdentity>, input: KinSpaceSubscribeInput) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const hub = yield* KinRefreshHub;
      let sent: string | null = null;
      const build = Effect.gen(function* () {
        const built = yield* view(people, input);
        const hash = settledHash(built);
        if (hash === sent) return [];
        sent = hash;
        return [built];
      });
      // Work's first tick is where it stands, read after subscribing: the first build misses
      // nothing and answers at once; a change waits a moment for the rest of its burst.
      let started = false;
      const moved = Stream.merge(
        records.changes(input.orgId).pipe(
          Stream.map(() => {
            if (started) return "tick" as const;
            started = true;
            return "start" as const;
          }),
        ),
        hub.changes(input.orgId).pipe(Stream.map(() => "topic" as const)),
      );
      return coalesced(
        moved,
        () => build,
        (asked) => (asked.includes("start") ? undefined : BATCH_WINDOW),
      );
    }),
  );
