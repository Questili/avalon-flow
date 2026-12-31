import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { ServerConfig } from "../../../config.ts";
import { AvalonChatHub } from "../../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../../chat/AvalonChatService.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonDocRenderer } from "../../gendocs/render.ts";
import { handoverHandler, handoverTool } from "../../people/handoverTool.ts";
import {
  spaceCheckTool,
  spaceDoTool,
  spaceImportTool,
  spaceDraftTool,
  spaceEngineHandlers,
  spaceFindTool,
  spaceGuideTool,
  spaceManageAskTool,
  spaceMapTool,
  spacePublishAskTool,
} from "../../spaceEngine/build/tools.ts";
import { spaceTriggerHandlers, spaceTriggerTool } from "../../spaceEngine/triggers/tools.ts";
import { isCountryFirst } from "../../work/companyProfile.ts";
import { askCountryHere } from "../../work/countryAsk.ts";
import * as Money from "../../work/leadMoney.ts";
import { turnEventToolkit } from "../eventIds.ts";
import { resolveLead } from "../LeadMemory.ts";
import { AvalonEventQueue } from "../AvalonEventQueue.ts";
import { AvalonLevelGate } from "../LevelGate.ts";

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

/** What the company keeps and is: its Spaces, its own details and what owners hand over. */
export const AvalonCompanyToolkit = turnEventToolkit(
  Tool.make("company_profile", {
    failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
    failureMode: "return" as const,
    dependencies: [
      McpInvocationContext,
      ThreadManagementService,
      AvalonChatHub,
      AvalonChatRepository,
      AvalonChatService,
      AvalonEventQueue,
      AvalonIdentity,
      AvalonLevelGate,
      AvalonDocRenderer,
      SqlClient.SqlClient,
      FileSystem.FileSystem,
      ServerConfig,
    ],
    description:
      "The company's legal name, address, startedOn (the day it began; when missing, ask once, never guess), tax id, bank details, logo, brand and working week (daysOff, openHours; holidays, the whole list, takes a day they say they're closed), timeZone; rates true adds the newest exchange rates, ratesOn an older day's. set changes the fields given (null clears one): an owner's own typed ask in their chat with you applies at once (changed), except bank details and tax ids; otherwise one card shows an owner the change and nothing changes until they tap Confirm. logo: the name of a PNG, JPEG or SVG they sent here. brand, the documents' look: primaryColor, secondaryColor (#RRGGBB), font, footer line. Confidential: never in a delegated task's brief, a pull request or a chat others read.",
    parameters: Money.ProfileInput,
    success: Money.ProfileResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  handoverTool,
  spaceMapTool,
  spaceGuideTool,
  spaceDraftTool,
  spaceCheckTool,
  spacePublishAskTool,
  spaceManageAskTool,
  spaceFindTool,
  spaceDoTool,
  spaceImportTool,
  spaceTriggerTool,
);

const isAvalonChatError = Schema.is(AvalonChatError);
/** A refusal that needs the company's country first puts that card to an owner who asked directly. */
const askCountry = Effect.flatMap(McpInvocationContext, (scope) =>
  Effect.flatMap(resolveLead(scope), askCountryHere),
).pipe(Effect.ignore);
const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      const error = Option.getOrUndefined(Cause.findErrorOption(cause));
      if (!Cause.hasDies(cause) && !Cause.hasInterrupts(cause) && isAvalonChatError(error))
        return isCountryFirst(error)
          ? askCountry.pipe(Effect.andThen(Effect.fail(error)))
          : Effect.fail(error);
      return Effect.logWarning("Avalon company tool failed", cause).pipe(
        Effect.andThen(
          Effect.fail(
            new AvalonChatError({
              reason: "unavailable",
              message: "The company's details are unavailable right now.",
            }),
          ),
        ),
      );
    }),
  );

export const handlers = McpToolAccess.toLayer(AvalonCompanyToolkit, {
  company_profile: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonCompanyToolkit.profile")(function* (input) {
      return yield* Money.profile(yield* McpInvocationContext, input);
    }, failure),
  ),
  handover: handoverHandler,
  ...spaceEngineHandlers,
  ...spaceTriggerHandlers,
});
