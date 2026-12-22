import { registerLeadToolkit } from "../../mcp/registerToolkit.ts";
import { KinChatError, OrchestratorMcpFailure } from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { KinFiles } from "../../files/KinFiles.ts";
import { storedWebFileFinder, storedWebMemoryReader } from "../OutsideContent.ts";
import * as Memory from "../../memory/Memory.ts";
import { KinMemoryChanges } from "../../memory/MemoryChanges.ts";
import { WebPageInput, WebPageResult, webPage } from "../../sales/read.ts";
import { WEB_PAGE_DESCRIPTION } from "../../sales/text.ts";
import * as WebPages from "../../sales/webPage.ts";

// tools/list runs this before handler services are provided; the Kin MCP endpoint provides `KinIdentity`.
const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, KinIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});
const shared = {
  failure: Schema.Union([KinChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [McpInvocationContext, KinIdentity, SqlClient.SqlClient],
};

/** One public page, read for whoever the turn works for. */
export const KinWebPageToolkit = Toolkit.make(
  Tool.make("web_page", {
    ...shared,
    dependencies: [...shared.dependencies, WebPages.KinWebPages],
    description: WEB_PAGE_DESCRIPTION,
    parameters: WebPageInput,
    success: WebPageResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);

const isKinChatError = Schema.is(KinChatError);
const failure = (error: unknown) =>
  isKinChatError(error)
    ? error
    : new KinChatError({
        reason: "unavailable",
        message: "Avalon Flow couldn't do that right now.",
      });

// Kin's services check the persisted lead and wake-up, rather than T3 thread-control grants.
const handlers = McpToolAccess.toLayer(
  KinWebPageToolkit,
  Effect.gen(function* () {
    const memory = yield* Effect.serviceOption(Memory.Memory);
    const memoryChanges = yield* Effect.serviceOption(KinMemoryChanges);
    const files = yield* Effect.serviceOption(KinFiles);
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
        Effect.fn("KinWebPageToolkit.webPage")(function* (input) {
          return yield* webPage(yield* McpInvocationContext, input).pipe(withStoredSources);
        }, Effect.mapError(failure)),
      ),
    };
  }),
);

export const registration = registerLeadToolkit(KinWebPageToolkit, handlers).pipe(
  Layer.provide(WebPages.layer),
);
