import { registerLeadToolkit } from "../../mcp/registerToolkit.ts";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonFiles } from "../../files/AvalonFiles.ts";
import { storedWebFileFinder, storedWebMemoryReader } from "../OutsideContent.ts";
import * as Memory from "../../memory/Memory.ts";
import { AvalonMemoryChanges } from "../../memory/MemoryChanges.ts";
import { WebPageInput, WebPageResult, webPage } from "../../sales/read.ts";
import { WEB_PAGE_DESCRIPTION } from "../../sales/text.ts";
import * as WebPages from "../../sales/webPage.ts";

// tools/list runs this before handler services are provided; the Avalon MCP endpoint provides `AvalonIdentity`.
const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, AvalonIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});
const shared = {
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [McpInvocationContext, AvalonIdentity, SqlClient.SqlClient],
};

/** One public page, read for whoever the turn works for. */
export const AvalonWebPageToolkit = Toolkit.make(
  Tool.make("web_page", {
    ...shared,
    dependencies: [...shared.dependencies, WebPages.AvalonWebPages],
    description: WEB_PAGE_DESCRIPTION,
    parameters: WebPageInput,
    success: WebPageResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({
        reason: "unavailable",
        message: "Avalon Flow couldn't do that right now.",
      });

// Avalon's services check the persisted lead and wake-up, rather than T3 thread-control grants.
const handlers = McpToolAccess.toLayer(
  AvalonWebPageToolkit,
  Effect.gen(function* () {
    const memory = yield* Effect.serviceOption(Memory.Memory);
    const memoryChanges = yield* Effect.serviceOption(AvalonMemoryChanges);
    const files = yield* Effect.serviceOption(AvalonFiles);
    const fileFinder = Option.isSome(files)
      ? { findWebAddress: files.value.findWebAddress }
      : undefined;
    const memoryReader =
      Option.isSome(memoryChanges) && memoryChanges.value.currentItems !== undefined
        ? { currentItems: memoryChanges.value.currentItems }
        : undefined;
    const withStoredSources = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
      let next = effect.pipe(
        Effect.provideService(storedWebFileFinder, fileFinder),
        Effect.provideService(storedWebMemoryReader, memoryReader),
      );
      if (Option.isSome(memory)) next = Effect.provideService(next, Memory.Memory, memory.value);
      return next;
    };
    return {
      web_page: McpToolAccess.reads(
        Effect.fn("AvalonWebPageToolkit.webPage")(function* (input) {
          return yield* webPage(yield* McpInvocationContext, input).pipe(withStoredSources);
        }, Effect.mapError(failure)),
      ),
    };
  }),
);

export const registration = registerLeadToolkit(AvalonWebPageToolkit, handlers).pipe(
  Layer.provide(WebPages.layer),
);
