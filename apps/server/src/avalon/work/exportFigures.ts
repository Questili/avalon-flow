import {
  formatAvalonMoney,
  AVALON_STATEMENT_REVIEW_CARD,
  AvalonStatementReviewCard,
  type AvalonChatId,
  type AvalonMessageId,
  type AvalonRecordId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonNumbers } from "../numbers/AvalonNumbers.ts";
import { budgets } from "./ownerMoneyAnswers.ts";
import * as Statements from "./ownerStatements.ts";
import * as Work from "./ownerWork.ts";

const amount = ({ minor, currency }: { minor: number; currency: string }) =>
  formatAvalonMoney(minor, currency);

export const numbersFor = (viewer: PersonIdentity, missing: string[]) => {
  const failed = new Set<string>();
  return Stream.unwrap(
    Effect.gen(function* () {
      const service = yield* AvalonNumbers;
      const { numbers } = yield* service.list(viewer);
      const sql = yield* SqlClient.SqlClient;
      return Stream.fromIterable(numbers).pipe(
        Stream.flatMap((number) => {
          const { key, name, unit, value } = number;
          const current =
            value === null
              ? "No current value"
              : typeof value === "string"
                ? value
                : value.map(amount).join(", ");
          const header = { row: { number }, text: `# ${key}: ${name} · ${current} ${unit ?? ""}` };
          if (failed.has(key)) return Stream.make(header);
          // Bound each values read by the next batch of days, retaining all same-day corrections.
          const history = Stream.paginate("", (after: string) =>
            Effect.gen(function* () {
              const days = yield* sql<{
                day: string;
              }>`SELECT DISTINCT v.as_of AS day FROM avalon_number_values v
          JOIN avalon_records r USING (org_id,record_id) WHERE r.org_id=${viewer.orgId} AND r.key=${key}
          AND r.register_id='goals' AND v.as_of>${after} ORDER BY day LIMIT 100`;
              if (!days.length) return [[], Option.none<string>()] as const;
              const last = days.at(-1)!.day;
              const page = yield* service
                .values(viewer, key, days[0]!.day, last)
                .pipe(Effect.option);
              if (Option.isNone(page)) {
                missing.push(`numbers/${key}  could not finish reading this number’s history`);
                failed.add(key);
                return [[], Option.none<string>()] as const;
              }
              return [
                page.value.values.map((value) => ({
                  row: { number: key, value },
                  text: `${value.asOf}  ${value.value}  ${value.by.name}${value.source ? " · " + value.source : ""}`,
                })),
                days.length === 100 ? Option.some(last) : Option.none(),
              ] as const;
            }),
          );
          return Stream.make(header).pipe(Stream.concat(history));
        }),
      );
    }),
  );
};

export const budgetsFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const view = yield* budgets([viewer], { orgId: viewer.orgId });
      return Stream.fromIterable(view.budgets).pipe(
        Stream.map((item) => ({
          row: { month: view.month, ...item },
          text: `${view.month}  ${[item.category, item.project?.title].filter(Boolean).join(" · ")}: ${amount(item.spent)} spent of ${amount(item.limit)}`,
        })),
      );
    }),
  );

export const linksFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { orgId } = viewer;
      const open = (recordId: AvalonRecordId) =>
        Work.get([viewer], { orgId, recordId }).pipe(
          Effect.catchIf(
            (error) => ["not_found", "not_allowed", "disabled"].includes(error.reason),
            () => Effect.undefined,
          ),
        );
      return Stream.paginate("", (after: string) =>
        Effect.gen(function* () {
          const ids = yield* sql<{
            id: AvalonRecordId;
          }>`SELECT DISTINCT record_id AS id FROM avalon_record_links
      WHERE org_id=${orgId} AND kind='record' AND record_id>${after} ORDER BY id LIMIT 100`;
          return [ids, ids.length === 100 ? Option.some(ids.at(-1)!.id) : Option.none()] as const;
        }),
      ).pipe(
        Stream.mapEffect(({ id }) =>
          Effect.gen(function* () {
            const source = yield* open(id);
            if (!source) return [];
            const rows = [];
            for (const link of source.links) {
              if (link.kind !== "record" || !link.record || link.deleted) continue;
              const target = yield* open(link.record.recordId);
              if (!target) continue;
              rows.push({
                row: {
                  from: source.key,
                  relation: link.relation,
                  to: target.key,
                  createdAt: link.createdAt,
                },
                text: `${source.key} ${source.title} · ${link.relation} → ${target.key} ${target.title}`,
              });
            }
            return rows;
          }),
        ),
        Stream.flatMap((rows) => Stream.fromIterable(rows)),
      );
    }),
  );

const review = Schema.decodeUnknownOption(AvalonStatementReviewCard);
export const statementsFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const chat = yield* AvalonChatService;
      const { orgId } = viewer;
      // Only discover candidate IDs here. History handles membership, join floors and card redaction.
      return Stream.paginate("", (after: string) =>
        Effect.gen(function* () {
          const ids = yield* sql<{
            id: string;
            chatId: AvalonChatId;
            messageId: AvalonMessageId;
            task: number;
          }>`
      SELECT w.widget_id AS id, w.chat_id AS "chatId", w.message_id AS "messageId", c.task_record_id IS NOT NULL AS task
      FROM avalon_widgets w JOIN avalon_chats c USING (org_id,chat_id)
      WHERE w.org_id=${orgId} AND w.type=${AVALON_STATEMENT_REVIEW_CARD} AND c.archived_at IS NULL
      AND w.widget_id>${after} ORDER BY id LIMIT 100`;
          return [ids, ids.length === 100 ? Option.some(ids.at(-1)!.id) : Option.none()] as const;
        }),
      ).pipe(
        Stream.mapEffect(({ id, chatId, messageId, task }) =>
          Effect.gen(function* () {
            const page = yield* chat
              .history(
                viewer,
                { chatId, beforeSeq: Number.MAX_SAFE_INTEGER, limit: 1 },
                [messageId],
                { allowTaskViewer: !!task },
              )
              .pipe(
                Effect.catchIf(
                  (error) => "reason" in error && error.reason === "not_found",
                  () => Effect.undefined,
                ),
              );
            if (!page?.messages.some((m) => m.messageId === messageId && m.status === "posted"))
              return Option.none<AvalonStatementReviewCard>();
            return review(
              page.widgets.find((w) => w.widgetId === id && w.type === AVALON_STATEMENT_REVIEW_CARD)
                ?.state,
            );
          }),
        ),
        Stream.flatMap((card) => Stream.fromIterable(Option.toArray(card))),
        Stream.flatMap((card) => {
          const { statementId, title, status, summary, result, hash } = card;
          const head = {
            row: { statementId, title, status, summary, result },
            text: [`# ${title} (${status})`, ...summary, ...(result ?? [])].join("\n"),
          };
          const lines = Stream.fromIterable(["matched", "choose", "unmatched"] as const).pipe(
            Stream.flatMap((section) =>
              Stream.paginate(0, (offset: number) =>
                Effect.gen(function* () {
                  // Closed or replaced cards may retain a preview without permission to page further.
                  const page =
                    offset === 0
                      ? card
                      : yield* Statements.rows([viewer], {
                          orgId,
                          statementId,
                          hash,
                          section,
                          offset,
                          limit: 100,
                        }).pipe(
                          Effect.catchIf(
                            (error) =>
                              ["conflict", "not_found", "not_allowed"].includes(error.reason),
                            () => Effect.undefined,
                          ),
                        );
                  if (!page) return [[], Option.none<number>()] as const;
                  const entries = page[section];
                  const next = offset + entries.length;
                  return [
                    entries.map(({ row, date, text, amount, direction, recorded }) => ({
                      row: { statementId, section, row, date, text, amount, direction, recorded },
                      text: `${date}  ${direction}  ${amount}  ${text}`,
                    })),
                    entries.length && next < (card.counts?.[section] ?? 0)
                      ? Option.some(next)
                      : Option.none(),
                  ] as const;
                }),
              ),
            ),
          );
          return Stream.make(head).pipe(Stream.concat(lines));
        }),
      );
    }),
  );
