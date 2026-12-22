import {
  KinChatError,
  KinCompanyBank,
  KinCompanyBrand,
  KinCompanyProfileSetInput,
  KinGstin,
  KinPersonId,
  KinChatId,
  KinSacCode,
  KinWakeupId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { KinToolText } from "./leadSchemas.ts";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { takeLogo } from "../gendocs/brand.ts";
import {
  attachReceiptCard,
  cardLines,
  proposeReceipt,
  type ReceiptRequest,
  type Snapshot,
  snapshotOf,
} from "../gendocs/receiptProposals.ts";
import { KinDocRenderer } from "../gendocs/render.ts";
import { turnAsker, turnChat } from "../lead/Audience.ts";
import { fileReadThisTurn, outsideStamp, renderSource } from "../lead/OutsideContent.ts";
import { setUpAsked } from "../shell/setUp.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import {
  agentProfile,
  applyChange,
  attachChangeCard,
  changeLines,
  changesInvoiceFacts,
  proposeChange,
  replaceOlderChanges,
} from "./companyProfile.ts";
import { admitted, type Lead, leadTool, retryKey, sourceOf, writerFor } from "./leadWork.ts";
import { notRegisteredFact } from "./companyProfile.ts";
import { dayIn } from "./money.ts";
import { ownerZone } from "./recordRows.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { ownTypedTurn } from "../lead/awaySet.ts";
import { choiceExpired } from "../widgets/choiceCard.ts";

/** The lead tools for lists and money. Model-facing text lives in `mcp/tools.ts`. */

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

/**
 * A yes/no choice card Kin posts for a lead, so the owner's tap answers exactly the one thing it
 * was made for, bound to it by `bind` in the card's own commit. A retry with the same
 * `clientMessageId` finds the same card. Its detail is shown whole; a long one folds on screen.
 */
/**
 * The owner or co-owner whose own typed words, in their own chat with this agent, are all that woke
 * a turn that read no outside text and came with no file, not even a logo: what they ask of the
 * company's set-up applies with no card. A set-up turn's changes, and a co-owner's first word, are
 * the agent's own suggestions, so they keep their cards.
 */
export const ownerTypedAsk = Effect.fn("KinOwnerCards.ownerTypedAsk")(function* (lead: Lead) {
  if ((yield* outsideStamp(lead)) !== undefined) return undefined;
  if ((yield* fileReadThisTurn(lead)) === "file") return undefined;
  const typed = yield* ownTypedTurn(lead);
  if (typed === null) return undefined;
  const personId = KinPersonId.make(typed.personId);
  if (!(yield* ownerLevel(lead.orgId, personId))) return undefined;
  const setUp = yield* setUpAsked({
    ...typed,
    orgId: lead.orgId,
    agentId: lead.agentId,
    owner: true,
  });
  return setUp ? undefined : personId;
});

export const askOwner = Effect.fn("KinOwnerCards.ask")(function* (
  lead: Lead,
  input: {
    readonly chatId: string;
    readonly clientMessageId: string;
    readonly question: string;
    readonly detail: string;
    readonly yes: string;
    readonly no: string;
    readonly image?: { readonly attachmentId: string; readonly mimeType: string };
  },
  bind: (widgetId: string) => Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>,
) {
  const sql = yield* SqlClient.SqlClient;
  const widget = yield* (yield* KinLevelGate).ask(
    { ...lead, wakeupId: KinWakeupId.make(lead.wakeupId) },
    {
      chatId: KinChatId.make(input.chatId),
      clientMessageId: input.clientMessageId,
      question: input.question,
      detail: input.detail,
      options: [
        { label: input.yes, kind: "yes" },
        { label: input.no, kind: "no" },
      ],
      ...(input.image === undefined ? {} : { image: input.image }),
    },
    (card) => bind(card.widgetId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  return widget.widgetId;
});

/**
 * Money an agent was told of, put to the owner on the receipt card, whose Confirm alone records
 * it (`receiptProposals.ts`). The same ask in the same turn is the same proposal and card.
 */
export const proposeMoney = Effect.fn("KinOwnerCards.proposeMoney")(function* (
  lead: Lead,
  request: ReceiptRequest,
  question: string,
  preparedSnapshot?: Snapshot,
) {
  const chat = yield* turnChat(lead);
  if (chat === undefined)
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "This turn has no chat to ask the owner in.",
    });
  // Every new card names the payer and the invoice as the owner knows them.
  const asked: ReceiptRequest = { ...request, version: 2 };
  const snapshot = preparedSnapshot ?? (yield* snapshotOf(lead.orgId, asked));
  const now = yield* Clock.currentTimeMillis;
  const proposal = yield* proposeReceipt({
    orgId: lead.orgId,
    agentId: lead.agentId,
    wakeupId: lead.wakeupId,
    chatId: chat.chatId,
    request: asked,
    snapshot,
    now,
  });
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    state: string;
    snapshot: string;
    closed: number;
    updatedAt: string | null;
    untilAnswered: number | null;
    detail: string | null;
    noBankEvidence: number | null;
    outsideText: number | null;
  }>`SELECT p.state, p.snapshot_json AS snapshot, w.closed_at IS NOT NULL AS closed,
      w.updated_at AS "updatedAt", json_extract(w.state_json, '$.untilAnswered') AS "untilAnswered",
      json_extract(w.state_json, '$.detail') AS detail,
      json_extract(p.request_json, '$.noBankEvidence') AS "noBankEvidence",
      json_extract(p.request_json, '$.outsideText') AS "outsideText"
    FROM kin_receipt_proposals p
    LEFT JOIN kin_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id
    WHERE p.org_id = ${lead.orgId} AND p.proposal_id = ${proposal}`;
  if (request.received !== undefined && row !== undefined && row.state !== "open")
    return yield* new KinChatError({
      reason: "conflict",
      message:
        "The owner already answered the card for this same payment in this turn, so nothing more was recorded. Don't ask again unless they do.",
    });
  if (request.takeBack !== undefined && row !== undefined && row.state !== "open")
    return yield* new KinChatError({
      reason: "conflict",
      message:
        "The owner already answered the card for taking this payment back in this turn, so nothing more changed. Don't ask again unless they do.",
    });
  if (request.correct !== undefined && row !== undefined && row.state !== "open")
    return yield* new KinChatError({
      reason: "conflict",
      message:
        "The owner already answered this correction card in this turn, so nothing more changed. Don't ask again unless they do.",
    });
  // A card that closed or stopped taking taps is never put to the agent as there to confirm.
  if (
    row?.updatedAt != null &&
    (row.closed === 1 ||
      choiceExpired(
        {
          updatedAt: row.updatedAt,
          state: row.untilAnswered === 1 ? { untilAnswered: true } : {},
        },
        yield* Clock.currentTimeMillis,
      ))
  )
    return yield* new KinChatError({
      reason: "conflict",
      message:
        request.takeBack !== undefined
          ? "The owner's card for taking this payment back closed before they answered it, so nothing changed. Ask them to take it back themselves on the invoice in Money."
          : request.correct !== undefined
            ? "The owner's correction card closed before they answered it, so nothing changed. Ask them to correct it themselves in Money."
            : `The owner's card for this ${request.received === undefined ? "money" : "payment"} closed before they answered it, so nothing was recorded. Ask them to record it themselves in Money.`,
    });
  // Asked again, it is the card already drawn, as it was drawn: its first figures stand. One
  // never shown is drawn only while those first figures are still the records'.
  if (row !== undefined && row.detail === null && row.snapshot !== stableStringify(snapshot))
    return yield* new KinChatError({
      reason: "conflict",
      message:
        "The figures changed while Avalon Flow was asking the owner, so no card was shown and nothing changed. Ask them to do this themselves in Money.",
    });
  const noBankEvidence = row?.noBankEvidence === 1;
  const outsideText = row?.outsideText === 1;
  const { noBankEvidence: _computedEvidence, outsideText: _computedOutside, ...firstAsk } = asked;
  const shown =
    row?.detail == null
      ? cardLines(
          snapshot,
          {
            ...firstAsk,
            ...(noBankEvidence ? { noBankEvidence: true } : {}),
            ...(outsideText ? { outsideText: true } : {}),
          },
          firstAsk.correct === undefined
            ? ""
            : dayIn(now, yield* ownerZone(lead.orgId)).slice(0, 7),
        )
      : row.detail.split("\n");
  const card = yield* askOwner(
    lead,
    {
      chatId: chat.chatId,
      clientMessageId: `kin-receipt:${proposal}`,
      question,
      detail: shown.join("\n"),
      yes: "Confirm",
      no: "Cancel",
    },
    (widgetId) => attachReceiptCard({ orgId: lead.orgId, proposalId: proposal, widgetId }),
  ).pipe(
    Effect.catchTags({
      KinChatError: (error) =>
        Effect.logWarning("Kin couldn't show a receipt card", { reason: error.reason }).pipe(
          Effect.as(undefined),
        ),
    }),
  );
  return { proposal, shown, card, noBankEvidence };
});

const ProfileText = Schema.NullOr(KinToolText(500));
export const ProfileInput = Schema.Struct({
  sourceEventId: Schema.optional(TrimmedNonEmptyString),
  rates: Schema.optional(Schema.Boolean),
  set: Schema.optional(
    Schema.Struct({
      legalName: Schema.optional(ProfileText),
      tradeName: Schema.optional(ProfileText),
      address: Schema.optional(ProfileText),
      gstin: Schema.optional(Schema.NullOr(KinGstin)),
      pan: Schema.optional(
        Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Z]{5}\d{4}[A-Z]$/))),
      ),
      placeOfSupply: Schema.optional(ProfileText),
      sac: Schema.optional(Schema.NullOr(KinSacCode)),
      lutNumber: KinCompanyProfileSetInput.fields.lutNumber,
      lutDate: KinCompanyProfileSetInput.fields.lutDate,
      bank: Schema.optional(
        Schema.Struct({
          accountName: Schema.optional(KinCompanyBank.fields.accountName),
          accountNumber: Schema.optional(KinCompanyBank.fields.accountNumber),
          ifsc: Schema.optional(KinCompanyBank.fields.ifsc),
          bankName: Schema.optional(KinCompanyBank.fields.bankName),
          branch: Schema.optional(KinCompanyBank.fields.branch),
          upi: Schema.optional(KinCompanyBank.fields.upi),
        }),
      ),
      logo: Schema.optional(Schema.NullOr(KinToolText(128))),
      brand: Schema.optional(
        Schema.Struct({
          primaryColor: Schema.optional(KinCompanyBrand.fields.primaryColor),
          secondaryColor: Schema.optional(KinCompanyBrand.fields.secondaryColor),
          font: Schema.optional(KinCompanyBrand.fields.font),
          footer: Schema.optional(KinCompanyBrand.fields.footer),
        }),
      ),
    }),
  ),
});
export const ProfileResult = Schema.Struct({
  profile: Schema.Record(Schema.String, Schema.Unknown),
  rev: Schema.Number,
  /** What a set asked for, waiting on the owner's Confirm on the card Kin showed them. */
  proposed: Schema.optional(Schema.Array(Schema.String)),
  /** What a set changed at once, old beside new: the owner level typed the ask themselves. */
  changed: Schema.optional(Schema.Array(Schema.String)),
  next: Schema.optional(Schema.String),
  /** The company said it is not registered for its tax. */
  taxNote: Schema.optional(Schema.String),
  /** A new company's country isn't chosen: Kin knows no currency or tax for it yet. */
  countryNeeded: Schema.optional(Schema.String),
  sensitive: Schema.Literal(true),
});
const runProfile = Effect.fnUntraced(function* (lead: Lead, input: typeof ProfileInput.Type) {
  yield* admitted(lead, "company_profile", input);
  const {
    profile: current,
    shown: before,
    countryNeeded,
  } = yield* agentProfile(lead.orgId, input.rates);
  let proposed: ReadonlyArray<string> | undefined;
  let changed: ReadonlyArray<string> | undefined;
  if (input.set !== undefined) {
    if (input.sourceEventId === undefined)
      return yield* invalid("Pass this turn's sourceEventId to change the profile.");
    yield* sourceOf(lead, input.sourceEventId);
    const { logo: logoId, ...fields } = input.set;
    // The logo is an image the owner sent in this chat, copied now so clearing the chat keeps it.
    const taken =
      typeof logoId === "string"
        ? yield* takeLogo(lead.orgId, (yield* writerFor(lead)).chatId, logoId)
        : undefined;
    // Drawn once as documents draw it, where Typst is here already, so the card shows a real logo.
    const renderer = yield* Effect.serviceOption(KinDocRenderer);
    const undrawable =
      taken === undefined || Option.isNone(renderer)
        ? undefined
        : yield* renderer.value.drawable({ bytes: taken.bytes, extension: taken.extension });
    if (undrawable !== undefined)
      return yield* invalid(
        `That logo can't be used: it didn't draw (${undrawable}). Send it again or as a PNG. Nothing changed.`,
      );
    const patch = {
      ...fields,
      ...(logoId === undefined ? {} : { logo: taken?.logo ?? null }),
    };
    const rev = before.rev;
    const lines = changeLines(current, patch);
    const changeId = `pc_${retryKey(`${lead.orgId}|${lead.agentId}|${lead.wakeupId}|${rev}|${stableStringify(patch)}`)}`;
    const now = yield* Clock.currentTimeMillis;
    const store = proposeChange({
      orgId: lead.orgId,
      changeId,
      agentId: lead.agentId,
      wakeupId: lead.wakeupId,
      patch,
      baseRev: rev,
      now,
    });
    const typist =
      lines.length > 0 && !changesInvoiceFacts(current, patch)
        ? yield* ownerTypedAsk(lead)
        : undefined;
    if (typist !== undefined) {
      // Applied as Confirm applies it, as theirs; an older unanswered card can't undo it.
      changed = yield* (yield* SqlClient.SqlClient).withTransaction(
        Effect.andThen(store, applyChange(lead.orgId, changeId, typist, now)),
      );
      yield* (yield* KinLevelGate).closeReplaced(
        lead,
        yield* replaceOlderChanges(lead.orgId, changeId, now),
      );
    } else if (lines.length > 0) {
      // Asked where the turn was asked: a co-owner's turn can't post in the owner's own chat.
      const chat = yield* turnChat(lead);
      if (chat === undefined) return yield* invalid("There is no owner chat to confirm this in.");
      yield* store;
      // Bank details and tax ids go on invoices: they change only by the owner's own Confirm.
      const stamp = yield* outsideStamp(lead);
      const read =
        stamp === undefined
          ? []
          : [
              `Asked after reading: ${renderSource(stamp, true, (yield* turnAsker(lead)) ?? undefined)}`,
            ];
      yield* askOwner(
        lead,
        {
          chatId: chat.chatId,
          clientMessageId: `kin-profile:${changeId}`,
          question: "Change the company profile?",
          detail: [...lines, ...read].join("\n"),
          yes: "Confirm",
          no: "Cancel",
          ...(taken === undefined ? {} : { image: taken.shown }),
        },
        (widgetId) => attachChangeCard(lead.orgId, changeId, widgetId),
      );
      yield* (yield* KinLevelGate).closeReplaced(
        lead,
        yield* replaceOlderChanges(lead.orgId, changeId, now),
      );
      proposed = lines;
    }
  }
  const after = changed === undefined ? undefined : yield* agentProfile(lead.orgId);
  const { rev, updatedAt: _updatedAt, bank, ...rest } = after?.shown ?? before;
  const kept = (value: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(value).filter(([, one]) => one !== null));
  const shownBank = kept(bank);
  const taxNote = notRegisteredFact(after?.profile ?? current);
  return {
    profile: { ...kept(rest), ...(Object.keys(shownBank).length === 0 ? {} : { bank: shownBank }) },
    rev,
    ...(proposed === undefined
      ? {}
      : {
          proposed: [...proposed],
          next: "Nothing has changed yet. Avalon Flow showed this change on a card in this chat; it applies when they tap Confirm. Say so in one line.",
        }),
    ...(changed === undefined
      ? {}
      : {
          changed: [...changed],
          next: "Saved now, with no card: they asked for it themselves. Say in one line what changed.",
        }),
    ...(taxNote === undefined ? {} : { taxNote }),
    ...(countryNeeded === undefined ? {} : { countryNeeded }),
    sensitive: true as const,
  };
});
export const profile = leadTool("KinWorkTools.profile", runProfile);
