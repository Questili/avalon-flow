import {
  AVALON_DOC_CARD,
  AvalonDocCardState,
  type AvalonMessage,
  type AvalonMessageRef,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { isOrgOwner } from "../lead/orgState.ts";
import { sensitiveNow } from "../work/recordRows.ts";
import { ownMoneyDraft } from "../work/teamView.ts";

/**
 * A doc pointed at or shown in a chat keeps the titles it had then. Whether it is sensitive is
 * read from the doc each time someone other than the owner sees it, so a doc labelled since
 * shows them only this.
 */
export const PRIVATE_DOC = "a private document";

const decodeCard = Schema.decodeUnknownOption(AvalonDocCardState);

/** Which of `keys` are docs of this org that are sensitive now, but a person's own priced draft. */
export const sensitiveDocs = Effect.fn("AvalonPrivateDocs.sensitive")(function* (
  orgId: AvalonOrgId,
  keys: ReadonlyArray<string>,
  personId?: AvalonPersonId,
) {
  if (keys.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string }>`SELECT r.key FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'docs' AND r.key IN ${sql.in([...new Set(keys)])}
      AND ${sensitiveNow(sql)}
      ${personId === undefined ? sql`` : sql`AND NOT ${ownMoneyDraft(sql, personId)}`}
    ORDER BY r.key`;
  return new Set(rows.map((row) => row.key));
});

/** A reference to a now-sensitive doc as others see it: no title, no section. */
const privateRef = (ref: AvalonMessageRef): AvalonMessageRef => ({
  _tag: "doc",
  key: ref.key,
  version: ref.version,
  section: null,
  title: PRIVATE_DOC,
  sectionTitle: null,
});

const cardOf = (widget: AvalonWidget) =>
  widget.type === AVALON_DOC_CARD ? Option.getOrUndefined(decodeCard(widget.state)) : undefined;

/**
 * Messages and cards as `viewer` may see them: the org owner and an agent on an owner-only turn
 * see docs as they are; anyone else, and a shared turn, sees a doc sensitive now as private.
 */
export const docsForViewer = Effect.fn("AvalonPrivateDocs.forViewer")(function* (
  orgId: AvalonOrgId,
  viewer: { readonly personId: AvalonPersonId } | { readonly sharedTurn: boolean },
  page: {
    readonly messages: ReadonlyArray<AvalonMessage>;
    readonly widgets: ReadonlyArray<AvalonWidget>;
  },
) {
  const keys = [
    ...page.messages.flatMap((message) => (message.refs ?? []).map((ref) => ref.key)),
    ...page.widgets.flatMap((widget) => {
      const card = cardOf(widget);
      return card === undefined ? [] : [card.key];
    }),
  ];
  if (keys.length === 0) return page;
  if ("personId" in viewer ? yield* isOrgOwner(orgId, viewer.personId) : !viewer.sharedTurn)
    return page;
  const hidden = yield* sensitiveDocs(
    orgId,
    keys,
    "personId" in viewer ? viewer.personId : undefined,
  );
  if (hidden.size === 0) return page;
  return {
    messages: page.messages.map((message) =>
      message.refs?.some((ref) => hidden.has(ref.key)) === true
        ? {
            ...message,
            refs: message.refs.map((ref) => (hidden.has(ref.key) ? privateRef(ref) : ref)),
          }
        : message,
    ),
    widgets: page.widgets.map((widget) => {
      const card = cardOf(widget);
      if (card === undefined || !hidden.has(card.key)) return widget;
      // A draft's card carries its text: none of it, and no Send to, once it is private.
      const { draft: _draft, ...shown } = card;
      return {
        ...widget,
        state: {
          ...shown,
          title: PRIVATE_DOC,
          change: { ...card.change, summary: "" },
        } satisfies AvalonDocCardState,
      };
    }),
  };
});
