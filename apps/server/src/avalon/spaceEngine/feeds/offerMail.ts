import {
  type AvalonAgentId,
  type AvalonChatError,
  type AvalonChatId,
  avalonFeedMeans,
  type AvalonEngineFeedPlan,
  AvalonOrgId,
  AvalonPersonId,
  formatAvalonMoney,
  formatAvalonWhen,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { chatShared } from "../../chat/sharing.ts";
import type { AvalonConnections } from "../../connections/ConnectionsService.ts";
import type { MailMessage } from "../../connections/MailProvider.ts";
import { DAY_MS, MINUTE_MS } from "../../durations.ts";
import { CHIEF_OF_STAFF_DOMAIN } from "../../lead/orgLeads.ts";
import { isOrgPaused } from "../../lead/orgState.ts";
import { shortHash } from "../../shortHash.ts";
import { cutText } from "../../text.ts";
import type { SpaceMailPlan } from "../../widgets/cardPlans.ts";
import { homeCurrency, readProfile, textLocale } from "../../work/companyProfile.ts";
import { dayIn } from "../../work/money.ts";
import { fold } from "../../work/nameMatch.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { orgOwner } from "../../work/toolNames.ts";
import type { CKind } from "../lang.ts";
import { everyRow } from "../service/chatRefs.ts";
import { outlinesFor } from "../service/compose.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker, SpaceEngine } from "../service/SpaceEngine.ts";
import { kindWords, labelOf } from "../service/words.ts";
import { transferFields } from "../transfer/columns.ts";
import { parseMoneyValue } from "../transfer/csv.ts";
import type { Company } from "../types.ts";
import { amountCell, amountsPrinted } from "./amounts.ts";
import { wordingOf } from "./balanceRule.ts";
import { feedAnswers, offerShown } from "./offerCard.ts";

/**
 * Finds by itself the mail that would keep a figure in a Space fresh, such as a bank's own of an
 * account's balance, tries it quietly, and asks the owners once whether to go on reading it.
 */

const LOOK_BACK_MS = 60 * DAY_MS;
const EVERY_MS = MINUTE_MS;
/** Senders looked at in one pass of a company, and mails of one opened before and after a hit. */
const SENDERS = 3;
const PEEK = 5;
const OPENED = 20;
/** Mails of one sender a model reads for a try, and tries and cards of one company in a day. */
const READ = 8;
/** Mails alike in every word before an owner is asked. */
const ALIKE = 3;
const TRIES_A_DAY = 3;
const CARDS_A_DAY = 2;

export type SentMail = {
  readonly connectionId: string;
  readonly messageId: string;
  readonly receivedAt: number;
};
/** What the plan made of one mail. */
export type Tried = {
  readonly mail: SentMail;
  readonly values: Readonly<Record<string, string>>;
  /** It stops at something; `link` when that is only which record it belongs to. */
  readonly stops: boolean;
  readonly link?: string | undefined;
};

const wordsIn = (message: MailMessage) =>
  [message.body?.text ?? message.preview, message.subject] as const;
const digitsIn = (text: string) => text.match(/\d{3,}/gu) ?? [];
/** Whether a text prints a number that ends in these digits. */
const prints = (text: string, digits: string) =>
  (text.match(/\d+/gu) ?? []).some((one) => one.endsWith(digits));

/** The kind a new record of this one can't be without a link to: a bank alert's account. */
const linkOf = ({ c }: Company, kind: CKind) => {
  const [link, ...others] = Object.values(kind.fields).filter(
    ({ d, ty }) => d.need === true && ty.t === "link",
  );
  const of =
    link?.ty.t === "link" && others.length === 0 && typeof link.ty.to === "string"
      ? c.kinds[link.ty.to]
      : undefined;
  return link === undefined || of === undefined ? undefined : { field: link.name, of };
};

/** An account the details already name and no Space keeps, as a record. `day` is its first mail's. */
const accountFrom = (
  kind: CKind,
  bank: { readonly bankName: string | null; readonly accountName: string | null },
  digits: string,
  day: string,
) => {
  const slots = kind.d.takes?.bank_details;
  if (slots?.digits === undefined) return undefined;
  const called = bank.bankName ?? bank.accountName ?? kindWords(kind.name, kind.d).one;
  const given: Record<string, string> = {
    [slots.digits]: digits,
    ...(slots.bank === undefined || bank.bankName === null ? {} : { [slots.bank]: bank.bankName }),
  };
  if (slots.type !== undefined && slots.type_is !== undefined) given[slots.type] = slots.type_is;
  for (const { name, d, ty, start } of Object.values(kind.fields)) {
    if (d.need !== true || start !== undefined || given[name] !== undefined) continue;
    if (ty.t === "text" && kind.title.includes(name)) given[name] = called;
    else if (ty.t === "date") given[name] = day;
    else return undefined;
  }
  return given;
};

/** "HDFC" for alerts@hdfcbank.example: what the sender calls itself, when its own address says so. */
const senderName = (mail: MailMessage, address: string) => {
  const domain = address.slice(address.lastIndexOf("@") + 1);
  const [word = ""] = (mail.from?.split("<", 1)[0] ?? "").match(/[\p{L}\p{N}]+/u) ?? [];
  return word.length > 2 && fold(domain).replaceAll(" ", "").includes(fold(word)) ? word : domain;
};

export const makeMailOffers = (input: {
  readonly engine: SpaceEngine["Service"];
  readonly connections: Pick<AvalonConnections["Service"], "billSearch">;
  readonly chat: AvalonChatService["Service"];
  readonly boxes: (
    orgId: AvalonOrgId,
  ) => Effect.Effect<ReadonlyArray<string>, AvalonChatError, SqlClient.SqlClient>;
  /** One mail that may be read: from this sender for sure, and with no code in it. */
  readonly open: (
    orgId: AvalonOrgId,
    address: string,
    mail: SentMail,
  ) => Effect.Effect<MailMessage | undefined, AvalonChatError, SqlClient.SqlClient>;
  /** What the plan makes of these mails, or undefined when it can't be told now. */
  readonly tryOn: (
    asker: SpaceAsker,
    company: Company,
    plan: AvalonEngineFeedPlan,
    mails: ReadonlyArray<SentMail>,
  ) => Effect.Effect<
    { readonly plan: AvalonEngineFeedPlan; readonly tried: ReadonlyArray<Tried> } | undefined,
    AvalonChatError,
    SqlClient.SqlClient
  >;
}) => {
  const { boxes, chat, connections, engine, open, tryOn } = input;
  const nextAt = new Map<string, number>();

  /** The sender's mail of the last two months, newest first, from every mailbox of the company. */
  const sentBy = Effect.fn("SpaceFeeds.sentBy")(function* (
    orgId: AvalonOrgId,
    address: string,
    since: number,
  ) {
    const pages = yield* Effect.forEach(yield* boxes(orgId), (connectionId) =>
      connections.billSearch(orgId, connectionId, address, since).pipe(
        Effect.map((page) =>
          "messages" in page
            ? page.messages.map((one) => ({
                connectionId,
                messageId: one.messageId,
                receivedAt: one.receivedAt,
              }))
            : [],
        ),
        Effect.orElseSucceed(() => []),
      ),
    );
    return pages
      .flat()
      .filter(({ receivedAt }) => receivedAt >= since)
      .toSorted((a, b) => b.receivedAt - a.receivedAt)
      .slice(0, OPENED);
  });

  /** Looks at one sender's mail and asks when it would do. True when a model read some of it. */
  const consider = Effect.fn("SpaceFeeds.considerSender")(function* (ask: {
    readonly asker: SpaceAsker;
    readonly agentId: AvalonAgentId;
    readonly company: Company;
    readonly kind: CKind;
    readonly lone: string;
    readonly address: string;
    readonly newest: number;
    readonly now: number;
    readonly today: string;
  }) {
    const { address, agentId, asker, company, kind, lone, newest, now, today } = ask;
    const { orgId } = asker;
    const sql = yield* SqlClient.SqlClient;
    const link = linkOf(company, kind)!;
    const { bank } = yield* readProfile(orgId);
    const known = yield* knownIn(asker, link.of, bank.accountNumber);
    const note = (more: {
      readonly state?: "asked";
      readonly tried?: true;
      readonly widgetId?: string;
      /** Not told yet, so it is looked at again tomorrow with no newer mail. */
      readonly again?: true;
    }) => sql`INSERT INTO avalon_engine_mail_offers (org_id, kind, address, state, looked_to,
        looked_at, looked_for, tried_day, card_day, widget_id)
      VALUES (${orgId}, ${kind.name}, ${address}, ${more.state ?? "looked"},
        ${more.again === true ? 0 : newest}, ${now},
        ${known.mark}, ${more.tried === true ? today : null},
        ${more.state === undefined ? null : today}, ${more.widgetId ?? null})
      ON CONFLICT DO UPDATE SET state = excluded.state, looked_to = excluded.looked_to,
        looked_at = excluded.looked_at, looked_for = excluded.looked_for,
        tried_day = COALESCE(excluded.tried_day, tried_day), card_day = excluded.card_day,
        widget_id = excluded.widget_id`;

    // Written first, so a sender that breaks its looking isn't looked at every minute.
    yield* note({ again: true });
    const sent = yield* sentBy(orgId, address, now - LOOK_BACK_MS);
    const opened: Array<{ readonly mail: SentMail; readonly message: MailMessage }> = [];
    const isHit = ({ message }: (typeof opened)[number]) => {
      const text = `${message.subject}\n${message.body?.text ?? message.preview}`;
      return known.digits.some((digits) => prints(text, digits)) && amountsPrinted(text) > 0;
    };
    const look = Effect.fnUntraced(function* (mails: ReadonlyArray<SentMail>) {
      const read = yield* Effect.forEach(
        mails,
        (mail) =>
          open(orgId, address, mail).pipe(
            Effect.map((message) => (message === undefined ? [] : [{ mail, message }])),
            Effect.orElseSucceed(() => []),
          ),
        { concurrency: 3 },
      );
      for (const found of read.flat())
        // The same mail came to two mailboxes.
        if (!opened.some(({ message }) => message.messageId === found.message.messageId))
          opened.push(found);
    });
    if (sent.length === 0) return false;
    yield* look(sent.slice(0, PEEK));
    if (!opened.some(isHit)) {
      yield* note({});
      return false;
    }
    yield* look(sent.slice(PEEK));
    const hits = opened.filter(isHit);
    // Whoever pays words each mail otherwise, so a subject used for any other words is never asked of.
    const nameOf = ({ message }: (typeof opened)[number], text = wordsIn(message)[0]) =>
      wordingOf({ subject: message.subject, text });
    const bySubject = Map.groupBy(opened, (one) => nameOf(one, ""));
    const found = [...bySubject.values()].find(
      (mails) =>
        mails.length >= ALIKE &&
        mails.every(
          (one) =>
            isHit(one) &&
            amountsPrinted(...wordsIn(one.message)) === 1 &&
            nameOf(one) === nameOf(mails[0]!),
        ),
    );
    if (found === undefined) {
      yield* note({});
      return false;
    }
    const alike = found.slice(0, ALIKE);
    const chosen = [...new Set([...alike, ...hits])]
      .slice(0, READ)
      .map(({ mail }) => mail)
      .toSorted((a, b) => b.receivedAt - a.receivedAt);
    yield* note({ tried: true, again: true });
    const space = outlinesFor(company).find((outline) => outline.kinds.includes(kind.name))!;
    const fields = transferFields(company.c, rightsOf(company.c, asker.who), kind.name);
    const home = yield* homeCurrency(orgId);
    const result = yield* tryOn(
      asker,
      company,
      {
        space: space.space,
        kind: kind.name,
        address,
        currency: home,
        fields: [],
        meant: fields.filter(avalonFeedMeans).map(({ name }) => name),
      },
      chosen,
    );
    yield* note({ tried: true });
    if (result === undefined) return true;
    const { plan, tried } = result;
    // Each was read by itself, and all of them have to be about nothing but the balance.
    const read = tried.filter(({ mail }) => alike.some((one) => one.mail === mail));
    const best = read.find(({ values }) => values[lone] !== undefined);
    if (best === undefined || read.length < ALIKE || !read.every(({ values }) => values[lone]))
      return true;

    const zone = yield* ownerZone(orgId);
    // A link that reads has the record's name by now, and one that doesn't the mail's own digits.
    const unlinked = tried.filter((read) => read.stops);
    const written = [
      ...new Set(unlinked.map(({ values }) => digitsIn(values[link.field] ?? "").at(-1))),
    ];
    const [digits] = written;
    if (unlinked.some((read) => read.link !== link.field) || written.length > 1) return true;
    let account: SpaceMailPlan["account"] = null;
    let adds: string | undefined;
    if (unlinked.length > 0) {
      if (digits === undefined || bank.accountNumber?.endsWith(digits) !== true) return true;
      // One kept without its digits is the one the details name, when it is the only one it can be.
      const slots = link.of.d.takes?.bank_details;
      const firstOf = (text: unknown) => fold(String(text ?? "")).split(" ")[0]!;
      const [bare, ...others] = known.bare.filter(({ cells }) => {
        if (slots?.type !== undefined && cells[slots.type] !== slots.type_is) return false;
        const kept = firstOf(slots?.bank === undefined ? "" : cells[slots.bank]);
        return kept === "" || kept === firstOf(bank.bankName);
      });
      const given = accountFrom(link.of, bank, digits, dayIn(chosen.at(-1)!.receivedAt, zone));
      if (slots?.digits === undefined || given === undefined || others.length > 0) return true;
      const title =
        bare === undefined
          ? undefined
          : (yield* asker.store.titles(asker.org, asker.who, [bare.id])).get(bare.id);
      account =
        bare === undefined
          ? { kind: link.of.name, id: null, with: given }
          : { kind: link.of.name, id: bare.id, with: { [slots.digits]: digits } };
      adds =
        title === undefined
          ? `Also adds this account to ${space.name}, from your saved bank details.`
          : `Also writes ${digits} on ${title}, from your saved bank details.`;
    }
    const money = parseMoneyValue(amountCell(best.values[lone]!), {
      fallbackCurrency: home,
      signed: true,
    });
    const dayField = fields.find(({ kind, need }) => need && /^date/u.test(kind));
    const day = Date.parse((best.values[dayField?.name ?? ""] ?? "").slice(0, 10));
    if (!money.ok || Number.isNaN(day)) return true;
    const { message } = opened.find(({ mail }) => mail === best.mail)!;
    const text = `${message.subject}\n${message.body?.text ?? message.preview}`;
    const ends = digits ?? known.digits.find((one) => prints(text, one)) ?? "";
    const label = labelOf(lone, kind.fields[lone]!.d).toLowerCase();
    const one = kindWords(link.of.name, link.of.d).one;
    const locale = yield* textLocale(orgId);
    const detail = [
      // Only its owner knows, so the figure is what they say yes to.
      `Is this right? ${one} ${ends} · ${formatAvalonMoney(money.minor, money.currency)} on ${formatAvalonWhen(day, "date", { zone: "UTC", locale })}`,
      `From ${address}`,
      ...(adds === undefined ? [] : [adds]),
    ].join("\n");
    const offer = {
      kind: "space_mail" as const,
      plan,
      label,
      account,
      mails: opened.map(({ mail }) => mail),
      seenAt: now,
      wording: nameOf(alike[0]!),
    };
    const plans = [
      { ...offer, on: true },
      { ...offer, on: false },
    ] satisfies ReadonlyArray<SpaceMailPlan>;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* note({ state: "asked", tried: true });
        const card = yield* chat.openHostAsk({
          source: "host",
          orgId,
          agentId,
          to: { level: "owner" },
          about: [`${kind.name}:${address}`],
          clientId: `space-mail:${kind.name}:${address}`,
          render: () => {
            const question = cutText(
              `Keep your ${label} up to date from ${senderName(message, address)}'s emails?`,
              240,
            );
            return {
              question,
              detail,
              options: [
                { label: "Turn on", kind: "yes" as const },
                { label: "No", refusal: "lasting" as const },
              ],
              plans: plans.map((plan) => ({ plan, ...offerShown(plan) })),
              blocks: {
                v: 1,
                show: [{ type: "text", text: detail, fallback: question }],
                ask: [],
                buttons: plans.map((plan, index) => ({
                  id: `option-${index + 1}`,
                  label: offerShown(plan).label,
                  does: "answer" as const,
                })),
              },
            };
          },
        });
        yield* note({ state: "asked", tried: true, widgetId: card.widgetId });
      }),
    );
    return true;
  });

  /** The digits accounts are told apart by, those of the details among them, and accounts without any. */
  const knownIn = Effect.fn("SpaceFeeds.knownAccounts")(function* (
    asker: SpaceAsker,
    of: CKind,
    accountNumber: string | null,
  ) {
    const texts = (of.unique?.fields ?? []).filter((name) => of.fields[name]?.ty.t === "text");
    const slot = of.d.takes?.bank_details?.digits;
    const rows = yield* everyRow(asker.orgId, asker.who, { kind: of.name });
    const kept = rows.flatMap(({ cells }) =>
      texts.flatMap((name) => (typeof cells[name] === "string" ? digitsIn(cells[name]) : [])),
    );
    const own =
      slot === undefined || accountNumber === null ? [] : digitsIn(accountNumber.slice(-4));
    const digits = [...new Set([...kept, ...own])].toSorted();
    return {
      digits,
      bare: slot === undefined ? [] : rows.filter((row) => !row.cells[slot]),
      mark: shortHash(digits.join(" "), 16),
    };
  });

  /** Whose chat holds the card: one that has begun, and that only owners read. */
  const askingAgent = Effect.fn("SpaceFeeds.askingAgent")(function* (orgId: AvalonOrgId) {
    const sql = yield* SqlClient.SqlClient;
    const agents = yield* sql<{ agentId: AvalonAgentId; chatId: AvalonChatId }>`SELECT
        l.agent_id AS "agentId", l.owner_chat_id AS "chatId"
      FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        AND a.retired_at IS NULL
      WHERE l.org_id = ${orgId} AND l.thread_id IS NOT NULL
      ORDER BY CASE l.domain WHEN 'finance' THEN 0 WHEN ${CHIEF_OF_STAFF_DOMAIN} THEN 1 ELSE 2 END,
        a.created_at, l.agent_id`;
    for (const { agentId, chatId } of agents)
      if (!(yield* chatShared(sql, { orgId, chatId }))) return agentId;
    return undefined;
  });

  const company = Effect.fn("SpaceFeeds.offerMail")(function* (orgId: AvalonOrgId, now: number) {
    const sql = yield* SqlClient.SqlClient;
    if (yield* isOrgPaused(orgId)) return;
    const ownerId = yield* orgOwner(orgId);
    if (ownerId === null) return;
    const asker = yield* engine.asker(
      [{ _tag: "person", orgId, personId: AvalonPersonId.make(ownerId) }],
      orgId,
    );
    const agentId = yield* askingAgent(orgId);
    if (agentId === undefined) return;
    const live = yield* asker.store.company(asker.org);
    const today = dayIn(now, yield* ownerZone(orgId));
    for (const kind of Object.values(live.c.kinds)) {
      const lone = kind.d.takes?.mail_read?.lone_amount;
      const link = linkOf(live, kind);
      const space = outlinesFor(live).find((outline) => outline.kinds.includes(kind.name));
      if (lone === undefined || link === undefined || space === undefined) continue;
      if (live.paused.has(space.space)) continue;
      const { bank } = yield* readProfile(orgId);
      const { digits, mark } = yield* knownIn(asker, link.of, bank.accountNumber);
      if (digits.length === 0) continue;
      const [used] = yield* sql<{ tries: number; cards: number }>`SELECT
          COUNT(*) FILTER (WHERE tried_day = ${today}) AS tries,
          COUNT(*) FILTER (WHERE card_day = ${today}) AS cards
        FROM avalon_engine_mail_offers WHERE org_id = ${orgId}`;
      if ((used?.tries ?? 0) >= TRIES_A_DAY || (used?.cards ?? 0) >= CARDS_A_DAY) return;
      const senders = yield* sql<{ address: string; newest: number }>`SELECT
          a.from_address AS address, MAX(a.received_at) AS newest
        FROM avalon_arrivals a JOIN avalon_connections c
          ON c.org_id = a.org_id AND c.connection_id = a.connection_id
        LEFT JOIN avalon_engine_mail_offers o ON o.org_id = a.org_id AND o.kind = ${kind.name}
          AND o.address = a.from_address
        WHERE a.org_id = ${orgId} AND a.from_address IS NOT NULL
          AND a.received_at >= ${now - LOOK_BACK_MS} AND a.sender_check = 'passed'
          AND a.class NOT IN ('own', 'sign_in', 'gap')
          AND c.person_id IS NULL AND c.removed_at IS NULL AND c.paused_at IS NULL
          AND c.state = 'active'
          AND (o.state IS NULL OR (o.state = 'looked' AND (o.looked_for <> ${mark}
            OR (o.looked_to < a.received_at AND o.looked_at <= ${now - DAY_MS}))))
          AND NOT EXISTS (SELECT 1 FROM avalon_engine_feeds f WHERE f.org_id = a.org_id
            AND f.address = a.from_address AND f.person_id IS NULL AND ${feedAnswers(sql)}
            AND json_extract(f.plan_json, '$.kind') = ${kind.name})
        GROUP BY a.from_address ORDER BY newest DESC LIMIT ${SENDERS}`;
      let tries = used?.tries ?? 0;
      for (const { address, newest } of senders) {
        if (tries >= TRIES_A_DAY) break;
        const tried = yield* consider({
          asker,
          agentId,
          company: live,
          kind,
          lone,
          address,
          newest,
          now,
          today,
        }).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.logWarning("A sender's mail couldn't be tried for a Space", {
                  orgId,
                  kind: kind.name,
                  cause: Cause.pretty(cause),
                }).pipe(Effect.as(true)),
          ),
        );
        if (tried) tries += 1;
      }
    }
  });

  return Effect.fn("SpaceFeeds.offer")(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const orgs = yield* sql<{ orgId: string }>`SELECT DISTINCT org_id AS "orgId"
      FROM avalon_connections WHERE person_id IS NULL AND removed_at IS NULL AND paused_at IS NULL
        AND state = 'active' ORDER BY org_id`;
    for (const { orgId } of orgs) {
      if (now < (nextAt.get(orgId) ?? 0)) continue;
      nextAt.set(orgId, now + EVERY_MS);
      yield* company(AvalonOrgId.make(orgId), now).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning("Mail couldn't be offered to a Space", {
                orgId,
                cause: Cause.pretty(cause),
              }),
        ),
      );
    }
  });
};
