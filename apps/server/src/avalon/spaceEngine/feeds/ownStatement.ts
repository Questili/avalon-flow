import {
  AVALON_NO_CURRENCY,
  type AvalonEngineOwnLines,
  type AvalonEngineOwnLinesAdded,
  type AvalonEngineOwnLinesAddInput,
  type AvalonEngineOwnLinesInput,
  AvalonOrgId,
  avalonDayName,
  formatAvalonMoney,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { checkBillCurrency, pausedMessage } from "../../bills/spaceTarget.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { DAY_MS } from "../../durations.ts";
import type { AvalonBudget } from "../../lead/AvalonBudget.ts";
import { shortHash } from "../../shortHash.ts";
import { capText } from "../../text.ts";
import { homeCurrency, textLocale } from "../../work/companyProfile.ts";
import type { FileOutcome } from "../../work/statements/statementFiles.ts";
import { readStatementIsolated } from "../../work/statements/statementReader.ts";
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
} from "./ownCharges.ts";
import { callsFor, type LineReader } from "./readLines.ts";
import { encodePlan } from "./schema.ts";

/**
 * A statement of a person's own, for them to pick what they paid for the company. The file, its
 * password and its lines go back to them and are kept nowhere. What stops it is an answer, never
 * an error: an error is written down where others read, and these words quote the statement.
 */

/** Past this it is asked to be shorter: nobody picks from a longer list. */
const MOST = 1000;
/** How often a model reads one person's statements in a day. */
const CALLS_A_DAY = 200;
const AI_FULL = "Today's limit for AI is nearly used up. Try again once there is room.";
const DAY_FULL = "That is all the statements that can be read for you today. Try again tomorrow.";
const NO_READER = "No model could read it just now. Try again in a while.";
const ELSE = "Download it as CSV or Excel and choose that.";
const IS_STATEMENT = /^lines_/u;
/** What was picked from a person's statements is kept beside their senders, and read by nothing. */
export const isStatementFeed = (feedId: string) => IS_STATEMENT.test(feedId);

const asBoolean = (admitted: ReturnType<AvalonBudget["Service"]["admit"]>) =>
  Effect.map(admitted, ({ allowed }) => allowed);
const stopped = (say: string) => ({ _tag: "problem" as const, say });
/** Why there are no lines to show, or undefined with a statement that can be trusted. */
const problemIn = (outcome: FileOutcome): AvalonEngineOwnLines | undefined => {
  switch (outcome._tag) {
    case "needs_password":
      return { _tag: "password", wrong: false };
    case "wrong_password":
      return { _tag: "password", wrong: true };
    case "unreadable":
      return stopped(outcome.reason);
    case "scanned":
      return stopped(`This file is a scan, so its lines can't be read. ${ELSE}`);
    case "pages":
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
    const outcome = yield* readStatementIsolated(
      Buffer.from(input.data, "base64"),
      home,
      input.password,
    );
    const problem = problemIn(outcome);
    if (problem !== undefined || outcome._tag !== "read")
      return problem ?? stopped(`This file can't be read. ${ELSE}`);
    const { check, currency, currencyChoice } = outcome.statement;
    const rows = outcome.statement.rows.filter((row) => row.amountMinor > 0);
    const texts = rows.map(({ description, direction }) => ({
      text: capText(description, 300),
      way: direction === "debit" ? ("out" as const) : ("in" as const),
    }));
    if (rows.length > 0) {
      if (!(yield* deps.hasRoom(orgId))) return stopped(AI_FULL);
      if (!(yield* takeCalls(asker, target, callsFor(texts)))) return stopped(DAY_FULL);
    }
    const who = rows.length === 0 ? [] : yield* deps.readLines(texts);
    if (who === undefined) return stopped(NO_READER);
    const theirs = rows.flatMap((row, at) => {
      if (who[at]!.own) return [];
      const sign = row.direction === "debit" ? 1 : -1;
      return [
        {
          n: row.index,
          day: row.date,
          shop: who[at]!.who,
          text: texts[at]!.text,
          minor: sign * row.amountMinor,
          ...(row.foreign === null
            ? {}
            : {
                also: {
                  minor: sign * row.foreign.amountMinor,
                  currency: row.foreign.currency,
                },
              }),
        },
      ];
    });
    const person = asker.person.personId;
    const counted = yield* countedLines(
      orgId,
      target,
      theirs.map((line) => ({ ...line, person, currency })),
      openTo(asker),
    );
    const titles = yield* asker.store.titles(asker.org, asker.who, [...counted.values()]);
    const said = yield* shopsSaid(orgId, person);
    return {
      _tag: "lines",
      currency,
      ...(currencyChoice === undefined
        ? {}
        : { currencies: currencyChoice.filter((code) => code !== AVALON_NO_CURRENCY) }),
      check: check.line,
      left: rows.length - theirs.length,
      lines: theirs.map((line, at) => {
        const record = counted.get(at);
        const like = record === undefined ? undefined : titles.get(record);
        const says = said.get(shopKey(line.shop));
        return {
          ...line,
          ...(record === undefined ? {} : { counted: tokenOf(asker, record) }),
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
    // The answer was lost and the same is asked again.
    const [had] = yield* sql`SELECT 1 FROM avalon_engine_feed_items WHERE org_id = ${orgId}
      AND feed_id = ${feedId} AND item_id = ${idOf(0)}`;
    if (had !== undefined) return { _tag: "added", count: lines.length } as const;
    const other = checkBillCurrency(target, currency, yield* homeCurrency(orgId));
    if (other !== undefined) return stopped(other);

    const known = new Set(input.known);
    const fresh = lines.flatMap((line, at) => (line.again === true ? [] : [{ ...line, at }]));
    const counted = yield* countedLines(
      orgId,
      target,
      fresh.map((line) => ({ ...line, person, currency })),
      openTo(asker),
      (record) => known.has(tokenOf(asker, record)),
    );
    const meanwhile = (places: ReadonlyArray<number>) =>
      ({ _tag: "counted", lines: places }) satisfies AvalonEngineOwnLinesAdded;
    if (counted.size > 0) return meanwhile([...counted.keys()].map((at) => fresh[at]!.at));

    yield* ensureFeed(asker, target);
    const locale = yield* textLocale(orgId);
    const says = ({ day, minor, shop }: (typeof lines)[number]) =>
      `${shop}, ${formatAvalonMoney(minor, currency)}, ${avalonDayName(day, locale)}`;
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
      },
    }));
    const now = yield* Clock.currentTimeMillis;
    // All of them or none, each with the note that lets the person take it out again.
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        for (;;) {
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
            // The Space's own rule finds one like it, which the person has or hasn't looked at.
            if (had === undefined || lines[step]?.again !== true || had.notSameAs !== undefined)
              return meanwhile([step]);
            adds[step] = { ...had, notSameAs: ask };
            continue;
          }
          const made = new Map(outcome.wrote.map((one) => [one.as, one.id]));
          for (const [at, line] of lines.entries())
            yield* sql`INSERT INTO avalon_engine_feed_items (org_id, feed_id, item_id,
                connection_id, message_ref, subject, received_at, state, record_id, next_at,
                done_at, done_by, shop, minor, currency)
              VALUES (${orgId}, ${feedId}, ${idOf(at)}, 'statement', 'statement', ${says(line)},
                ${now}, 'made', ${made.get(`line${at}`)!}, ${now}, ${now}, ${person},
                ${line.shop}, ${line.minor}, ${currency})`;
          return { _tag: "added", count: lines.length } satisfies AvalonEngineOwnLinesAdded;
        }
      }),
    );
  });
  return { read, add };
};

/** Names a record to the person without saying which it is, as they may not be able to open it. */
const tokenOf = ({ orgId, person }: SpaceAsker, record: string) =>
  shortHash([orgId, person.personId, record].join("\0"), 24);
