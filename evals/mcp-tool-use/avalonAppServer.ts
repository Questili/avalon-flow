/**
 * `--harness app-server`: an Avalon lead's sample in `codex app-server`, as Avalon runs GPT models
 * (`lead/turn/providers/codex.ts`). run.ts calls it from runSample; it runs only after run.ts loaded.
 */
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";

import {
  CONFINED_CONFIG,
  FULL_SESSION_CONFIG,
} from "../../apps/server/src/avalon/lead/turn/providers/codex.ts";
import { TRIAGE_SEAT_INSTRUCTIONS } from "../../apps/server/src/avalon/lead/outsideTriage.ts";
import { avalonSeatOf } from "./avalon-seat.ts";
import type { AppServer, AppServerEvent } from "./appServer.ts";
import {
  avalonDelivery,
  isText,
  AVALON_SHARED_PROMPT,
  filledEvent,
  avalonInstructions,
  indexedInstructions,
  proxyTools,
  avalonSessionOf,
  avalonTurnFiles,
  replyFollowUp,
  shownText,
  writtenText,
} from "./avalon.ts";
import {
  answerToolCall,
  buildMessages,
  EvalToolCallError,
  makeSample,
  normalizeToolName,
  ranCalls,
  settle,
  type ApiMessage,
  type Base,
  type RunConfig as Config,
  type McpToolUseCase,
  type Sample,
  type Usage,
} from "./run.ts";

const T3_PREFIX = "mcp__t3-code__";
const valueText = (value: unknown) =>
  typeof value === "string" ? value : (JSON.stringify(value) ?? "");

/** Earlier turns as Responses items; a tool call carries its namespace, as Codex records one. */
const responsesHistory = (messages: ReadonlyArray<ApiMessage>, namespace: string): Array<unknown> =>
  messages.flatMap((message) =>
    message.content.flatMap((block): Array<unknown> => {
      if (block.type === "tool_use")
        return [
          {
            type: "function_call",
            call_id: block.id,
            name: valueText(block.name).replace(T3_PREFIX, ""),
            namespace,
            arguments: JSON.stringify(block.input ?? {}),
          },
        ];
      if (block.type === "tool_result")
        return [
          {
            type: "function_call_output",
            call_id: block.tool_use_id,
            output: valueText(block.content),
          },
        ];
      if (!isText(block)) return [];
      return [
        {
          type: "message",
          role: message.role,
          content: [
            { type: message.role === "user" ? "input_text" : "output_text", text: block.text },
          ],
        },
      ];
    }),
  );

const APP_SERVER_NAMESPACE = "t3_code";
const eventBlock = (event: AppServerEvent) =>
  event.type === "text"
    ? { type: "text", text: event.text }
    : { type: "tool_use", id: event.id, name: `${T3_PREFIX}${event.tool}`, input: event.args };

/**
 * One sample in `codex app-server`, confined as Avalon's Codex descriptor confines an Avalon thread: Avalon's
 * instructions as the base instructions, no environment, and the turn's T3 and Avalon tools as dynamic
 * tools that the case's mocks answer. Avalon's server keeps the same fixed proxy list on both.
 */
export const runAppServerSample = Effect.fn("evaluateMcpToolUse.runAppServerSample")(function* (
  testCase: McpToolUseCase,
  config: Config,
  server: AppServer,
  base: Base,
  spent: { readonly usage: Usage; readonly shellUsage: Usage },
) {
  const catalog = [...new Map(base.t3.map((tool) => [tool.name, tool])).values()];
  const avalonProxy = base.avalonProxy === true;
  const t3 = avalonProxy ? proxyTools(catalog) : catalog;
  const deferred = new Set(
    !avalonProxy && (yield* Effect.promise(() => server.knowsModel(config.model)))
      ? base.deferred.map((tool) => tool.name)
      : [],
  );
  const sample: Sample = {
    ...makeSample(testCase, base),
    base,
    tools: [...t3],
    shellUsage: spent.shellUsage,
  };
  sample.avalonFiles = yield* avalonTurnFiles(testCase);
  const messages = buildMessages(sample, "legacy", true).map((message) => ({
    ...message,
    // Claude Code's reminders (its ToolSearch list) are its harness, not the case.
    content: message.content.filter((block) => !base.reminders.includes(block)),
  }));
  const last = messages.at(-1);
  if (testCase.prompt === "" || last?.role !== "user")
    return yield* Effect.die(new Error(`${testCase.id}: the app-server harness needs a prompt.`));
  const prompt = last.content
    .filter(isText)
    .map((block) => block.text)
    .join("\n\n");
  const outsideTriage = avalonSeatOf(testCase) === "outside-triage";
  const runPromise = Effect.runPromiseWith(yield* Effect.context<HttpClient.HttpClient>());
  const { calls } = sample;
  let step = 0;
  const ownerSession = avalonSessionOf(testCase) && !AVALON_SHARED_PROMPT.test(testCase.prompt);
  const runTurn = (
    prompt: string,
    history: ReturnType<typeof responsesHistory>,
    images?: ReadonlyArray<string>,
  ) =>
    Effect.tryPromise({
      try: () =>
        server.runTurn({
          model: config.model,
          effort: config.effort,
          // An owner-only session's note says it has a shell, as Avalon's does; the eval runs none, so
          // it keeps the session's web search and no sub-agents nobody here would answer.
          baseInstructions: indexedInstructions(
            outsideTriage
              ? TRIAGE_SEAT_INSTRUCTIONS
              : avalonInstructions(ownerSession ? "owner" : "confined", "codex").text,
            avalonProxy ? catalog : [],
          ),
          ...(outsideTriage ? { disableConfiguredMcpServers: true } : {}),
          config: ownerSession
            ? { ...FULL_SESSION_CONFIG, "agents.enabled": false }
            : CONFINED_CONFIG,
          namespace: APP_SERVER_NAMESPACE,
          tools: t3.map((tool) => ({
            name: tool.name.replace(T3_PREFIX, ""),
            description: valueText(tool.description),
            inputSchema: tool.input_schema,
            deferLoading: deferred.has(tool.name),
          })),
          history,
          prompt,
          images,
          maxToolCalls:
            outsideTriage || config.maxSteps === 0
              ? Infinity
              : Math.max(config.maxSteps, testCase.maxSteps ?? 0) * 3,
          onEvent: (event) => sample.responses.push([eventBlock(event)]),
          onToolCall: (tool, args) => {
            const use = {
              type: "tool_use" as const,
              id: `call_${step}`,
              name: `${T3_PREFIX}${tool}`,
              input: args,
            };
            const [recorded] = ranCalls(sample, step++, [use]);
            if (recorded !== undefined) calls.push(recorded);
            return runPromise(
              answerToolCall(sample, config, filledEvent(testCase, use, normalizeToolName)).pipe(
                Effect.map((answer) => {
                  settle(recorded, answer);
                  return { text: valueText(answer.content), failed: answer.is_error === true };
                }),
              ),
            );
          },
        }),
      catch: (cause) => new EvalToolCallError({ tool: "app-server", cause }),
    });
  const record = (result: Awaited<ReturnType<AppServer["runTurn"]>>) => {
    spent.usage.input += result.usage.input - result.usage.cached;
    spent.usage.cacheRead += result.usage.cached;
    spent.usage.output += result.usage.output;
    return result.events.findLast((event) => event.type === "text" && event.phase !== "commentary");
  };
  const history = responsesHistory(messages.slice(0, -1), APP_SERVER_NAMESPACE);
  const initial = yield* runTurn(
    prompt,
    history,
    sample.avalonFiles?.images.map((image) => `data:${image.mimeType};base64,${image.data}`),
  );
  const firstFinal = record(initial);
  let finalText = firstFinal?.type === "text" ? firstFinal.text : "";
  const followUp = initial.stopReason === "end_turn" ? replyFollowUp(sample, finalText) : undefined;
  let { stopReason } = initial;
  let reasoningTokens = initial.usage.reasoning;
  const transcript = [...initial.items];
  if (followUp !== undefined) {
    const exchange: Array<ApiMessage> = [last];
    let callIndex = 0;
    for (const event of initial.events) {
      if (event.type === "text") {
        exchange.push({ role: "assistant", content: [eventBlock(event)] });
      } else {
        exchange.push(
          { role: "assistant", content: [eventBlock(event)] },
          {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: event.id,
                content: calls[callIndex++]?.output ?? "",
              },
            ],
          },
        );
      }
    }
    const result = yield* runTurn(followUp.prompt, [
      ...history,
      ...responsesHistory(exchange, APP_SERVER_NAMESPACE),
    ]);
    const final = record(result);
    finalText = final?.type === "text" ? final.text : "";
    stopReason = result.stopReason;
    reasoningTokens += result.usage.reasoning;
    transcript.push(...result.items);
  }
  return {
    calls,
    text: shownText(sample.responses),
    wroteText: writtenText(sample.responses),
    ...avalonDelivery(sample),
    stopReason,
    finalText,
    ...(followUp?.kind === "rescue" ? { rescue: followUp.prompt } : {}),
    ...(followUp?.kind === "nudge" ? { nudge: followUp.prompt, nudged: true } : {}),
    silent: replyFollowUp(sample, finalText)?.kind === "rescue",
    linked: [...sample.linked],
    usage: spent.usage,
    shellUsage: sample.shellUsage,
    reasoningTokens,
    transcript,
  };
});
