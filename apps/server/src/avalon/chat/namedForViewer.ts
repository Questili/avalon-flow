import {
  AvalonChoiceCardState,
  type AvalonMessage,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidget,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_VISUAL_CARD_TYPE } from "@t3tools/shared/avalonVisual";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { chatPeople } from "../files/chatFiles.ts";
import {
  agentRefs,
  LAPSED_FIELD,
  namesOf,
  namesShut,
  OUTCOME_FIELD,
  plainRefs,
} from "./refNames.ts";

/** What stands where a page was, for someone who can't open something it names. */
const PAGE_SHUT = "This page names something you can't open.";

const decodeChoice = Schema.decodeUnknownOption(AvalonChoiceCardState);
const decodeAttachment = Schema.decodeUnknownOption(Schema.Struct({ attachmentId: Schema.String }));

/**
 * A page an agent drew and the words it closed a card with, as this viewer may read them now. Both
 * were written once, for whoever was in the chat then: a page is shut to someone who can't open all
 * it names, its title with it, and a card's outcome is written again for them. With no settled
 * `turnReaders`, an agent reads as everyone in the chat.
 */
export const namedForViewer = Effect.fn("AvalonNamedForViewer.view")(function* <
  P extends {
    readonly messages: ReadonlyArray<AvalonMessage>;
    readonly widgets: ReadonlyArray<AvalonWidget>;
  },
>(
  orgId: AvalonOrgId,
  viewer:
    | { readonly personId: AvalonPersonId }
    | { readonly turnReaders: ReadonlyArray<AvalonPersonId> | null },
  page: P,
) {
  const chatId = page.messages[0]?.chatId ?? page.widgets[0]?.chatId;
  if (chatId === undefined) return page;
  const sql = yield* SqlClient.SqlClient;
  const drawn = new Map<AvalonWidgetId, string>();
  const drawnBy = (widgetId: AvalonWidgetId, state: unknown) => {
    const found = decodeAttachment(state);
    if (Option.isSome(found)) drawn.set(widgetId, found.value.attachmentId);
  };
  for (const widget of page.widgets)
    if (widget.type === AVALON_VISUAL_CARD_TYPE) drawnBy(widget.widgetId, widget.state);
  const held = new Set(page.widgets.map((widget) => widget.widgetId));
  const missing = page.messages.flatMap(({ widgetId }) =>
    widgetId === null || held.has(widgetId) ? [] : [widgetId],
  );
  if (missing.length > 0)
    for (const row of yield* sql<{ id: AvalonWidgetId; attachmentId: string }>`SELECT
        widget_id AS id, json_extract(state_json, '$.attachmentId') AS "attachmentId"
      FROM avalon_widgets WHERE org_id = ${orgId} AND type = ${AVALON_VISUAL_CARD_TYPE}
        AND widget_id IN ${sql.in(missing)}`)
      drawnBy(row.id, row);
  const pages = [
    ...drawn.values(),
    ...page.messages.flatMap((message) =>
      (message.embeds ?? []).flatMap((embed) =>
        embed._tag === "visual" ? [embed.attachmentId] : [],
      ),
    ),
  ];
  const closed = page.widgets.filter((widget) => {
    const card = widget.type === "choice" ? decodeChoice(widget.state) : Option.none();
    return Option.isSome(card) && card.value.outcome !== undefined;
  });
  const lapsed = page.messages.filter((message) => message.lapsedQuestion !== undefined);
  if (pages.length + closed.length + lapsed.length === 0) return page;

  const asPerson = "personId" in viewer;
  const people = asPerson
    ? [viewer.personId]
    : (viewer.turnReaders ?? (yield* chatPeople(orgId, chatId)));
  const shut = yield* namesShut(orgId, people, pages);
  const said = yield* namesOf(
    orgId,
    [...closed, ...lapsed].map((one) => one.messageId),
  );
  /** Words kept under `field` for this message, as this viewer reads them now. */
  const again = Effect.fnUntraced(function* (messageId: string, field: string, now: string) {
    const kept = said.get(messageId)?.find((one) => one.field === field && one.text === now);
    if (kept === undefined) return now;
    return (yield* (asPerson ? plainRefs : agentRefs)(orgId, people, [kept.key]))[0]!;
  });
  const widgets: Array<AvalonWidget> = [];
  for (const widget of page.widgets) {
    if (shut.has(drawn.get(widget.widgetId) ?? "")) continue;
    const card = closed.includes(widget) ? decodeChoice(widget.state) : Option.none();
    const outcome = Option.isSome(card) ? card.value.outcome : undefined;
    const text =
      outcome === undefined
        ? undefined
        : yield* again(widget.messageId, OUTCOME_FIELD, outcome.text);
    widgets.push(
      text === outcome?.text
        ? widget
        : { ...widget, state: { ...(widget.state as object), outcome: { ...outcome, text } } },
    );
  }
  const messages: Array<AvalonMessage> = [];
  for (const message of page.messages) {
    const { lapsedQuestion, widgetId } = message;
    const next =
      lapsedQuestion === undefined
        ? message
        : {
            ...message,
            lapsedQuestion: {
              ...lapsedQuestion,
              question: yield* again(message.messageId, LAPSED_FIELD, lapsedQuestion.question),
            },
          };
    if (widgetId !== null && shut.has(drawn.get(widgetId) ?? ""))
      messages.push({ ...next, widgetId: null, body: PAGE_SHUT });
    else if (next.embeds?.some((one) => one._tag === "visual" && shut.has(one.attachmentId)))
      messages.push({
        ...next,
        embeds: next.embeds.map((one) =>
          one._tag === "visual" && shut.has(one.attachmentId)
            ? { _tag: "broken" as const, message: PAGE_SHUT }
            : one,
        ),
      });
    else messages.push(next);
  }
  return { ...page, widgets, messages };
});
