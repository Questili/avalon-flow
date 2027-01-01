// oxlint-disable effecttsgo/node-builtin-import -- names what a card gives by its content.
import * as NodeCrypto from "node:crypto";

import type {
  AvalonEngineCheckReport,
  AvalonEnginePublishCard,
} from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { AdjustPlan } from "../adjust/migrate.ts";
import type { GoingBack } from "../types.ts";
import type { DraftReady } from "./newer.ts";

/** The check a draft last had, and exactly what it was a check of. */
export type DraftCheck = {
  readonly checkId: string;
  readonly rev: number;
  /** `Company.definition` underneath when it ran. */
  readonly definition: number;
  /** What it was about (`standsOn`), however far the rest has moved. Absent on older ones. */
  readonly stands?: string;
  readonly engine: string;
  /** The drafts checked with it, as they were: `markOf` each. */
  readonly beside: ReadonlyArray<string>;
  readonly report: AvalonEngineCheckReport;
};

export type GivenRole = {
  readonly role: string;
  /** Null for everyone on the team. */
  readonly person: string | null;
};
/**
 * What a card's tap answers to: a card that gave other people other roles, or that named other
 * words people read on their records, is another card.
 */
export const sealOf = (
  checkId: string,
  gives: ReadonlyArray<GivenRole> = [],
  names: ReadonlyArray<string> = [],
) =>
  gives.length === 0 && names.length === 0
    ? checkId
    : `${checkId}-${NodeCrypto.createHash("sha256")
        .update(JSON.stringify(names.length === 0 ? gives : [gives, names]))
        .digest("hex")
        .slice(0, 16)}`;

/** One working draft for each Space, live or not. */
export type SpaceDraft = {
  readonly orgId: string;
  readonly space: string;
  readonly rev: number;
  readonly body: string;
  readonly by: string;
  /** The agent's turn that saved it; another turn, even for the same person, names the rev it read. */
  readonly turn?: string;
  readonly at: number;
  /** Kinds said to be something else than a similar one there is. The card tells the owner. */
  readonly keepBoth: ReadonlyArray<string>;
  /** It is this earlier version again, word for word. Any edit makes it an ordinary draft. */
  readonly back?: number;
  /** Nobody asked for it: another draft can't be read without it. Any edit makes it someone's own. */
  readonly brought?: true;
  /** Record moves planned by Settings for removed steps or choices. Cleared by any other edit. */
  readonly adjust?: AdjustPlan;
  /**
   * What an owner changed by hand in Settings, one line each, and all that is in it. Any other edit
   * makes it an ordinary draft, whose author has to show with examples what it means.
   */
  readonly typed?: ReadonlyArray<string>;
  /** The ready-made text it goes by, kept while it is changed further. */
  readonly ready?: DraftReady;
  readonly check?: DraftCheck;
  readonly asked?: {
    /** The check and what it gives, as `sealOf` makes them one. */
    readonly checkId: string;
    /** The later check it answers to, when that one led to the very same card. */
    readonly now?: string;
    /** The company changed under it, and it didn't pass again. */
    readonly lost?: true;
    readonly by: string;
    /** The currency its amounts were said in, to say them the same way again. */
    readonly home?: string;
    /** Roles the same tap gives in this Space. */
    readonly gives?: ReadonlyArray<GivenRole>;
    /** The words in use the card says would change, by the ids `wordsInUse` gives them. */
    readonly names?: ReadonlyArray<string>;
    readonly card: AvalonEnginePublishCard;
  };
};

/** Which drafts of a card are earlier versions. */
export const goingBackIn = (one: {
  readonly draft: SpaceDraft;
  readonly beside: ReadonlyArray<SpaceDraft>;
}) =>
  [one.draft, ...one.beside].flatMap(({ space, back }): ReadonlyArray<GoingBack> =>
    back === undefined ? [] : [{ space, version: back }],
  );

/** Whether a card on it waits for an owner's tap, now or once it was checked again. */
export const isAsked = ({ asked }: SpaceDraft) => asked !== undefined && asked.lost === undefined;
/** One save of a draft. Its rev alone won't do: a draft made after one was discarded counts from 1. */
export const markOf = ({ space, rev, at }: SpaceDraft) => `${space}@${rev}@${at}`;
/** What a check that is running is a check of. */
export const checkKeyOf = (stands: string, draft: SpaceDraft, beside: ReadonlyArray<SpaceDraft>) =>
  JSON.stringify([draft.orgId, stands, markOf(draft), ...beside.map(markOf)]);

export interface DraftStore {
  readonly get: (
    orgId: string,
    space: string,
  ) => Effect.Effect<SpaceDraft | undefined, SqlError.SqlError>;
  readonly all: (orgId: string) => Effect.Effect<ReadonlyArray<SpaceDraft>, SqlError.SqlError>;
  /**
   * Saves over the draft exactly as it was read, its check and its card too; false when anyone
   * saved anything in between.
   */
  readonly save: (
    draft: SpaceDraft,
    was: SpaceDraft | undefined,
  ) => Effect.Effect<boolean, SqlError.SqlError>;
  /** Deletes the draft exactly as it was read; false when anyone saved anything in between. */
  readonly drop: (draft: SpaceDraft) => Effect.Effect<boolean, SqlError.SqlError>;
  /** The company of each draft as it is saved or dropped. */
  readonly moved?: Stream.Stream<string>;
  /** The company of each draft whose text is saved, or that is dropped: not its check or its card. */
  readonly saved?: Stream.Stream<string>;
}

const written = (draft: SpaceDraft) => JSON.stringify(draft);

export const memoryDrafts = (): DraftStore => {
  const kept = new Map<string, SpaceDraft>();
  const key = (orgId: string, space: string) => `${orgId}\0${space}`;
  return {
    get: (orgId, space) => Effect.sync(() => kept.get(key(orgId, space))),
    all: (orgId) => Effect.sync(() => [...kept.values()].filter((draft) => draft.orgId === orgId)),
    save: (draft, was) =>
      Effect.sync(() => {
        const at = key(draft.orgId, draft.space);
        const now = kept.get(at);
        if ((now && written(now)) !== (was && written(was))) return false;
        kept.set(at, draft);
        return true;
      }),
    drop: (draft) =>
      Effect.sync(() => {
        const at = key(draft.orgId, draft.space);
        const now = kept.get(at);
        return now !== undefined && written(now) === written(draft) && kept.delete(at);
      }),
  };
};

type DraftRow = { readonly json: string };
const read = (row: DraftRow) => JSON.parse(row.json) as SpaceDraft;

/** Over `avalon_engine_drafts (org_id, space, rev, json, saved_at, PRIMARY KEY (org_id, space))`. */
export const sqlDrafts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const moved = yield* PubSub.unbounded<string>();
  const saved = yield* PubSub.unbounded<string>();
  // One that went live after it was saved, and is no longer what is live, is no draft of anything.
  yield* sql`DELETE FROM avalon_engine_drafts AS d WHERE EXISTS (
      SELECT 1 FROM avalon_engine_versions v WHERE v.org_id = d.org_id AND v.space = d.space
        AND v.at >= d.saved_at AND v.body = json_extract(d.json, '$.body'))
    AND EXISTS (SELECT 1 FROM avalon_engine_spaces s JOIN avalon_engine_versions l
        ON l.org_id = s.org_id AND l.space = s.space AND l.version = s.live
      WHERE s.org_id = d.org_id AND s.space = d.space
        AND l.body <> json_extract(d.json, '$.body'))`;
  return {
    get: (orgId, space) =>
      Effect.map(
        sql<DraftRow>`SELECT json FROM avalon_engine_drafts
          WHERE org_id = ${orgId} AND space = ${space}`,
        ([row]) => (row === undefined ? undefined : read(row)),
      ),
    all: (orgId) =>
      Effect.map(
        sql<DraftRow>`SELECT json FROM avalon_engine_drafts WHERE org_id = ${orgId} ORDER BY space`,
        (rows) => rows.map(read),
      ),
    save: Effect.fn("SpaceDrafts.save")(function* (draft, was) {
      const rows = yield* was === undefined
        ? sql`INSERT INTO avalon_engine_drafts (org_id, space, rev, json, saved_at)
            VALUES (${draft.orgId}, ${draft.space}, ${draft.rev}, ${written(draft)}, ${draft.at})
            ON CONFLICT (org_id, space) DO NOTHING RETURNING rev`
        : sql`UPDATE avalon_engine_drafts
            SET rev = ${draft.rev}, json = ${written(draft)}, saved_at = ${draft.at}
            WHERE org_id = ${draft.orgId} AND space = ${draft.space} AND json = ${written(was)}
            RETURNING rev`;
      if (rows.length === 0) return false;
      yield* sql.afterCommit(Effect.asVoid(PubSub.publish(moved, draft.orgId)));
      if (was?.rev !== draft.rev)
        yield* sql.afterCommit(Effect.asVoid(PubSub.publish(saved, draft.orgId)));
      return true;
    }),
    drop: Effect.fn("SpaceDrafts.drop")(function* (draft) {
      const rows = yield* sql`DELETE FROM avalon_engine_drafts
        WHERE org_id = ${draft.orgId} AND space = ${draft.space} AND json = ${written(draft)}
        RETURNING rev`;
      if (rows.length === 0) return false;
      yield* sql.afterCommit(Effect.asVoid(PubSub.publish(moved, draft.orgId)));
      yield* sql.afterCommit(Effect.asVoid(PubSub.publish(saved, draft.orgId)));
      return true;
    }),
    moved: Stream.fromPubSub(moved),
    saved: Stream.fromPubSub(saved),
  } satisfies DraftStore;
});
