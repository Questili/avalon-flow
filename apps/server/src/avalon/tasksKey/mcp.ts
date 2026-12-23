import {
  AvalonChatError,
  AvalonChatId,
  AvalonChatKind,
  AvalonMessageId,
  AvalonTrimmedText,
  AvalonWidgetId,
  STORED_ID,
} from "@t3tools/contracts";
import { AVALON_PRODUCT_NAME } from "@t3tools/shared/avalonProduct";
import { Tool, Toolkit } from "effect/ai";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { parseBearerToken } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { clean } from "../connections/ResultText.ts";
import { recordQualityEvent } from "../host/qualityDaily.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import { isOrgPaused } from "../lead/orgState.ts";
import { registerToolkit } from "../mcp/registerToolkit.ts";
import { toolCallAround, toolVisibility } from "../mcp/toolPolicy.ts";
import {
  SpaceCheckInput,
  SpaceCheckResult,
  SpaceDoResult,
  SpaceDraftInput,
  SpaceDraftResult,
  SpaceGuideResult,
  SpaceMapInput,
} from "../spaceEngine/build/tools.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import * as Chat from "./chat.ts";
import { listPeople } from "./people.ts";
import * as Spaces from "./spaces.ts";
import { admit, type LiveTasksKey } from "./TasksKeys.ts";

/** Who this request's key acts as, and Avalon's services: provided per request by `auth` below. */
class TasksKeyCaller extends Context.Service<
  TasksKeyCaller,
  {
    readonly holder: LiveTasksKey;
    readonly services: Context.Context<Services>;
  }
>()("t3/avalon/tasksKey/mcp/TasksKeyCaller") {}

const Paging = "A page at a time: pass next back as cursor.";
const Cursor = Schema.optional(
  Schema.String.check(Schema.isMaxLength(200)).annotate({
    description: "The next value of the page before, for the page after it.",
  }),
);
const Page = {
  more: Schema.Boolean,
  next: Schema.NullOr(Schema.String),
  material: Schema.String,
};
const ChatId = AvalonChatId.pipe(
  Schema.annotateEncoded({ description: "The chat id from list_chats." }),
);
const AskTurn = AvalonMessageId.pipe(
  Schema.annotateEncoded({ description: "The turnId that ask_agent returned." }),
);
const chatLimit = (max: number) =>
  Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: max })).annotate({
      description: "How many rows to return on this page.",
    }),
  );
const ChatCard = Schema.Struct({
  kind: Schema.String,
  state: Schema.String,
  text: Schema.String,
  options: Schema.Array(Schema.String),
  askedBy: Schema.NullOr(Schema.String),
});
const ChatFile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Int,
});
const ChatMessage = Schema.Struct({
  message: AvalonMessageId,
  by: Schema.String,
  at: Schema.String,
  text: Schema.String,
  card: Schema.NullOr(ChatCard),
  files: Schema.optional(Schema.Array(ChatFile)),
});
const Name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const PersonName = Name.annotate({ description: "A name as list_people gives it, or me." });
const Words = Schema.String.check(Schema.isMaxLength(200));
const shared = { failure: AvalonChatError, failureMode: "return" as const };

const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});

/** Exported for tests and evals, which list these tools as a person's own coding agent sees them. */
export const TasksKeyToolkit = Toolkit.make(
  Tool.make("space_map", {
    ...shared,
    description:
      "What this company keeps in the Spaces this person can open: each Space, its kinds, fields, links, stages, figures and what the person may do. Start here before reading or changing records. Read-only.",
    parameters: SpaceMapInput,
    success: Spaces.KeySpaceMapResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("space_find", {
    ...shared,
    description:
      "Find records in a Space, read one by id with its parts and history, or read a figure, strictly in this person's sight. count covers only matching records they can open. Pass next back as cursor for the next page. Read-only.",
    parameters: Spaces.KeySpaceFindInput,
    success: Spaces.KeySpaceFindResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("space_do", {
    ...shared,
    description:
      "Add, edit, move or reverse records in a Space as this person, by their rules and sight. All commands are saved or none. A refusal says why: pass it on, don't work round it. What waits for a person's tap, posted money included, they do in Avalon Flow.",
    parameters: Spaces.KeySpaceDoInput,
    success: SpaceDoResult,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("space_guide", {
    ...shared,
    description:
      "For owners and co-owners: one page on how to write a Space definition, with a full example. Read it once before space_draft. Read-only.",
    success: SpaceGuideResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("space_draft", {
    ...shared,
    description:
      "For owners and co-owners: save or update a Space draft. Live Spaces and records stay unchanged until an owner publishes in Avalon Flow. Send body for a whole YAML definition, or set and clear for parts.",
    parameters: SpaceDraftInput,
    success: SpaceDraftResult,
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("space_check", {
    ...shared,
    description:
      "For owners and co-owners: run the full check on a Space draft (its examples and a search for ways it could go wrong). If it answers checking, run it again. Publishing still needs an owner's tap in Avalon Flow.",
    parameters: SpaceCheckInput,
    success: SpaceCheckResult,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_people", {
    ...shared,
    description:
      "List the company's people and (on an everything key) the agents this person may message, by name: kind is person or agent, and role is owner, teammate or you for a person, what it does for an agent. Wherever a tool takes a person or agent name, pass one from here.",
    success: Schema.Struct({
      people: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          kind: Schema.Literals(["person", "agent"]),
          role: Schema.String,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_chats", {
    ...shared,
    description: `List chats the person can open in Avalon Flow: name, kind, last activity and unread count, most recent first. ${Paging}`,
    parameters: Schema.Struct({ cursor: Cursor, limit: chatLimit(50) }),
    success: Schema.Struct({
      ...Page,
      chats: Schema.Array(
        Schema.Struct({
          chat: AvalonChatId,
          name: Schema.String,
          kind: AvalonChatKind,
          lastActivity: Schema.NullOr(Schema.String),
          unread: Schema.Int,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("read_chat", {
    ...shared,
    description: `Read one of the person's chats, newest messages first, with who said each, attached files, and when. To answer a card, check list_needs_you. ${Paging}`,
    parameters: Schema.Struct({
      chat: ChatId,
      cursor: Cursor,
      limit: chatLimit(20),
    }),
    success: Schema.Struct({ ...Page, messages: Schema.Array(ChatMessage) }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("get_agent_reply", {
    ...shared,
    description: `Read the reply to one ask_agent turn, or learn that it is still working or did not reply. Pass waitSeconds (0–60) to wait for the reply instead of polling. ${Paging}`,
    parameters: Schema.Struct({
      turnId: AskTurn,
      cursor: Cursor,
      limit: chatLimit(20),
      waitSeconds: Schema.optional(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 })).annotate({
          description:
            "Wait up to this many seconds (0–60) for the agent to finish before answering.",
        }),
      ),
    }),
    success: Schema.Struct({
      ...Page,
      state: Schema.Literals(["replied", "still_working", "did_not_reply"]),
      reason: Schema.NullOr(Schema.String),
      messages: Schema.Array(ChatMessage),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("list_needs_you", {
    ...shared,
    description: `Read the cards waiting for this person in Needs You: their full words, choices, who asked, where and when. Cards with a card id and revision can be answered with answer_card. ${Paging}`,
    parameters: Schema.Struct({ cursor: Cursor, limit: chatLimit(20) }),
    success: Schema.Struct({
      ...Page,
      answer: Schema.String,
      cards: Schema.Array(
        Schema.Struct({
          ...ChatCard.fields,
          card: Schema.optional(AvalonWidgetId),
          revision: Schema.optional(Schema.Int),
          chat: AvalonChatId,
          chatName: Schema.String,
          since: Schema.String,
          askedBy: Schema.String,
        }),
      ),
    }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("answer_card", {
    ...shared,
    description:
      "Answer a card from list_needs_you on the person's behalf. Use the card and revision shown there. To confirm or choose, pass the option number (1 is the first); to dismiss, pass 'dismiss'. Never enter secrets. If the card changed, read it again before answering.",
    parameters: Schema.Struct({
      card: AvalonWidgetId,
      revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
      option: Schema.Union([
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
        Schema.Literal("dismiss"),
      ]),
    }),
    success: Schema.Struct({ answered: Schema.Boolean }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, true),
  Tool.make("send_message", {
    ...shared,
    description:
      "Send a message and/or files to an existing teammate or group chat. Marked as from their coding agent. Files are base64-encoded and stored in the company's attachment store. No card answers. Use ask_agent for direct chats with agents.",
    parameters: Schema.Struct({
      chat: ChatId,
      text: Schema.optional(
        AvalonTrimmedText.check(Schema.isMaxLength(Chat.KEY_TEAM_MESSAGE_MAX_LENGTH)).pipe(
          Schema.annotateEncoded({
            description: "Words to send, as long as they need to be.",
          }),
        ),
      ),
      files: Schema.optional(
        Schema.Array(
          Schema.Struct({
            name: AvalonTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(255)),
            mimeType: AvalonTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
            dataBase64: Schema.String.check(Schema.isMinLength(1)),
          }),
        ).check(Schema.isMaxLength(8)),
      ),
      requestId: Schema.optional(
        Words.annotate({
          description:
            "Keep this the same on a retry; omit or change it to send the same words again on purpose.",
        }),
      ),
    }),
    success: Schema.Struct({
      sent: Schema.Literal(true),
      chat: AvalonChatId,
      message: AvalonMessageId,
      files: Schema.optional(Schema.Array(ChatFile)),
    }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
  Tool.make("ask_agent", {
    ...shared,
    description:
      "Send a message to one of Avalon Flow's agents (a name from list_people), as the person, in their own chat with it; it starts that agent's turn as their message would, and the chat shows it came from their coding agent. Use the returned turnId with get_agent_reply to read its answer. To read or change Space records, use space_map, space_find and space_do directly.",
    parameters: Schema.Struct({
      agent: PersonName.annotate({ description: "The agent's name, as list_people gives it." }),
      text: AvalonTrimmedText.check(Schema.isMinLength(1), Schema.isMaxLength(8_000)).pipe(
        Schema.annotateEncoded({
          description: "The message, in plain words.",
        }),
      ),
      requestId: Schema.optional(
        Words.annotate({
          description:
            "Keep this the same on a retry; omit or change it to send the same words again on purpose.",
        }),
      ),
    }),
    success: Schema.Struct({
      sent: Schema.Literal(true),
      agent: Schema.String,
      chat: Schema.String,
      turnId: AvalonMessageId,
    }),
  })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false),
);

export const TASKS_KEY_TOOLS = Object.keys(TasksKeyToolkit.tools);

const SPACES_ONLY_TOOLS = new Set<string>([
  "space_map",
  "space_find",
  "space_do",
  "list_people",
] satisfies ReadonlyArray<keyof typeof TasksKeyToolkit.tools>);

const OWNER_BUILD_TOOLS = new Set<string>([
  "space_guide",
  "space_draft",
  "space_check",
] satisfies ReadonlyArray<keyof typeof TasksKeyToolkit.tools>);

/** Standing instructions for a spaces-only coding-agent key: names only the tools it actually has. */
export const SPACES_ONLY_INSTRUCTIONS =
  "Avalon Flow (called Avalon until December 2026), Spaces-only key for the person this key belongs to: every tool acts as them with exactly their sight in the company's Spaces, and what it writes is marked as from their coding agent. Start with space_map to see the Spaces, kinds, fields, figures and moves they can use; use space_find to look up records and figures; use list_people to name teammates; and use space_do to add, edit or move records within their rules. This key cannot open chats, message agents, answer cards, or draft or check Spaces; for those, the person needs an everything key or Avalon Flow. Never manage keys or people, change roles or handovers, publish Spaces, or enter a connection secret.";

/** Standing instructions for an everything-reach coding-agent key: who it acts as, and what it can't. */
export const EVERYTHING_KEY_INSTRUCTIONS =
  "Avalon Flow (called Avalon until December 2026), as the person this key belongs to: every tool acts as them, with exactly what they can see and do in Avalon Flow, and what it writes is marked as from their coding agent. Start with space_map to see the Spaces, kinds, fields, figures and moves they can use; use space_find and space_do to read and work with records. Owners and co-owners can also draft and check Spaces with space_guide, space_draft and space_check, though publishing always requires an owner's tap in Avalon Flow. Name people and agents as list_people gives them; use list_chats, read_chat and send_message for teammate or group chats, ask_agent and get_agent_reply for agents, and list_needs_you for cards waiting on the person. Only if this key was made to answer cards, use answer_card for cards that include an id and revision. Secret cards, Space publishing, role changes, and signed approvals always stay in Avalon Flow. Never manage keys or people, change roles or handovers, or enter a connection secret.";

// Capture the registered name, not arguments or response text. Count the handler's
// exit before MCP turns a declared AvalonChatError into a successful protocol response.
const calledTool = Context.Reference<string | undefined>("t3/avalon/tasksKey/calledTool", {
  defaultValue: () => undefined,
});
const identifyTool = toolCallAround((effect, { target }) =>
  Effect.provideService(effect, calledTool, target),
);

// Read from the request, not declared: tool services are built with the server, and the holder
// exists only per request. Without `auth` in front there is none, and every call fails.
// Every answer passes here: text a reader can't see but a model reads is taken out of it.
const asHolder = Effect.fnUntraced(function* <A, R>(
  run: (holder: LiveTasksKey) => Effect.Effect<A, AvalonChatError, R>,
) {
  const caller = yield* Effect.serviceOption(TasksKeyCaller);
  if (Option.isNone(caller)) return yield* unavailable;
  const { holder, services } = caller.value;
  const tool = yield* calledTool;
  return cleaned(
    yield* run(holder).pipe(
      Effect.onExit((exit) => {
        if (tool === undefined) return Effect.void;
        const ok = Exit.isSuccess(exit);
        const error = ok ? undefined : Option.getOrUndefined(Cause.findErrorOption(exit.cause));
        return recordQualityEvent(holder.orgId, "coding_key_tool", ok, {
          tool,
          ok,
          ...(error === undefined ? {} : { errorReason: error.reason }),
        });
      }),
      Effect.provideContext(services),
      Effect.provideService(CodingAgentCall, holder.sessionId),
    ),
  );
});

/** `value` with every string in it cleaned (`ResultText.ts` `clean`): same shape, same types. */
const cleaned = <A>(value: A): A => cleanedValue(value) as A;
const cleanedValue = (value: unknown): unknown =>
  typeof value === "string"
    ? clean(value)
    : Array.isArray(value)
      ? value.map(cleanedValue)
      : value !== null && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, cleanedValue(one)]))
        : value;

const handlers = McpToolAccess.toLayer(TasksKeyToolkit, {
  space_map: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.spaceMap")((input) =>
      asHolder((holder) => Spaces.spaceMap(holder, input)),
    ),
  ),
  space_find: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.spaceFind")((input) =>
      asHolder((holder) => Spaces.spaceFind(holder, input)),
    ),
  ),
  space_do: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.spaceDo")((input) =>
      asHolder((holder) => Spaces.spaceDo(holder, input)),
    ),
  ),
  space_guide: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.spaceGuide")(() =>
      asHolder((holder) => Spaces.spaceGuide(holder)),
    ),
  ),
  space_draft: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.spaceDraft")((input) =>
      asHolder((holder) => Spaces.spaceDraft(holder, input)),
    ),
  ),
  space_check: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.spaceCheck")((input) =>
      asHolder((holder) => Spaces.spaceCheck(holder, input)),
    ),
  ),
  list_people: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.people")(() => asHolder(listPeople)),
  ),
  list_chats: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.listChats")((input) =>
      asHolder((holder) => Chat.listChats(holder, input)),
    ),
  ),
  read_chat: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.chatHistory")((input) =>
      asHolder((holder) => Chat.chatHistory(holder, input)),
    ),
  ),
  get_agent_reply: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.agentReply")((input) =>
      asHolder((holder) => Chat.agentReply(holder, input)),
    ),
  ),
  list_needs_you: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.listCards")((input) =>
      asHolder((holder) => Chat.listCards(holder, input)),
    ),
  ),
  answer_card: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.answerCard")((input) =>
      asHolder((holder) => Chat.answerCard(holder, input)),
    ),
  ),
  send_message: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.sendMessage")((input) =>
      asHolder((holder) => Chat.sendMessage(holder, input)),
    ),
  ),
  ask_agent: McpToolAccess.reads(
    Effect.fn("AvalonTasksKeyTools.askAgent")((input) =>
      asHolder((holder) => Chat.askAgent(holder, input)),
    ),
  ),
});

// Untraced: it runs for every tool on each list and call.
const listed = toolVisibility(
  Effect.fnUntraced(function* (name) {
    const caller = yield* Effect.serviceOption(TasksKeyCaller);
    if (Option.isNone(caller)) return false;
    if (name === "answer_card" && !caller.value.holder.answerCards) return false;
    if (caller.value.holder.reach === "spaces" && !SPACES_ONLY_TOOLS.has(name)) return false;
    if (OWNER_BUILD_TOOLS.has(name)) {
      return yield* asHolder((holder) => Spaces.mayBuildSpaces(holder)).pipe(
        Effect.provideService(calledTool, undefined),
        Effect.orElseSucceed(() => false),
      );
    }
    return true;
  }),
);

const refuse = (message: string) =>
  HttpServerResponse.jsonUnsafe(
    { error: "invalid_avalon_key", message },
    { status: 401, headers: { "cache-control": "no-store", "www-authenticate": "Bearer" } },
  );
const refused = refuse("A live Avalon Flow coding agent key is required.");
const stopped = refuse("Avalon Flow is stopped for this company.");

type Admitted = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  Types.unhandled,
  TasksKeyCaller
>;
/** Every request, every tool call: a bearer key only, re-read each time, so revoking is at once. */
// Stated, not inferred: inferred, the checker's file order can leave these as `unknown`.
const auth = HttpRouter.middleware<{ provides: TasksKeyCaller }>()<
  Types.unhandled,
  HttpServerRequest.HttpServerRequest,
  never,
  AvalonServer
>(
  Effect.gen(function* () {
    const avalon = yield* AvalonServer;
    const sessions = yield* Effect.serviceOption(SessionStore);
    // Untraced: a span here would wrap the tool call; the HTTP server span already covers it.
    return Effect.fnUntraced(function* (effect: Admitted) {
      if (Option.isNone(avalon.services) || Option.isNone(sessions))
        return HttpServerResponse.empty({ status: 503 });
      const services = avalon.services.value;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const holder = yield* admit(parseBearerToken(request) ?? "").pipe(
        Effect.provideContext(services),
        Effect.provideService(SessionStore, sessions.value),
        Effect.orElseSucceed(() => Option.none<LiveTasksKey>()),
      );
      if (Option.isNone(holder)) return refused;
      const paused = yield* isOrgPaused(holder.value.orgId).pipe(
        Effect.provideContext(services),
        Effect.option,
      );
      if (Option.isNone(paused)) return refused;
      if (paused.value) return stopped;
      return yield* effect.pipe(
        Effect.provideService(TasksKeyCaller, { holder: holder.value, services }),
      );
    });
  }),
).layer;

/**
 * The T3 transport admits only what `auth` would: no agent token (the registry resolves none
 * here) and no outside MCP client, only a live key, as a caller with no thread.
 */
const keyAsClient = Layer.mergeAll(
  Layer.effect(
    McpSessionRegistry.McpSessionRegistry,
    Effect.gen(function* () {
      const registry = yield* McpSessionRegistry.McpSessionRegistry;
      return {
        ...registry,
        resolve: Effect.fn("AvalonTasksKey.resolveNoAgent")(() => Effect.undefined),
      };
    }),
  ),
  Layer.effect(
    McpHttpServer.McpClientAuthenticator,
    Effect.gen(function* () {
      const environmentId = yield* (yield* ServerEnvironment).getEnvironmentId;
      return McpHttpServer.McpClientAuthenticator.of({
        // The holder `auth` admitted for this request; with none in front, nobody is.
        authenticate: Effect.fn("AvalonTasksKey.authenticate")(function* () {
          const caller = yield* Effect.serviceOption(TasksKeyCaller);
          if (Option.isNone(caller)) return undefined;
          return {
            environmentId,
            requestNamespace: `${STORED_ID.tasks}${caller.value.holder.sessionId}`,
            thread: undefined,
            client: undefined,
            capabilities: new Set(),
            issuedAt: yield* Clock.currentTimeMillis,
          };
        }),
      });
    }),
  ),
);

/** `/avalon/you/mcp`: these tools and nothing else, with reach-matched instructions per key. */
const makeEndpointEffect = (instructions: string) =>
  HttpRouter.toHttpEffect(
    McpHttpServer.layerMcpTransport(
      Layer.mergeAll(registerToolkit(TasksKeyToolkit, handlers), listed, identifyTool),
      { instructions, name: AVALON_PRODUCT_NAME },
    ).pipe(
      Layer.provide(keyAsClient),
      Layer.fresh,
      Layer.updateService(HttpRouter.HttpRouter, (router) => router.prefixed("/avalon/you")),
    ),
  );

const MCP_HTTP_METHODS = ["GET", "PUT", "PATCH", "OPTIONS", "DELETE", "POST"] as const;

const endpoint = Layer.unwrap(
  Effect.gen(function* () {
    const spacesHttp = yield* makeEndpointEffect(SPACES_ONLY_INSTRUCTIONS);
    const everythingHttp = yield* makeEndpointEffect(EVERYTHING_KEY_INSTRUCTIONS);
    const dispatch = Effect.flatMap(TasksKeyCaller, (caller) =>
      caller.holder.reach === "spaces" ? spacesHttp : everythingHttp,
    );
    return HttpRouter.use((router) =>
      Effect.forEach(
        MCP_HTTP_METHODS,
        (method) => router.add(method, "/avalon/you/mcp", dispatch),
        {
          discard: true,
        },
      ),
    ).pipe(Layer.provide(auth));
  }),
);

/** Mounted only while Avalon runs, as `/avalon/mcp` is. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const avalon = yield* AvalonServer;
    return Option.isSome(avalon.services) ? endpoint : Layer.empty;
  }),
);
