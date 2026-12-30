import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import * as Bills from "../leadBills.ts";
import { AvalonBillToolkit } from "./billTools.ts";

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({ reason: "unavailable", message: "Bills are unavailable right now." });

// Avalon's service checks the persisted lead and wake-up, rather than T3 thread-control grants.
export const handlers = McpToolAccess.toLayer(AvalonBillToolkit, {
  bills_add: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonBillToolkit.add")(function* (input) {
      return yield* Bills.add(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  bill_recut: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonBillToolkit.recut")(function* (input) {
      return yield* Bills.recut(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  bill_set: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonBillToolkit.set")(function* (input) {
      return yield* Bills.set(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  bills_list: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonBillToolkit.listBills")(function* (input) {
      return yield* Bills.listBills(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  bill_cut: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonBillToolkit.cut")(function* (input) {
      return yield* Bills.cut(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  bill_read: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonBillToolkit.read")(function* (input) {
      return yield* Bills.read(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});
