import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY, formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineOwnLines,
  AvalonEngineOwnLinesAdded,
  AvalonEngineOwnLinesAddInput,
  AvalonEngineOwnLinesInput,
} from "@t3tools/contracts/avalonEngineFeeds";
import { avalonDayName } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { checkBillCurrency, pausedMessage, subscribedFields } from "../../bills/spaceTarget.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { DAY_MS } from "../../durations.ts";
import type { AvalonBudget } from "../../lead/AvalonBudget.ts";
import { shortHash } from "../../shortHash.ts";
import { capText } from "../../text.ts";
import { homeCurrency, textLocale } from "../../work/companyProfile.ts";
import { currencyDigits } from "../../work/money.ts";
import { readyFor } from "../../work/referenceRates.ts";
import type { FileOutcome } from "../../work/statements/statementFiles.ts";
import { likelyCurrencies } from "../../work/statements/statementRegion.ts";
import { readOwnStatement } from "../../work/statements/statementReader.ts";
import {
  parseDay,
  type Statement,
  type StatementAsk,
} from "../../work/statements/statementTable.ts";
import type { SpaceAsker, SpaceEngine } from "../service/SpaceEngine.ts";
import type { Cmd } from "../types.ts";
import {
  countedLines,
  NOT_HERE,
  OWN_ROAD,
  OWN_STAMP,
  type OwnTarget,
  ownProblem,
  openTo,
  ownTargetIn,
  shopsSaid,
  shopKey,
  syncOwnFeedItems,
} from "./ownCharges.ts";
import {
  callsFor,
  type LineReader,
  type LineText,
  ordinaryName,
  roughLines,
  shopInLine,
} from "./readLines.ts";
import { encodePlan } from "./schema.ts";
import { makeSubscriptionOf, type SubscriptionFound } from "./subscriptionOf.ts";

/**
 * A statement of a person's own, for them to pick what they paid for the company. The file, its
 * password and its lines go back to them and are kept nowhere. What stops it is an answer, never
 * an error: an error is written down where others read, and these words quote the statement.
 */

/** Past this it is asked to be shorter: nobody picks from a longer list. */
const MOST = 1000;
/** How often a model reads one person's statements in a day. */
const CALLS_A_DAY = 200;
const ELSE = "Download it as CSV or Excel and choose that.";

const asBoolean = (admitted: ReturnType<AvalonBudget["Service"]["admit"]>) =>
  Effect.map(admitted, ({ allowed }) => allowed);
const stopped = (say: string) => ({ _tag: "problem" as const, say });
/** Why there are no lines to show, or undefined with a statement that can be trusted. */
const problemIn = (
  outcome: Exclude<FileOutcome, { readonly _tag: "asks" }>,
): AvalonEngineOwnLines | undefined => {
  switch (outcome._tag) {
    case "needs_password":
      return { _tag: "password", wrong: false };
    case "wrong_password":
      return { _tag: "password", wrong: true };
    case "unreadable":
      return stopped(outcome.reason);
    case "scanned":
      return stopped(`This file is a scan, so its lines can't be read. ${ELSE}`);
    case "sheet":
      return stopped(`No list of payments was found in this file. ${ELSE}`);
    case "read": {
      const { check, rows } = outcome.statement;
      if (check.status === "off")
        return stopped(`${check.line} Some lines may be read wrong, so none are shown. ${ELSE}`);
      return rows.length > MOST
        ? stopped(`It has more than ${MOST} lines. Choose one for a shorter time.`)
        : undefined;
    }
  }
};

/** What only its person can say, put to them. */
const askOf = (ask: StatementAsk, home: string): AvalonEngineOwnLines => {
  switch (ask.about) {
    case "currency":
      return {
        _tag: "currency",
        first: [...new Set([home, ...ask.seen, ...likelyCurrencies(home)])].filter(
          (code) => code !== AVALON_NO_CURRENCY,
        ),
      };
    case "dates":
      return {
        _tag: "dates",
        text: ask.text,
        days: ask.orders.flatMap((order) => {
          const day = parseDay(ask.text, order);
          return day === undefined ? [] : [{ order, day }];
        }),
      };
    case "way":
      return { _tag: "way", text: ask.text };
  }
};
/** One line's words for the reader, its payee before them where the file has a column for it. */
const lineText = (
  row: Statement["rows"][number],
  { currency, kind }: Pick<Statement, "currency" | "kind">,
): LineText => {
  const whole = [
    { minor: row.amountMinor, digits: currencyDigits(currency) },
    ...(row.foreign === null
      ? []
      : [{ minor: row.foreign.amountMinor, digits: currencyDigits(row.foreign.currency) }]),
  ].flatMap(({ minor, digits }) => (minor % 10 ** digits === 0 ? [`${minor / 10 ** digits}`] : []));
  return {
    text: capText([row.payee ?? "", row.description].join(" ").trim(), 300),
    way: row.direction === "debit" ? "out" : "in",
    payee: row.payee,
    amounts: whole,
    card: kind === "card",
  };
};

export const makeOwnStatement = (deps: {
  readonly engine: SpaceEngine["Service"];
  readonly readLines: LineReader;
  readonly hasRoom: (orgId: AvalonOrgId) => ReturnType<typeof asBoolean>;
}) => {
  /** Who asks and where theirs goes, or why it can't. */
  const placeFor = Effect.fn("SpaceFeeds.statementPlace")(function* (
    people: ReadonlyArray<PersonIdentity>,
    orgId: AvalonOrgId,
    space: string,
  ) {
    const asker = yield* deps.engine.asker(people, orgId);
    const company = yield* asker.store.company(asker.org);
    const target = ownTargetIn(company);
    if (target?.space !== space) return stopped(NOT_HERE.say);
    const no = ownProblem(company, asker.who, target);
    if (no !== undefined) return stopped(no.say);
    if (company.paused.has(space)) return stopped(pausedMessage(target.spaceName));
    return { _tag: "place" as const, asker, target };
  });
  const feedOf = ({ orgId, person }: SpaceAsker, { space }: OwnTarget) =>
    `lines_${shortHash([orgId, person.personId, space].join("\0"), 16)}`;
  /** Where what they pick is kept, for them alone: it is no feed, and nothing turns it on. */
  const ensureFeed = Effect.fn("SpaceFeeds.statementFeed")(function* (
    asker: SpaceAsker,
    target: OwnTarget,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const { space, kind } = target;
    const { personId } = asker.person;
    const plan = yield* encodePlan({ space, kind, address: "statement", fields: [] });
    yield* sql`INSERT INTO avalon_engine_feeds (org_id, feed_id, space, address, plan_json, state,
        created_by, created_at, updated_at, person_id)
      VALUES (${asker.orgId}, ${feedOf(asker, target)}, ${`own:${space}`}, 'statement', ${plan},
        'proposed', ${personId}, ${now}, ${now}, ${personId}) ON CONFLICT DO NOTHING`;
  });
  /** Takes these calls out of the person's day, or says no. */
  const takeCalls = Effect.fn("SpaceFeeds.statementCalls")(function* (
    asker: SpaceAsker,
    target: OwnTarget,
    calls: number,
  ) {
    const sql = yield* SqlClient.SqlClient;
    yield* ensureFeed(asker, target);
    const day = Math.floor((yield* Clock.currentTimeMillis) / DAY_MS);
    const taken = yield* sql`INSERT INTO avalon_engine_feed_reads (org_id, feed_id, day, n)
      VALUES (${asker.orgId}, ${feedOf(asker, target)}, ${day}, ${calls})
      ON CONFLICT DO UPDATE SET n = n + excluded.n WHERE n + excluded.n <= ${CALLS_A_DAY}
      RETURNING n`;
    return taken.length > 0;
  });

  const read = Effect.fn("SpaceFeeds.ownLines")(function* (
    people: ReadonlyArray<PersonIdentity>,
    input: AvalonEngineOwnLinesInput,
  ) {
    const place = yield* placeFor(people, input.orgId, input.space);
    if (place._tag === "problem") return place satisfies AvalonEngineOwnLines;
    const { asker, target } = place;
    const { orgId } = asker;
    const home = yield* homeCurrency(orgId);
    const outcome = yield* readOwnStatement(
      Buffer.from(input.data, "base64"),
      home,
      input.password,
      {
        dates: input.dates,
        currency: input.currency,
        way: input.way === undefined ? undefined : input.way === "paid" ? "debit" : "credit",
      },
    );
    if (outcome._tag === "asks") return askOf(outcome.ask, home);
    const problem = problemIn(outcome);
    if (problem !== undefined || outcome._tag !== "read")
      return problem ?? stopped(`This file can't be read. ${ELSE}`);
    const { balancesDiffer, currency, left } = outcome.statement;
    const rows = outcome.statement.rows.filter((row) => row.amountMinor > 0);
    const texts = rows.map((row) => lineText(row, outcome.statement));
    const calls = callsFor(texts);
    const mayAsk =
      calls === 0 || ((yield* deps.hasRoom(orgId)) && (yield* takeCalls(asker, target, calls)));
    const [oldest] = rows.map((row) => row.date).toSorted();
    const [read] = yield* Effect.all(
      [
        mayAsk ? deps.readLines(texts) : Effect.succeed({ rough: true, lines: roughLines(texts) }),
        // An amount in another currency is told by its day's rate, which the add after this has then.
        oldest === undefined ? Effect.void : readyFor(oldest),
      ],
      { concurrency: "unbounded" },
    );
    const who = read.lines.map((one, at) => ({ ...one, who: ordinaryName(one.who, texts[at]!) }));
    const theirs = rows.map((row, at) => {
      const sign = row.direction === "debit" ? 1 : -1;
      return {
        n: row.index,
        day: row.date,
        shop: who[at]!.who,
        text: texts[at]!.text,
        minor: sign * row.amountMinor,
        ...(who[at]!.own ? { own: true as const } : {}),
        ...(row.foreign === null
          ? {}
          : {
              also: {
                minor: sign * row.foreign.amountMinor,
                currency: row.foreign.currency,
              },
            }),
      };
    });
    const person = asker.person.personId;
    yield* syncOwnFeedItems(orgId, person);
    const { held, counted, facts, maybe, out, near } = yield* countedLines(
      orgId,
      target,
      theirs.map((line) => ({ ...line, person, currency })),
      openTo(asker),
    );
    const titles = yield* asker.store.titles(asker.org, asker.who, [
      ...counted.values(),
      ...maybe.values(),
    ]);
    const said = yield* shopsSaid(orgId, person);
    return {
      _tag: "lines",
      currency,
      ...(read.rough ? { rough: true as const } : {}),
      ...(left === undefined ? {} : { left }),
      ...(balancesDiffer === undefined ? {} : { balancesDiffer }),
      seen: near.map((record) => tokenOf(asker, record)),
      lines: theirs.map((line, at) => {
        const record = counted.get(at) ?? maybe.get(at);
        const like = record === undefined ? undefined : titles.get(record);
        const fact = like === undefined ? undefined : facts.get(maybe.get(at) ?? "");
        const says =
          said.get(shopKey(line.shop)) ??
          (read.rough ? said.get(shopKey(shopInLine(texts[at]!))) : undefined);
        return {
          ...line,
          ...(counted.has(at) ? { counted: true as const } : {}),
          ...(held.has(at) || maybe.has(at) ? { maybe: true as const } : {}),
          ...(fact === undefined ? {} : { near: fact }),
          ...(out.has(at) ? { out: true as const } : {}),
          ...(like === undefined ? {} : { like }),
          ...(says === undefined ? {} : { said: says }),
        };
      }),
    } satisfies AvalonEngineOwnLines;
  });

  const add = Effect.fn("SpaceFeeds.ownLinesAdd")(function* (
    people: ReadonlyArray<PersonIdentity>,
    input: AvalonEngineOwnLinesAddInput,
  ) {
    const place = yield* placeFor(people, input.orgId, input.space);
    if (place._tag === "problem") return place satisfies AvalonEngineOwnLinesAdded;
    const { asker, target } = place;
    const { orgId } = asker;
    const { currency, lines, requestId } = input;
    const person = asker.person.personId;
    const feedId = feedOf(asker, target);
    const sql = yield* SqlClient.SqlClient;
    const idOf = (at: number) => `line_${shortHash([orgId, person, requestId, at].join("\0"), 32)}`;
    const other = checkBillCurrency(target, currency, yield* homeCurrency(orgId));
    if (other !== undefined) return stopped(other);

    yield* ensureFeed(asker, target);
    const locale = yield* textLocale(orgId);
    const says = ({ day, minor, shop }: (typeof lines)[number]) =>
      `${shop}, ${formatAvalonMoney(minor, currency)}, ${avalonDayName(day, locale)}`;
    const subscriptions = yield* makeSubscriptionOf(
      orgId,
      asker.who,
      yield* asker.store.company(asker.org),
      target,
    );
    // They look at the lines, not at which subscription each is for: only a sure one is taken.
    const oneOf = (found: SubscriptionFound) => (found?._tag === "one" ? found.one : undefined);
    const receipts = yield* Effect.forEach(lines, ({ shop, minor, day }) =>
      subscriptions.find({ shop, minor, currency, day, payer: person }),
    );
    const adds = lines.map((line, at): Extract<Cmd, { readonly do: "add" }> => ({
      do: "add",
      kind: target.kind,
      as: `line${at}`,
      with: {
        ...(target.titleField === undefined ? {} : { [target.titleField]: line.shop }),
        ...(target.cur === "@" ? { currency } : {}),
        [target.fromField]: line.shop,
        [target.amountField]: { minor: line.minor, currency },
        [target.dayField]: line.day,
        [target.payerField]: person,
        ...(target.paybackField === undefined
          ? {}
          : { [target.paybackField.name]: target.paybackField.owed }),
        ...subscribedFields(target, oneOf(receipts[at]), true),
      },
    }));
    const now = yield* Clock.currentTimeMillis;
    const known = new Set(input.known);
    // All of them or none, each with the note that lets the person take it out again. What is there
    // is looked at in here: another device can be adding the same lines.
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* syncOwnFeedItems(orgId, person);
        // The answer was lost and the same is asked again.
        const had = yield* sql<{ state: string }>`SELECT state FROM avalon_engine_feed_items
          WHERE org_id = ${orgId} AND feed_id = ${feedId}
            AND item_id IN ${sql.in(lines.map((_, at) => idOf(at)))}`;
        const there = (count: number): AvalonEngineOwnLinesAdded =>
          count > 0
            ? { _tag: "added", count }
            : stopped("These were added and taken out since. Choose the file again.");
        if (had.length > 0) return there(had.filter((one) => one.state === "made").length);
        const all = [
          ...lines.map((line) => ({ ...line, picked: true, turn: line.again === true ? 0 : 2 })),
          ...input.rest.map((line) => ({ ...line, turn: 1 })),
        ];
        const isNew = (record: string) => !known.has(tokenOf(asker, record));
        const { held, counted, maybe, out, near } = yield* countedLines(
          orgId,
          target,
          all.map((line) => ({ ...line, person, currency })),
          openTo(asker),
          (record) => !isNew(record),
        );

        const meanwhile = (places: ReadonlyArray<number>, records: ReadonlyArray<string>) =>
          ({
            _tag: "counted",
            lines: places,
            seen: records.map((record) => tokenOf(asker, record)),
          }) satisfies AvalonEngineOwnLinesAdded;
        // One new record can stand for any line of the statement, and so leave another without one.
        // Picked though something was there, a line still stops at what came since.
        const late = lines.flatMap((line, at) => {
          const record = counted.get(at) ?? maybe.get(at);
          const stops = line.again === true ? record !== undefined && isNew(record) : record;
          return stops || out.has(at) ? [at] : [];
        });
        // A held line can be confirmed, but a newly matching record always needs another look.
        const blocked = lines.flatMap((line, at) => {
          const ids = held.get(at);
          return ids && (line.again !== true || ids.some(isNew)) ? [at] : [];
        });
        if (blocked.length || (late.length > 0 && near.some(isNew)))
          return meanwhile(
            [...new Set([...blocked, ...late])],
            [...new Set([...near, ...held.values().flatMap((ids) => ids)])],
          );
        // Each round settles one more line the Space asks about.
        for (let round = 0; round <= lines.length; round += 1) {
          const outcome = yield* asker.store.act(asker.org, asker.who, {
            requestId: `own-lines:${person}:${requestId}`,
            via: OWN_ROAD,
            outside: OWN_STAMP,
            commands: adds,
          });
          if ("no" in outcome) {
            const line = lines[outcome.step];
            return stopped(
              `Nothing was added. ${line === undefined ? "" : `${says(line)}: `}${outcome.no}`,
            );
          }
          if ("ask" in outcome) {
            const { ask, step } = outcome;
            const had = adds[step];
            const before = had?.notSameAs ?? [];
            // The Space's own rule finds one like it, which the person had in sight or hadn't.
            if (
              had === undefined ||
              ask.some(isNew) ||
              ask.every((record) => before.includes(record))
            )
              return meanwhile([step], ask);
            adds[step] = { ...had, notSameAs: [...new Set([...before, ...ask])] };
            continue;
          }
          // Added before, and the list of them removed since: what is still there is theirs to keep.
          if (outcome.repeat) {
            const ids = outcome.wrote.flatMap((one) =>
              one.as?.startsWith("line") === true ? [one.id] : [],
            );
            return there((yield* asker.store.titles(asker.org, asker.who, ids)).size);
          }
          const made = new Map(outcome.wrote.map((one) => [one.as, one.id]));
          for (const [at, line] of lines.entries())
            yield* sql`INSERT INTO avalon_engine_feed_items (org_id, feed_id, item_id,
                connection_id, message_ref, subject, received_at, state, record_id, next_at,
                done_at, done_by, shop, minor, currency, day)
              VALUES (${orgId}, ${feedId}, ${idOf(at)}, 'statement', 'statement', ${says(line)},
                ${now}, 'made', ${made.get(`line${at}`)!}, ${now}, ${now}, ${person},
                ${line.shop}, ${line.minor}, ${currency}, ${line.day})`;
          return { _tag: "added", count: lines.length } satisfies AvalonEngineOwnLinesAdded;
        }
        return stopped("Nothing was added. Choose the file again.");
      }),
    );
  });
  return { read, add };
};

/** Names a record to the person without saying which it is, as they may not be able to open it. */
const tokenOf = ({ orgId, person }: SpaceAsker, record: string) =>
  shortHash([orgId, person.personId, record].join("\0"), 24);
