import { registerLeadToolkit } from "../mcp/registerToolkit.ts";
import { AvalonChatError, OrchestratorMcpFailure } from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonFiles } from "../files/AvalonFiles.ts";
import { storedWebFileFinder, storedWebMemoryReader } from "../lead/OutsideContent.ts";
import * as Memory from "../memory/Memory.ts";
import { AvalonMemoryChanges } from "../memory/MemoryChanges.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { PipelineInput, PipelineResult, pipelineRead } from "./pipeline.ts";
import { WebPageInput, WebPageResult, webPage } from "./read.ts";
import { PIPELINE_READ_DESCRIPTION, WEB_PAGE_DESCRIPTION } from "./text.ts";
import * as WebPages from "./webPage.ts";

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
  dependencies: [McpInvocationContext, AvalonIdentity, AvalonRecords, SqlClient.SqlClient],
};

/** The sales seat's tools: the pipeline as the turn's people see it, and one public page. */
export const AvalonSalesToolkit = Toolkit.make(
  Tool.make("pipeline_read", {
    ...shared,
    description: PIPELINE_READ_DESCRIPTION,
    parameters: PipelineInput,
    success: PipelineResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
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
  AvalonSalesToolkit,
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
      pipeline_read: McpToolAccess.reads(
        Effect.fn("AvalonSalesToolkit.pipeline")(function* (input) {
          return yield* pipelineRead(yield* McpInvocationContext, input);
        }, Effect.mapError(failure)),
      ),
      web_page: McpToolAccess.reads(
        Effect.fn("AvalonSalesToolkit.webPage")(function* (input) {
          return yield* webPage(yield* McpInvocationContext, input).pipe(withStoredSources);
        }, Effect.mapError(failure)),
      ),
    };
  }),
);

export const registration = registerLeadToolkit(AvalonSalesToolkit, handlers).pipe(
  Layer.provide(WebPages.layer),
);
