import { AvalonChatError, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool } from "effect/ai";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { ServerConfig } from "../../../config.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonDocRenderer } from "../../gendocs/render.ts";
import { ownerLevelAsked } from "../../people/AvalonAccess.ts";
import { handoverHandler, handoverTool } from "../../people/handoverTool.ts";
import {
  spaceCheckTool,
  spaceDoTool,
  spaceDraftTool,
  spaceEngineHandlers,
  spaceFindTool,
  spaceGuideTool,
  spaceManageAskTool,
  spaceMapTool,
  spacePublishAskTool,
} from "../../spaceEngine/build/tools.ts";
import { spaceTriggerHandlers, spaceTriggerTool } from "../../spaceEngine/triggers/tools.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { isCountryFirst } from "../../work/companyProfile.ts";
import { postCountryAskIn } from "../../work/countryAsk.ts";
import * as Money from "../../work/leadMoney.ts";
import { turnAsker, turnChat } from "../Audience.ts";
import { turnEventToolkit } from "../eventIds.ts";
import { resolveLead } from "../LeadMemory.ts";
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
      AvalonIdentity,
      AvalonLevelGate,
      AvalonDocRenderer,
      SqlClient.SqlClient,
      FileSystem.FileSystem,
      ServerConfig,
    ],
    description: `The company's legal name, address, GSTIN, PAN, place of supply, SAC, bank details, logo and brand; rates true adds the day's exchange rates. set changes the fields given (null clears one): an owner's or co-owner's own typed ask in their chat with you, with no outside text read and no file sent with it, applies at once (changed), except bank details and tax ids; otherwise, and always for those or a logo sent with the ask, one card shows an owner the whole change, the logo as a picture, and nothing changes until they tap Confirm. logo is the file's name as its message shows it, with or without its extension, of a PNG, JPEG or SVG the owner sent in this chat ("this is our logo"); Avalon Flow keeps its own copy. brand is the documents' look: primaryColor and secondaryColor as #RRGGBB, font (Poppins, Mukta, Libertinus Serif, New Computer Modern or DejaVu Sans Mono) and a footer line. Every recipe that shows a logo or brand colours uses them; nothing else needs changing. The profile is confidential: never put it in a delegated task's brief, a pull request or a chat others read.`,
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
  spaceTriggerTool,
);

const isAvalonChatError = Schema.is(AvalonChatError);
/** A refusal that needs the company's country first puts that card to an owner who asked directly. */
const askCountry = Effect.fn("AvalonCompanyToolkit.askCountry")(
  function* () {
    const lead = yield* resolveLead(yield* McpInvocationContext);
    if (!(yield* ownerLevelAsked(lead.orgId, lead.agentId, lead.wakeupId))) return;
    const chat = yield* turnChat(lead);
    const asker = yield* turnAsker(lead);
    if (chat?.asked !== true || asker === null) return;
    const sql = yield* SqlClient.SqlClient;
    const direct = yield* directChatWith(sql, lead.orgId, asker, lead.agentId);
    if (direct === chat.chatId) yield* postCountryAskIn(lead.orgId, direct);
  },
  Effect.catchCause((cause) => Effect.logWarning("Avalon could not post the country card", cause)),
);
const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      const error = Option.getOrUndefined(Cause.findErrorOption(cause));
      if (!Cause.hasDies(cause) && !Cause.hasInterrupts(cause) && isAvalonChatError(error))
        return isCountryFirst(error)
          ? askCountry().pipe(Effect.andThen(Effect.fail(error)))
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
