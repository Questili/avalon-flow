import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import {
  AvalonAnswerCountryCardInput,
  AvalonCountryCardState,
} from "@t3tools/contracts/avalonFinance";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { AgentIdentity, PersonIdentity } from "../chat/AvalonIdentity.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import * as Reach from "../lead/Reach.ts";
import { turnAsker, turnChat } from "../lead/Audience.ts";
import { holders, holdsSql } from "../people/handoverRows.ts";
import { ownerLevelAsked } from "../people/AvalonAccess.ts";
import type { SenseContext } from "../pulse/senses/shared.ts";
import { DAY_MS } from "../durations.ts";
import { directChatWith } from "../triggers/deferralOrigin.ts";
import { holdFor } from "../triggers/quietHold.ts";
import {
  companyName,
  countryAskProfile,
  readProfile,
  setProfile,
  unknownCountry,
  waitingOnCountry,
  writeCountryAsk,
} from "./companyProfile.ts";
import { COUNTRY_CURRENCIES, countryCurrency } from "./countryCurrency.ts";
import { wakeRefused } from "./countryWake.ts";
import type { Lead } from "./leadWork.ts";
import { theOwner } from "./ownerWork.ts";
import { iso, workFailure } from "./recordRows.ts";
import { turnThreadFor, turnThreadSql } from "../lead/turnThread.ts";

const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});
const decodeState = Schema.decodeUnknownEffect(AvalonCountryCardState);
const countryNames = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
const clientMessageId = (round: 1 | 2, personId: string) =>
  `${STORED_ID.countryAsk}${round}:${personId}`;

/** A new company starts with a currency nobody chose, which says nothing about where it is. */
const isOnlyDefault = (profile: { readonly pending: boolean; readonly homeCurrency: string }) =>
  profile.pending && profile.homeCurrency === AVALON_NO_CURRENCY;
/** The countries the company's records allow: a GSTIN or PAN is India's; else its currency's. */
const recordsFit = (
  profile: Pick<
    Effect.Success<ReturnType<typeof countryAskProfile>>,
    "indian" | "homeCurrency" | "pending"
  >,
) => {
  if (profile.indian) return ["IN"];
  if (isOnlyDefault(profile)) return undefined;
  const fit = Object.keys(COUNTRY_CURRENCIES).filter(
    (code) => COUNTRY_CURRENCIES[code] === profile.homeCurrency,
  );
  return fit.length === 0 ? undefined : fit;
};

const asked = Effect.fn("AvalonCountryAsk.asked")(function* (
  orgId: AvalonOrgId,
  profile?: Effect.Success<ReturnType<typeof countryAskProfile>>,
) {
  const { hasRow, pending, country, ask } = profile ?? (yield* countryAskProfile(orgId));
  return (
    hasRow &&
    !pending &&
    country === null &&
    (ask === undefined ||
      (ask.nextAt !== null && !ask.done && (yield* Clock.currentTimeMillis) >= ask.nextAt))
  );
});

/** One round's cards; else the open ones, or with `closed` every card of every round. */
const countryCards = Effect.fn("AvalonCountryAsk.cards")(function* (
  orgId: AvalonOrgId,
  round?: 1 | 2,
  closed = false,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    widgetId: AvalonWidgetId;
    clientId: string;
    closedAt: string | null;
    chatId: string;
  }>`
    SELECT w.widget_id AS "widgetId", m.client_message_id AS "clientId", w.closed_at AS "closedAt",
      w.chat_id AS "chatId"
    FROM avalon_widgets w JOIN avalon_messages m ON m.org_id = w.org_id AND m.chat_id = w.chat_id
      AND m.message_id = w.message_id
    WHERE w.org_id = ${orgId} AND w.type = 'country'
      AND m.client_message_id GLOB ${round === undefined ? `${STORED_ID.countryAsk}*` : `${STORED_ID.countryAsk}${round}:*`}
      AND (${round === undefined && !closed ? 0 : 1} OR w.closed_at IS NULL)
    ORDER BY w.widget_id`;
});

const closeCards = Effect.fn("AvalonCountryAsk.closeCards")(function* (
  orgId: AvalonOrgId,
  cards: Effect.Success<ReturnType<typeof countryCards>>,
  answered: NonNullable<AvalonCountryCardState["answered"]>,
  repo: AvalonChatRepository["Service"],
  hub: AvalonChatHub["Service"],
) {
  const at = iso(yield* Clock.currentTimeMillis);
  const resolution = answered._tag === "set" ? "closed" : "answered";
  for (const { widgetId } of cards) {
    const found = yield* repo.getWidget({ orgId, widgetId });
    if (Option.isNone(found)) return yield* notFound;
    const widget = found.value;
    const state = yield* decodeState(widget.state);
    // A card put off for 30 days would still say Avalon asks again once the country is set.
    const putOff = state.answered?._tag === "not_now" && state.answered.round === 1;
    if (widget.closedAt !== null && !putOff) continue;
    const closed = yield* repo.updateWidget({
      ...widget,
      audience: "chat",
      state: { ...state, answered },
      expectedRevision: widget.revision,
      awaiting: [],
      closedAt: widget.closedAt ?? at,
      updatedAt: at,
    });
    for (const item of yield* repo.waitingForWidget(closed)) {
      if (!(yield* repo.resolveWaiting({ ...item, resolution, resolvedAt: at }))) continue;
      const resolved = yield* repo.getWaiting(item);
      if (Option.isSome(resolved))
        yield* hub.publish({ type: "waiting.updated", orgId, item: resolved.value });
    }
    yield* hub.publish({ type: "widget.updated", orgId, widget: closed });
  }
});

const postCard = Effect.fn("AvalonCountryAsk.postCard")(function* (
  chats: AvalonChatService["Service"],
  agent: AgentIdentity,
  chatId: AvalonChatId,
  personId: AvalonPersonId,
  profile: Effect.Success<ReturnType<typeof countryAskProfile>>,
  round: 1 | 2,
) {
  const company = (yield* companyName(agent.orgId)) ?? "your company";
  const fits = recordsFit(profile);
  const state = {
    company,
    round,
    question: `Which country is ${company} in? It sets tax words and date formats.`,
    ...(fits === undefined ? {} : { fits }),
  } satisfies AvalonCountryCardState;
  const card = yield* chats.upsertWidget(
    { ...agent, hostPosted: true },
    { chatId, type: "country", state, awaiting: [personId] },
  );
  const sql = yield* SqlClient.SqlClient;
  // A server-only key: chat-send retries cannot reserve it or masquerade as a country ask.
  yield* sql`UPDATE avalon_messages SET client_message_id = ${clientMessageId(round, personId)}
    WHERE org_id = ${agent.orgId} AND chat_id = ${chatId} AND message_id = ${card.messageId}`;
  return true;
});

/** Puts the question in this chat, if it isn't there; whether it is there to be answered now. */
const postCountryAskIn = Effect.fn("AvalonCountryAsk.postIn")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const chats = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chats)) return false;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const profile = yield* countryAskProfile(orgId);
      if (!profile.pending || profile.country !== null) return false;
      const nextAt = profile.ask?.nextAt ?? null;
      const here = (yield* countryCards(orgId, undefined, true)).filter(
        (card) => card.chatId === chatId,
      );
      if (here.some((card) => card.closedAt === null)) return true;
      // Put off before, and needed again now: the earlier card gives up its key to the new one.
      for (const { widgetId, clientId } of here)
        yield* sql`UPDATE avalon_messages SET client_message_id = ${`${clientId}:${widgetId}`}
          WHERE org_id = ${orgId} AND chat_id = ${chatId} AND client_message_id = ${clientId}`;
      const [direct] = yield* sql<{
        personId: string;
        agentId: string;
        ownerPersonId: string;
        threadId: string;
      }>`SELECT p.person_id AS "personId", a.agent_id AS "agentId",
        a.owner_person_id AS "ownerPersonId", t.thread_id AS "threadId"
      FROM avalon_chats c
      JOIN avalon_chat_members p ON p.org_id = c.org_id AND p.chat_id = c.chat_id
        AND p.principal_kind = 'person' AND p.left_at IS NULL
      JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.principal_kind = 'agent' AND m.left_at IS NULL
      JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id AND a.retired_at IS NULL
      JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
      JOIN avalon_agent_threads t ON t.org_id = l.org_id
        AND t.thread_id = ${turnThreadSql(sql, "l", sql`c.chat_id`)}
        AND t.agent_id = a.agent_id AND t.ended_at IS NULL
      WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} AND c.kind = 'direct'
        AND c.archived_at IS NULL AND c.direct_key = p.person_id || ':' || a.agent_id
        AND ${sql.literal(holdsSql("p.org_id", "p.person_id", "company"))}`;
      if (direct === undefined) return false;
      const round = nextAt !== null ? 2 : (profile.ask?.round ?? 1);
      const posted = yield* postCard(
        chats.value,
        {
          _tag: "agent",
          orgId,
          agentId: AvalonAgentId.make(direct.agentId),
          threadId: ThreadId.make(direct.threadId),
          ownerPersonId: AvalonPersonId.make(direct.ownerPersonId),
        },
        chatId,
        AvalonPersonId.make(direct.personId),
        profile,
        round,
      );
      if (posted && (profile.ask === undefined || nextAt !== null))
        yield* writeCountryAsk(orgId, { round, nextAt: null });
      return posted;
    }),
  );
});
/** Asks whoever runs the company, where they asked for what needs it. False when that isn't here. */
export const askCountryHere = Effect.fn("AvalonCountryAsk.askHere")(
  function* (lead: Lead) {
    const { orgId, agentId, wakeupId } = lead;
    if (!(yield* ownerLevelAsked(orgId, agentId, wakeupId))) return false;
    const chat = yield* turnChat(lead);
    const asker = yield* turnAsker(lead);
    if (chat?.asked !== true || asker === null) return false;
    const direct = yield* directChatWith(yield* SqlClient.SqlClient, orgId, asker, agentId);
    return direct === chat.chatId && (yield* postCountryAskIn(orgId, direct));
  },
  Effect.catchCause((cause) =>
    Effect.as(Effect.logWarning("Avalon could not post the country card", cause), false),
  ),
);

export const postCountryAsk = Effect.fn("AvalonCountryAsk.post")(
  function* (ctx: SenseContext) {
    const chats = yield* Effect.serviceOption(AvalonChatService);
    if (Option.isNone(chats)) return;
    const { orgId } = ctx;
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const profile = yield* countryAskProfile(orgId);
        const { ask, country } = profile;
        if (country !== null) {
          if (ask === undefined || ask.done) return;
          const repo = yield* Effect.serviceOption(AvalonChatRepository);
          const hub = yield* Effect.serviceOption(AvalonChatHub);
          if (Option.isNone(repo) || Option.isNone(hub)) return;
          yield* closeCards(
            orgId,
            yield* countryCards(orgId, undefined, true),
            { _tag: "set", country },
            repo.value,
            hub.value,
          );
          yield* writeCountryAsk(orgId, { round: ask.round, nextAt: null, done: true });
          return;
        }
        if (ctx.chief === undefined) return;
        const starts = yield* asked(orgId, profile);
        if (!starts && (ask === undefined || ask.done || ask.nextAt !== null)) return;
        const round = starts && ask !== undefined ? 2 : (ask?.round ?? 1);
        const cards = yield* countryCards(orgId, round);
        // Someone held back can still receive this round while another card waits for an answer.
        if (!starts && !cards.some((card) => card.closedAt === null)) return;
        const alreadyAsked = new Set(cards.map((card) => card.clientId));
        const people = [...(yield* holders(orgId, "company"))].filter(
          (personId) => !alreadyAsked.has(clientMessageId(round, personId)),
        );
        if (people.length === 0) return;
        let marked = !starts;
        for (const id of people) {
          const personId = AvalonPersonId.make(id);
          if ((yield* holdFor({ orgId, personId, chatId: undefined })) !== undefined) continue;
          const via = yield* Reach.carrierFor(orgId, personId, ctx.chief);
          if (via === null) continue;
          const [lead] = yield* sql<{ ownerPersonId: string }>`SELECT
            a.owner_person_id AS "ownerPersonId"
          FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
            AND a.retired_at IS NULL
          JOIN avalon_agent_threads t ON t.org_id = l.org_id AND t.thread_id = l.thread_id
            AND t.agent_id = l.agent_id AND t.ended_at IS NULL
          JOIN avalon_people p ON p.org_id = a.org_id AND p.person_id = ${personId}
            AND p.removed_at IS NULL
          WHERE l.org_id = ${orgId} AND l.agent_id = ${via} AND l.thread_id IS NOT NULL`;
          if (lead === undefined) continue;
          const [open] = yield* sql<{
            chatId: string;
          }>`SELECT c.chat_id AS "chatId" FROM avalon_chats c
          JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
            AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
          WHERE c.org_id = ${orgId} AND c.kind = 'direct'
            AND c.direct_key = ${LeadAccess.directKey(personId, via)}
          ORDER BY c.chat_id LIMIT 1`;
          const chatId =
            open === undefined
              ? (yield* chats.value.createDirect(
                  { _tag: "person", orgId, personId },
                  { orgId, agentId: via },
                )).chatId
              : AvalonChatId.make(open.chatId);
          const thread = yield* turnThreadFor({ orgId, agentId: AvalonAgentId.make(via), chatId });
          if (thread === undefined) continue;
          const posted = yield* postCard(
            chats.value,
            {
              _tag: "agent",
              orgId,
              agentId: AvalonAgentId.make(via),
              threadId: ThreadId.make(thread),
              ownerPersonId: AvalonPersonId.make(lead.ownerPersonId),
            },
            chatId,
            personId,
            profile,
            round,
          );
          if (posted && !marked) {
            yield* writeCountryAsk(orgId, { round, nextAt: null });
            marked = true;
          }
        }
      }),
    );
  },
  Effect.catch((error) =>
    Effect.logWarning("Avalon could not post or close its country card", { errorTag: error._tag }),
  ),
);

export const answerCountryCard = Effect.fn("AvalonCountryAsk.answer")(function* (
  people: ReadonlyArray<PersonIdentity>,
  { orgId, widgetId, answer }: AvalonAnswerCountryCardInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { personId } = yield* theOwner(people, orgId, "company");
      const found = yield* repo.getWidget({ orgId, widgetId });
      if (Option.isNone(found) || found.value.type !== "country") return yield* notFound;
      const widget = found.value;
      const state = yield* decodeState(widget.state).pipe(Effect.mapError(() => notFound));
      const [person] = yield* sql<{
        name: string;
      }>`SELECT p.display_name AS name FROM avalon_people p
        JOIN avalon_chat_members m ON m.org_id = p.org_id AND m.person_id = p.person_id AND m.left_at IS NULL
        JOIN avalon_messages msg ON msg.org_id = m.org_id AND msg.chat_id = m.chat_id
        WHERE p.org_id = ${orgId} AND p.person_id = ${personId} AND p.removed_at IS NULL
          AND m.chat_id = ${widget.chatId} AND msg.message_id = ${widget.messageId}
          AND msg.client_message_id = ${clientMessageId(state.round, personId)}`;
      if (person === undefined) return yield* notFound;
      const profile = yield* readProfile(orgId);
      if (widget.closedAt !== null) {
        if (state.answered?._tag === "not_now" && answer._tag === "not_now") return profile;
        if (
          (state.answered?._tag !== "chose" && state.answered?._tag !== "set") ||
          answer._tag !== "country" ||
          profile.country === null
        )
          return yield* notFound;
      }
      if (answer._tag === "country" && countryCurrency(answer.country) === undefined)
        return yield* unknownCountry(answer.country);
      if (
        profile.country !== null &&
        answer._tag === "country" &&
        profile.country !== answer.country
      ) {
        const by =
          state.answered?._tag === "chose" && state.answered.country === profile.country
            ? state.answered.by
            : "Someone";
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: `${by} already chose ${countryNames.of(profile.country) ?? profile.country}. Change it in Settings, Company details.`,
        });
      }
      if (widget.closedAt !== null) return profile;
      const cards = yield* countryCards(orgId, undefined, answer._tag === "country");
      if (answer._tag === "country") {
        const before = yield* waitingOnCountry(orgId);
        const saved =
          profile.country === answer.country
            ? profile
            : yield* setProfile(
                orgId,
                { _tag: "person", personId },
                {
                  country: answer.country,
                  ...(isOnlyDefault(yield* countryAskProfile(orgId))
                    ? {}
                    : { homeCurrency: profile.homeCurrency }),
                },
                undefined,
              );
        if (before.pending && saved.country !== null)
          yield* wakeRefused(orgId, before.waiting, saved.country, saved.homeCurrency);
        yield* closeCards(
          orgId,
          cards,
          { _tag: "chose", by: person.name, country: answer.country },
          repo,
          hub,
        );
        return saved;
      }
      if (profile.country !== null) {
        yield* closeCards(orgId, cards, { _tag: "set", country: profile.country }, repo, hub);
        return profile;
      }
      const round = state.round;
      const now = yield* Clock.currentTimeMillis;
      yield* writeCountryAsk(
        orgId,
        round === 1 ? { round, nextAt: now + 30 * DAY_MS } : { round, nextAt: null, done: true },
      );
      yield* closeCards(orgId, cards, { _tag: "not_now", by: person.name, round }, repo, hub);
      return profile;
    }),
  );
}, workFailure);
