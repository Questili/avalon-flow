import {
  AvalonChatError,
  AvalonStatementPasswordCard,
  type AvalonStatementApplyInput,
  type AvalonStatementForgetAccountInput,
  type AvalonStatementForgetPasswordInput,
  type AvalonStatementPasswordsInput,
  type AvalonStatementRowsInput,
  type AvalonStatementSelectInput,
  type AvalonStatementRereadInput,
  type AvalonStatementUndoInput,
  type AvalonStatementUnlockInput,
  type AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { homeCurrency } from "./companyProfile.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { asViewer, ownerAtSave, theOwner } from "./ownerWork.ts";
import { workFailure } from "./recordRows.ts";
import {
  applyStatement,
  selectRows,
  statementRows,
  undoStatement,
} from "./statements/statementApply.ts";
import { isReading, readingOf, readStored, settleOutcome } from "./statements/statementReading.ts";
import {
  askPassword,
  attachmentBytes,
  forgetAccount as forgetKeptAccount,
  forgetPassword as forgetKept,
  keepPassword,
  keptAccounts,
  passwordLabel,
  readWith,
  reviewOf,
  statementRow,
  updateCard,
} from "./statements/statementReview.ts";
import { clearTries, spentUntil, takeTry, waitLine } from "./statements/passwordBudget.ts";
import { settledLine, tellLead } from "./statements/statementWake.ts";

/**
 * What only the owner does with a statement, from its cards: open a locked one with its
 * password, confirm the review, undo it, and forget a kept password.
 */

const notFound = new AvalonChatError({ reason: "not_found", message: "No such statement." });
const decodePasswordCard = Schema.decodeUnknownOption(AvalonStatementPasswordCard);

const passwordCard = Effect.fn("AvalonStatements.passwordCard")(function* (
  orgId: AvalonStatementUnlockInput["orgId"],
  widgetId: string | null,
) {
  if (widgetId === null) return undefined;
  const repo = yield* AvalonChatRepository;
  const found = yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(widgetId) });
  return Option.isNone(found)
    ? undefined
    : Option.getOrUndefined(decodePasswordCard(found.value.state));
});

/**
 * Opens a locked statement with the owner's password: used for this read, then forgotten unless
 * they asked Avalon to keep it for the account. Its review card follows, or its pages wait for the
 * lead, which hears the outcome as the owner's tap.
 */
export const unlock = Effect.fn("AvalonStatements.unlock")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementUnlockInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const stored = yield* statementRow(input.orgId, input.statementId);
  if (stored === undefined) return yield* notFound;
  if (stored.status === "read" || isReading(stored)) return { status: "opened" as const };
  if (stored.status !== "needs_password")
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "This statement isn't locked.",
    });
  const card = yield* passwordCard(input.orgId, stored.passwordWidgetId);
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const setCard = (state: AvalonStatementPasswordCard, closed: boolean) =>
    stored.passwordWidgetId === null
      ? Effect.void
      : updateCard(input.orgId, stored.passwordWidgetId, state, closed);
  const base: AvalonStatementPasswordCard = card ?? {
    text: "",
    statementId: input.statementId,
    fileName: stored.fileName,
    status: "locked",
  };
  const bytes = yield* attachmentBytes(stored.attachmentId);
  const file = { statementId: input.statementId, chatId: stored.chatId, bytes };
  // Taken before the file is opened, so tries at once can't all get through.
  const waiting = yield* takeTry(
    input.orgId,
    "card",
    file,
    now,
    ownerAtSave(person, (yield* AvalonIdentity).owner),
  );
  // Out of tries, the card stays open for the right password once the wait is over.
  const spent = (refillAt: number) =>
    waitLine(input.orgId, refillAt).pipe(
      Effect.flatMap((detail) =>
        asViewer(person, setCard({ ...base, status: "locked", detail }, false)),
      ),
      Effect.as({ status: "limit" as const }),
    );
  if (waiting !== undefined) return yield* spent(waiting);
  const outcome = yield* readWith(bytes, yield* homeCurrency(input.orgId), input.password);
  if (outcome._tag === "wrong_password" || outcome._tag === "needs_password") {
    const last = yield* spentUntil(input.orgId, "card", file, now);
    if (last !== undefined) return yield* spent(last);
    yield* asViewer(person, setCard({ ...base, status: "wrong" }, false));
    return { status: "wrong" as const };
  }
  yield* asViewer(person, clearTries(input.orgId, file));
  if (outcome._tag === "unreadable") {
    yield* asViewer(
      person,
      Effect.gen(function* () {
        yield* sql`UPDATE avalon_bank_statements SET status = 'unreadable', reason = ${outcome.reason}
          WHERE org_id = ${input.orgId} AND statement_id = ${input.statementId}`;
        yield* setCard({ ...base, status: "unreadable", detail: outcome.reason }, true);
      }),
    );
    return { status: "unreadable" as const };
  }
  const facts =
    outcome._tag === "read"
      ? outcome.statement
      : outcome._tag === "pages"
        ? outcome.facts
        : { bank: null, account: null, kind: "account" as const };
  const settled = yield* asViewer(
    person,
    Effect.gen(function* () {
      const settled = yield* settleOutcome({
        orgId: input.orgId,
        statementId: input.statementId,
        agentId: stored.agentId,
        chatId: stored.chatId,
        now,
        outcome,
      });
      yield* setCard(
        {
          ...base,
          status: "opened",
          ...(input.remember ? { remembered: passwordLabel(facts) } : {}),
        },
        true,
      );
      if (input.remember) yield* keepPassword(input.orgId, facts, input.password, now);
      return settled;
    }),
  );
  if (stored.passwordWidgetId !== null)
    yield* tell({
      orgId: input.orgId,
      statementId: input.statementId,
      widgetId: stored.passwordWidgetId,
      tap: "unlock",
      outcome: settledLine(settled),
    });
  return { status: "opened" as const };
}, workFailure);

/** The lead hears of a card action; the action itself already stands, whatever happens here. */
const tell = Effect.fn("AvalonStatements.tell")(
  function* (input: Parameters<typeof tellLead>[0]) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(tellLead(input));
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't tell the lead about a statement card action", { cause }),
  ),
);

/**
 * Reads a statement's stored file again, after a reader fix or to take in rows a read missed:
 * with the password kept for its account, else a fresh password card. Rows it already recorded
 * show as recorded; the rest are offered on a fresh card, or wait for the lead to read the pages.
 */
export const rereadStatement = Effect.fn("AvalonStatements.reread")(function* (
  person: PersonIdentity,
  statementId: string,
) {
  const { orgId } = person;
  const stored = yield* statementRow(orgId, statementId);
  if (stored === undefined) return yield* notFound;
  const outcome = yield* readStored(orgId, stored.attachmentId);
  const now = yield* Clock.currentTimeMillis;
  if (outcome._tag === "needs_password" || outcome._tag === "wrong_password") {
    // Read again asks on a fresh card; the file's wrong tries stand, there and from the chat.
    yield* asViewer(
      person,
      Effect.gen(function* () {
        const widgetId = yield* askPassword({
          orgId,
          statementId,
          agentId: stored.agentId,
          chatId: stored.chatId,
          fileName: stored.fileName,
        });
        const card = yield* passwordCard(orgId, widgetId);
        const wait = yield* spentUntil(
          orgId,
          "card",
          {
            statementId,
            chatId: stored.chatId,
            bytes: yield* attachmentBytes(stored.attachmentId),
          },
          now,
        );
        const detail = wait === undefined ? undefined : yield* waitLine(orgId, wait);
        if (card !== undefined && card.status === "locked" && card.detail !== detail) {
          const { detail: _detail, ...rest } = card;
          yield* updateCard(
            orgId,
            widgetId,
            detail === undefined ? rest : { ...rest, detail },
            false,
          );
        }
      }),
    );
    return { status: "needs_password" as const, stored, settled: undefined };
  }
  if (outcome._tag === "unreadable")
    return { status: "unreadable" as const, reason: outcome.reason, stored, settled: undefined };
  const write = settleOutcome({
    orgId,
    statementId,
    agentId: stored.agentId,
    chatId: stored.chatId,
    now,
    ...(stored.account === null ? {} : { account: stored.account }),
    outcome,
  });
  const settled = yield* asViewer(person, write);
  return {
    status: settled._tag === "card" ? ("read" as const) : ("reading" as const),
    stored: (yield* statementRow(orgId, statementId)) ?? stored,
    settled,
  };
});

/**
 * What the lead hears of a read again: on the statement's card, the fresh one when this read made
 * it, or in its chat when it has none, so the lead is told whichever way it ended.
 */
export const rereadTap = (
  done: Effect.Success<ReturnType<typeof rereadStatement>>,
  orgId: AvalonStatementRereadInput["orgId"],
) =>
  done.settled === undefined
    ? undefined
    : {
        orgId,
        statementId: done.stored.statementId,
        widgetId: done.stored.reviewWidgetId ?? done.stored.passwordWidgetId,
        tap: "read_again" as const,
        outcome: settledLine(done.settled),
      };

/** Where a statement stands, in counts only: never its rows, file name or account. */
export const standingOf = Effect.fn("AvalonStatements.standing")(function* (
  orgId: AvalonStatementRereadInput["orgId"],
  statementId: string,
) {
  const stored = yield* statementRow(orgId, statementId);
  if (stored === undefined) return yield* notFound;
  const sql = yield* SqlClient.SqlClient;
  const [held] = yield* sql<{ n: number }>`SELECT COUNT(DISTINCT row_index) AS n
    FROM avalon_bank_statement_entries WHERE org_id = ${orgId} AND statement_id = ${statementId}`;
  const review = stored.reviewJson === null ? undefined : reviewOf(stored.reviewJson);
  const reading = readingOf(stored);
  const groups = review === undefined ? [] : [...review.matches.values()];
  const count = (name: string) => groups.filter((one) => one.group === name).length;
  const balance =
    review?.statement.check.status === "adds_up"
      ? review.statement.openingMinor === null
        ? "adds up after the first balance"
        : "adds up"
      : review?.statement.check.status === "off"
        ? "doesn't check out"
        : "unchecked";
  return reading !== undefined && isReading(stored)
    ? `Waiting on its agent to read ${reading.total} pages (${reading.read} given so far).`
    : stored.status === "needs_password"
      ? "Locked: its password card waits in the chat."
      : review === undefined
        ? `Not read (${stored.status}).`
        : [
            `${review.statement.rows.length} rows, ${balance}.`,
            `On its card: ${count("matched")} matched, ${count("choose")} to choose, ${count("unmatched")} unmatched, ${review.statement.rows.length - groups.length} already recorded.`,
            `${stored.appliedAt === null ? "Not confirmed" : "Confirmed"}; ${held?.n ?? 0} rows recorded from it.`,
          ].join(" ");
});

export const reread = Effect.fn("AvalonStatements.rereadRpc")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementRereadInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const done = yield* rereadStatement(person, input.statementId);
  const tap = rereadTap(done, input.orgId);
  if (tap !== undefined) yield* tell(tap);
  return { status: done.status };
}, workFailure);

/** Forgets the password kept for this statement's account; the next locked one asks again. */
export const forgetPassword = Effect.fn("AvalonStatements.forget")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementForgetPasswordInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const stored = yield* statementRow(input.orgId, input.statementId);
  const review =
    stored?.reviewJson === null || stored === undefined ? undefined : reviewOf(stored.reviewJson);
  if (stored === undefined || review === undefined) return yield* notFound;
  yield* asViewer(person, forgetKept(input.orgId, review.statement));
  const card = yield* passwordCard(input.orgId, stored.passwordWidgetId);
  if (card !== undefined && stored.passwordWidgetId !== null) {
    const { remembered: _remembered, ...rest } = card;
    yield* asViewer(person, updateCard(input.orgId, stored.passwordWidgetId, rest, true));
  }
  return { status: "opened" as const };
}, workFailure);

export const select = Effect.fn("AvalonStatements.selectRpc")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementSelectInput,
) {
  const person = yield* theOwner(people, input.orgId);
  return yield* selectRows({ ...input, personId: person.personId });
}, workFailure);

export const rows = Effect.fn("AvalonStatements.rowsRpc")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementRowsInput,
) {
  const person = yield* theOwner(people, input.orgId);
  return yield* statementRows({ ...input, personId: person.personId });
}, workFailure);

export const passwords = Effect.fn("AvalonStatements.passwordsRpc")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementPasswordsInput,
) {
  const person = yield* theOwner(people, input.orgId);
  return yield* asViewer(person, keptAccounts(input.orgId));
}, workFailure);

/** Forgets one kept account's password from the list, outside any statement's card. */
export const forgetAccount = Effect.fn("AvalonStatements.forgetAccountRpc")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementForgetAccountInput,
) {
  const person = yield* theOwner(people, input.orgId);
  yield* asViewer(person, forgetKeptAccount(input.orgId, input.account));
  return yield* asViewer(person, keptAccounts(input.orgId));
}, workFailure);

export const apply = Effect.fn("AvalonStatements.applyRpc")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementApplyInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const { card, leadResult } = yield* applyStatement({
    ...input,
    personId: person.personId,
    now: yield* Clock.currentTimeMillis,
  });
  yield* tellOutcome(input, person.personId, "confirm", leadResult);
  return { card };
}, workFailure);

const tellOutcome = Effect.fn("AvalonStatements.tellOutcome")(function* (
  input: { readonly orgId: AvalonStatementUndoInput["orgId"]; readonly statementId: string },
  personId: AvalonPersonId,
  tap: "confirm" | "undo",
  result: ReadonlyArray<string>,
) {
  const stored = yield* statementRow(input.orgId, input.statementId);
  if (stored?.reviewWidgetId == null) return;
  yield* tell({
    orgId: input.orgId,
    statementId: input.statementId,
    widgetId: stored.reviewWidgetId,
    personId,
    tap,
    outcome: result.join(" "),
  });
});

export const undo = Effect.fn("AvalonStatements.undoRpc")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonStatementUndoInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const result = yield* undoStatement({
    ...input,
    personId: person.personId,
    now: yield* Clock.currentTimeMillis,
  });
  yield* tellOutcome(input, person.personId, "undo", result.card.result ?? []);
  return result;
}, workFailure);
