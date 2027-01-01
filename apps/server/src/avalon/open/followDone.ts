import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { closeQuestionsAbout } from "../questions/openQuestions.ts";
import { WEEK_MS } from "../durations.ts";
import { recordClosedAt } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";

type Chat = Pick<AvalonChatService["Service"], "closeReplaced" | "dismissArrival" | "mootAsks">;

const title = "Closed";
const text = "Closed: what this was about was finished or taken back.";

/**
 * Closes each open ask and question about a record that was finished or taken back since it was
 * asked. One asked about a record already done stays: only a later move closes it. One dismissed
 * lately takes no Undo from then on. The words never name the record, which the person asked may
 * not see any more.
 */
export const closeAboutDone = Effect.fn("AvalonOpen.closeAboutDone")(function* (
  orgId: AvalonOrgId,
  chat: Chat,
) {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - WEEK_MS;
  const open = yield* sql<{
    name: string;
    askedAt: number;
  }>`SELECT name, MIN(at) AS "askedAt" FROM (
      SELECT j.value AS name, a.asked_at AS at FROM avalon_asks a, json_each(a.about_json) j
      WHERE a.org_id = ${orgId} AND a.ending IS NULL
      UNION ALL SELECT j.value, q.asked_at FROM avalon_questions q,
        json_each('["' || replace(q.about, ' ', '","') || '"]') j
      WHERE q.org_id = ${orgId} AND q.state = 'open' AND q.about <> ''
      UNION ALL SELECT j.value, a.asked_at FROM avalon_asks a
        JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
          AND json_type(w.state_json, '$.dismissed') IS NOT NULL, json_each(a.about_json) j
      WHERE a.org_id = ${orgId} AND a.ending = 'answered' AND a.ended_at > ${since}
      UNION ALL SELECT j.value, q.asked_at FROM avalon_questions q
        JOIN avalon_widgets w ON w.org_id = q.org_id
          AND w.widget_id = COALESCE(q.raise_widget_id, q.widget_id)
          AND json_type(w.state_json, '$.dismissed') IS NOT NULL,
        json_each('["' || replace(q.about, ' ', '","') || '"]') j
      WHERE q.org_id = ${orgId} AND q.state = 'dismissed' AND q.closed_at > ${since}
        AND q.about <> '')
    GROUP BY name ORDER BY name`;
  if (open.length === 0) return;
  const company = yield* (yield* spaceStore()).company(orgId);
  for (const { name, askedAt } of open) {
    const closedAt = yield* recordClosedAt(orgId, name, askedAt, company);
    if (closedAt === undefined) continue;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* chat.mootAsks({
          orgId,
          reason: { kind: "record", key: name, state: "done", text, before: closedAt },
        });
        yield* closeQuestionsAbout(
          {
            orgId,
            key: name,
            cards: [],
            sparing: [],
            text,
            closedAt: yield* Clock.currentTimeMillis,
            title,
            before: closedAt,
          },
          chat,
        );
      }),
    );
  }
});

/** Runs it once now, for what closed while the server was down, then after every Space change. */
export const followDone = Effect.fn("AvalonOpen.followDone")(function* (
  orgId: AvalonOrgId,
  chat: Chat,
) {
  const store = yield* spaceStore();
  const { seq } = yield* store.company(orgId);
  yield* Stream.succeed(undefined).pipe(
    Stream.concat(store.changes(orgId, seq ?? 0)),
    // While one pass runs, any number of changes ask for one more.
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.runForEach(() =>
      closeAboutDone(orgId, chat).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(
            "Avalon could not close cards about finished records",
            Cause.pretty(cause),
          ),
        ),
      ),
    ),
  );
});
