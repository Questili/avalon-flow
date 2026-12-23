import {
  AvalonChatError,
  AvalonDay,
  AvalonNumbersListResult,
  AvalonNumbersRecordResult,
  AvalonNumbersValuesResult,
  AvalonNumberSource,
  AvalonNumberValueInput,
  AvalonRecordKey,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { typedName } from "../work/nameMatch.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Tool } from "effect/ai";
import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { encoded } from "../lead/quote.ts";
import { AvalonToolText } from "../work/leadSchemas.ts";
import { leadTool } from "../work/leadWork.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as Numbers from "./AvalonNumbers.ts";

const shared = {
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext,
    AvalonIdentity,
    SqlClient.SqlClient,
    ThreadManagementService,
  ],
};

const NumberRecordInput = Schema.Struct({
  values: Schema.Array(
    Schema.Struct({
      ...AvalonNumberValueInput.fields,
      value: AvalonNumberValueInput.fields.value.annotate({
        description: "A plain number: 4210, not 4,210.",
      }),
      number: AvalonToolText(80, "Its key (G-1) or name."),
      source: AvalonNumberSource,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
const isKey = Schema.is(AvalonRecordKey);

const NumbersReadInput = Schema.Struct({
  numbers: Schema.optional(Schema.Array(AvalonRecordKey).check(Schema.isMaxLength(50))),
  from: Schema.optional(AvalonDay),
  to: Schema.optional(AvalonDay),
});
const sensitive = Schema.Literal(true);
const NumbersReadResult = Schema.Union([
  Schema.Struct({ ...AvalonNumbersListResult.fields, sensitive }),
  Schema.Struct({ history: Schema.Array(AvalonNumbersValuesResult), sensitive }),
]);

export const numberRecordTool = Tool.make("number_record", {
  ...shared,
  description:
    "Record values of this company's watched numbers. Each value names its number, the value, the day it is as of, and where it came from. A newer value for the same day is the one shown; both are kept. In a chat others read, only numbers they all see.",
  parameters: NumberRecordInput,
  success: AvalonNumbersRecordResult,
});

export const numbersReadTool = Tool.make("numbers_read", {
  ...shared,
  description:
    "Read this company's watched numbers: each one's latest value, unit, bound and the day it is as of; or, with from and to, the recorded values of the numbers named between those days. In a chat others read, only numbers they all see: company money figures are left out, so say so. Read-only.",
  parameters: NumbersReadInput,
  success: NumbersReadResult,
});

export const recordWatched = leadTool(
  "AvalonNumbers.mcp.record",
  Effect.fnUntraced(function* (lead, { values }: typeof NumberRecordInput.Type) {
    // A number named rather than keyed is found among the watched ones; else it isn't one yet.
    const named = values.some(({ number }) => !isKey(number))
      ? (yield* Numbers.list(lead)).numbers
      : [];
    const keyed = [];
    for (const value of values) {
      const wanted = typedName(value.number);
      const key = isKey(value.number)
        ? value.number
        : named.find((number) => typedName(number.name) === wanted)?.key;
      if (key === undefined)
        return yield* new AvalonChatError({
          reason: "not_found",
          message: `${encoded(value.number)} isn't a watched number yet: propose it with numbers_watch.`,
        });
      keyed.push({ ...value, number: key });
    }
    return yield* Numbers.record(lead, keyed);
  }),
);

export const readWatched = leadTool(
  "AvalonNumbers.mcp.read",
  Effect.fnUntraced(function* (lead, { numbers: keys, from, to }: typeof NumbersReadInput.Type) {
    if (from === undefined && to === undefined)
      return { ...(yield* Numbers.list(lead, keys)), sensitive: true as const };
    if (from === undefined || to === undefined || keys === undefined || keys.length === 0)
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "For recorded values, give the number keys and both days.",
      });
    const history = yield* Effect.forEach([...new Set(keys)], (key) =>
      Numbers.values(lead, key, from, to),
    );
    return { history, sensitive: true as const };
  }),
);

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." });

export const numbersHandlers = {
  number_record: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonNumbers.mcp.number_record")(function* (input: typeof NumberRecordInput.Type) {
      return yield* recordWatched(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  numbers_read: McpToolAccess.reads(
    Effect.fn("AvalonNumbers.mcp.numbers_read")(function* (input: typeof NumbersReadInput.Type) {
      return yield* readWatched(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
};
