#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import -- CLI reads gzipped template captures, git commit metadata, and case files.
/**
 * Self-contained Gemini eval runner for Avalon Flow (Avalon) MCP tool-use cases.
 * Calls native Gemini `generateContent` with `GEMINI_API_KEY`, or OpenAI-compatible
 * `/chat/completions` when `GEMINI_BASE_URL` is set.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

import * as PlatformNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { AgentFeedbackMode } from "@t3tools/contracts/settings";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { ASSUMED_SHAPE, caseProblems, estimate, estimateTable, type Prices } from "./estimate.ts";
import * as Gate from "./gate.ts";
import { avalonCaseProblems } from "./avalon-checks.ts";
import { avalonSeatOf } from "./avalon-seat.ts";
import * as SessionWire from "./avalon-session-wire.ts";
import * as Avalon from "./avalon.ts";
import type * as Margin from "./margin.ts";
import { gradeReply } from "./avalon-run.ts";
import { callGeminiJudge, DEFAULT_GEMINI_JUDGE_MODEL, rubricChecks, rubricTurn } from "./rubric.ts";
import {
  addUsage,
  answerToolCall,
  buildBase,
  buildMessages,
  Capture,
  encodeJson,
  failedEarly,
  inWorldCwd,
  makeSample,
  McpToolUseCase,
  normalizeToolName,
  pastedText,
  prepareDrySample,
  ranCalls,
  settle,
  valueText,
  withBackgroundWait,
  withDevices,
  type ApiMessage,
  type Base,
  type Block,
  type RunConfig,
  type Sample,
  type SampleRun,
  type Usage,
} from "./run.ts";

// Standard text rates per million tokens: https://ai.google.dev/gemini-api/docs/pricing
export const GEMINI_PRICES: Readonly<Record<string, Prices>> = {
  "gemini-4-neon": { input: 3, output: 15, cacheWrite: 3, cacheRead: 0.15 },
  "gemini-4-carbon": { input: 4, output: 20, cacheWrite: 4, cacheRead: 0.2 },
  // Argon global standard rates: https://cloud.google.com/model-garden/pricing
  "gemini-4-argon": { input: 4, output: 20, cacheWrite: 4, cacheRead: 0.2 },
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, cacheWrite: 1.5, cacheRead: 0.075 },
  "gemini-helium": { input: 1.5, output: 7.5, cacheWrite: 1.5, cacheRead: 0.075 },
  // Flash promotional rates through December 2026.
  "gemini-3.8-flash": { input: 0.75, output: 3.75, cacheWrite: 0.75, cacheRead: 0.075 },
};

export const DEFAULT_GEMINI_MODEL = "gemini-4-neon";
const DEFAULT_BASE_TEMPLATE_MODEL = "claude-opus-5-5" as const;
const PREFIX_RE = /^mcp__(?:t3-code|avalon-flow)__/;

const GEMINI_RETRY = Schedule.min([
  Schedule.exponential("2 seconds"),
  Schedule.spaced("1 minute"),
]).pipe(Schedule.jittered);

export interface GeminiUsage extends Usage {
  reasoning: number;
}

export const emptyGeminiUsage = (): GeminiUsage => ({
  input: 0,
  output: 0,
  cacheWrite: 0,
  cacheRead: 0,
  reasoning: 0,
});

export interface GeminiToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export interface GeminiToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface GeminiTurnResponse {
  readonly texts: ReadonlyArray<string>;
  readonly toolCalls: ReadonlyArray<GeminiToolCall>;
  readonly stopReason: string;
  readonly rawModelParts?: ReadonlyArray<Record<string, unknown>>;
  readonly rawAssistantMessage?: Record<string, unknown>;
  readonly usage: {
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly cache_read_input_tokens: number;
    readonly reasoning_tokens: number;
  };
}

export interface GeminiClientConfig {
  readonly model: string;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly maxOutputTokens?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Normalizes a JSON Schema into the OpenAPI-compatible subset accepted by Gemini's native
 * `functionDeclarations[].parameters` (and equally valid for OpenAI-compatible gateways).
 */
export const sanitizeGeminiSchema = (raw: unknown): Record<string, unknown> => {
  const walk = (node: unknown): Record<string, unknown> => {
    if (!isRecord(node)) return { type: "object", properties: {} };
    const out: Record<string, unknown> = {};
    if (typeof node.description === "string") out.description = node.description;

    // Handle `anyOf` / `oneOf` (commonly `{ anyOf: [{ type: "string" }, { type: "null" }] }`).
    const variants = Array.isArray(node.anyOf)
      ? node.anyOf
      : Array.isArray(node.oneOf)
        ? node.oneOf
        : undefined;
    if (variants !== undefined && variants.length > 0) {
      const nonNull = variants.filter((v) => !(isRecord(v) && v.type === "null"));
      const hasNull = nonNull.length < variants.length;
      if (nonNull.length === 1) {
        const inner = walk(nonNull[0]);
        if (hasNull) inner.nullable = true;
        if (out.description !== undefined && inner.description === undefined)
          inner.description = out.description;
        return inner;
      }
      if (nonNull.length > 1) {
        const enumValues = nonNull.flatMap((v) =>
          isRecord(v) && v.const !== undefined ? [String(v.const)] : [],
        );
        if (enumValues.length === nonNull.length) {
          out.type = "string";
          out.enum = enumValues;
          if (hasNull) out.nullable = true;
          return out;
        }
        // Fall back to the first non-null branch so Gemini accepts the schema cleanly.
        const first = walk(nonNull[0]);
        if (hasNull) first.nullable = true;
        if (out.description !== undefined && first.description === undefined)
          first.description = out.description;
        return first;
      }
    }

    if (node.const !== undefined) {
      out.type =
        typeof node.const === "number"
          ? "number"
          : typeof node.const === "boolean"
            ? "boolean"
            : "string";
      out.enum = [node.const];
      return out;
    }

    let typeValue = node.type;
    if (Array.isArray(typeValue)) {
      const nonNullTypes = typeValue.filter(
        (t): t is string => typeof t === "string" && t !== "null",
      );
      if (nonNullTypes.length < typeValue.length) out.nullable = true;
      typeValue = nonNullTypes[0] ?? "string";
    }

    if (typeof typeValue === "string") {
      out.type = typeValue;
    } else if (isRecord(node.properties)) {
      out.type = "object";
    } else if (node.items !== undefined) {
      out.type = "array";
    } else if (Array.isArray(node.enum)) {
      out.type = "string";
    } else {
      out.type = "string";
    }

    if (Array.isArray(node.enum) && node.enum.length > 0) {
      out.enum = node.enum.map((v) => (out.type === "string" ? String(v) : v));
    }

    if (out.type === "object") {
      const props: Record<string, unknown> = {};
      if (isRecord(node.properties)) {
        for (const [key, child] of Object.entries(node.properties)) {
          props[key] = walk(child);
        }
      }
      out.properties = props;
      if (Array.isArray(node.required)) {
        const required = node.required.filter(
          (key): key is string => typeof key === "string" && key in props,
        );
        if (required.length > 0) out.required = required;
      }
    } else if (out.type === "array") {
      out.items = node.items !== undefined ? walk(node.items) : { type: "string" };
    }

    return out;
  };

  const result = walk(raw);
  if (result.type !== "object") {
    return { type: "object", properties: {} };
  }
  return result;
};

const stripToolPrefix = (name: string) => name.replace(PREFIX_RE, "");

const extractSystemText = (base: Base): string =>
  base.system.flatMap((block) => (typeof block.text === "string" ? [block.text] : [])).join("\n\n");

export interface BuiltGeminiRequest {
  readonly mode: "native" | "openai";
  readonly system: string;
  readonly tools: ReadonlyArray<GeminiToolSpec>;
  readonly toolNameMap: ReadonlyMap<string, string>;
  readonly nativeContents: Array<Record<string, unknown>>;
  readonly openaiMessages: Array<Record<string, unknown>>;
  readonly body: Record<string, unknown>;
}

const buildToolCatalog = (sample: Sample) => {
  const unique = [...new Map(sample.tools.map((tool) => [tool.name, tool])).values()];
  const toolNameMap = new Map<string, string>();
  const specs: Array<GeminiToolSpec> = [];
  for (const tool of unique) {
    let wireName = stripToolPrefix(tool.name);
    if (toolNameMap.has(wireName)) wireName = tool.name;
    toolNameMap.set(wireName, tool.name);
    specs.push({
      name: wireName,
      description: valueText(tool.description),
      parameters: sanitizeGeminiSchema(tool.input_schema),
    });
  }
  return { specs, toolNameMap };
};

const blockToText = (block: Block): string => (typeof block.text === "string" ? block.text : "");

const buildNativeContents = (
  messages: ReadonlyArray<ApiMessage>,
  toolIdToName: Map<string, string>,
): Array<Record<string, unknown>> => {
  const contents: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    const role = message.role === "assistant" ? "model" : "user";
    const parts: Array<Record<string, unknown>> = [];
    for (const block of message.content) {
      if (block.type === "text" && typeof block.text === "string" && block.text.length > 0) {
        parts.push({ text: block.text });
      } else if (block.type === "image" && isRecord(block.source)) {
        const mediaType =
          typeof block.source.media_type === "string" ? block.source.media_type : "image/png";
        const data = typeof block.source.data === "string" ? block.source.data : "";
        if (data) parts.push({ inlineData: { mimeType: mediaType, data } });
      } else if (block.type === "tool_use") {
        const wireName = stripToolPrefix(valueText(block.name));
        if (typeof block.id === "string") toolIdToName.set(block.id, wireName);
        parts.push({
          functionCall: {
            name: wireName,
            args: isRecord(block.input) ? block.input : {},
          },
        });
      } else if (block.type === "tool_result") {
        const callId = typeof block.tool_use_id === "string" ? block.tool_use_id : "";
        const wireName = toolIdToName.get(callId) ?? "tool";
        parts.push({
          functionResponse: {
            name: wireName,
            response: {
              output: valueText(block.content),
              ...(block.is_error === true ? { isError: true } : {}),
            },
          },
        });
      }
    }
    if (parts.length > 0) contents.push({ role, parts });
  }
  return contents;
};

const buildOpenAiMessages = (
  system: string,
  messages: ReadonlyArray<ApiMessage>,
): Array<Record<string, unknown>> => {
  const out: Array<Record<string, unknown>> = system ? [{ role: "system", content: system }] : [];
  for (const message of messages) {
    if (message.role === "assistant") {
      const textParts = message.content
        .filter((b) => b.type === "text")
        .map(blockToText)
        .filter(Boolean);
      const toolCalls = message.content
        .filter((b) => b.type === "tool_use")
        .map((b, idx) => ({
          id: typeof b.id === "string" ? b.id : `call_${idx}`,
          type: "function",
          function: {
            name: stripToolPrefix(valueText(b.name)),
            arguments: JSON.stringify(isRecord(b.input) ? b.input : {}),
          },
        }));
      out.push({
        role: "assistant",
        content: textParts.length > 0 ? textParts.join("\n\n") : null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }

    const toolResults = message.content.filter((b) => b.type === "tool_result");
    for (const result of toolResults) {
      out.push({
        role: "tool",
        tool_call_id: typeof result.tool_use_id === "string" ? result.tool_use_id : "call_0",
        content: valueText(result.content),
      });
    }
    const contentParts: Array<Record<string, unknown>> = [];
    for (const block of message.content) {
      if (block.type === "text" && typeof block.text === "string" && block.text.length > 0) {
        contentParts.push({ type: "text", text: block.text });
      } else if (block.type === "image" && isRecord(block.source)) {
        const mediaType =
          typeof block.source.media_type === "string" ? block.source.media_type : "image/png";
        const data = typeof block.source.data === "string" ? block.source.data : "";
        if (data)
          contentParts.push({
            type: "image_url",
            image_url: { url: `data:${mediaType};base64,${data}` },
          });
      }
    }
    if (contentParts.length === 1 && contentParts[0]?.type === "text") {
      out.push({ role: "user", content: contentParts[0].text });
    } else if (contentParts.length > 0) {
      out.push({ role: "user", content: contentParts });
    }
  }
  return out;
};

export const buildGeminiRequest = (
  sample: Sample,
  options: {
    readonly model: string;
    readonly layout: SessionWire.AvalonLayout;
    readonly baseUrl?: string;
    readonly maxOutputTokens?: number;
  },
): BuiltGeminiRequest => {
  const mode = options.baseUrl ? "openai" : "native";
  const messages = buildMessages(sample, options.layout, true).map((message) => ({
    ...message,
    // Strip Claude Code's ToolSearch harness reminders so Gemini sees clean case turns.
    content: message.content.filter((block) => !sample.base.reminders.includes(block)),
  }));
  const system = extractSystemText(sample.base);
  const { specs, toolNameMap } = buildToolCatalog(sample);
  const toolIdToName = new Map<string, string>();
  const nativeContents = buildNativeContents(messages, toolIdToName);
  const openaiMessages = buildOpenAiMessages(system, messages);
  const maxTokens = options.maxOutputTokens ?? 8_192;
  const body =
    mode === "openai"
      ? {
          model: options.model,
          max_tokens: maxTokens,
          messages: openaiMessages,
          ...(specs.length > 0
            ? {
                tools: specs.map((spec) => ({
                  type: "function",
                  function: {
                    name: spec.name,
                    description: spec.description,
                    parameters: spec.parameters,
                  },
                })),
              }
            : {}),
        }
      : {
          systemInstruction: { parts: [{ text: system }] },
          contents: nativeContents,
          ...(specs.length > 0 ? { tools: [{ functionDeclarations: specs }] } : {}),
          generationConfig: { maxOutputTokens: maxTokens },
        };
  return { mode, system, tools: specs, toolNameMap, nativeContents, openaiMessages, body };
};

const NativeGeminiResponse = Schema.Struct({
  candidates: Schema.optional(
    Schema.Array(
      Schema.Struct({
        finishReason: Schema.optional(Schema.String),
        content: Schema.optional(
          Schema.Struct({
            parts: Schema.optional(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
          }),
        ),
      }),
    ),
  ),
  usageMetadata: Schema.optional(
    Schema.Struct({
      promptTokenCount: Schema.optional(Schema.Number),
      candidatesTokenCount: Schema.optional(Schema.Number),
      thoughtsTokenCount: Schema.optional(Schema.Number),
      cachedContentTokenCount: Schema.optional(Schema.Number),
    }),
  ),
});

const OpenAiCompletionsResponse = Schema.Struct({
  choices: Schema.optional(
    Schema.Array(
      Schema.Struct({
        finish_reason: Schema.optional(Schema.NullOr(Schema.String)),
        message: Schema.optional(
          Schema.Struct({
            role: Schema.optional(Schema.String),
            content: Schema.optional(Schema.NullOr(Schema.String)),
            tool_calls: Schema.optional(
              Schema.Array(
                Schema.Struct({
                  id: Schema.String,
                  type: Schema.optional(Schema.String),
                  function: Schema.Struct({
                    name: Schema.String,
                    arguments: Schema.String,
                  }),
                }),
              ),
            ),
          }),
        ),
      }),
    ),
  ),
  usage: Schema.optional(
    Schema.Struct({
      prompt_tokens: Schema.optional(Schema.Number),
      completion_tokens: Schema.optional(Schema.Number),
      prompt_tokens_details: Schema.optional(
        Schema.Struct({
          cached_tokens: Schema.optional(Schema.Number),
        }),
      ),
      completion_tokens_details: Schema.optional(
        Schema.Struct({
          reasoning_tokens: Schema.optional(Schema.Number),
        }),
      ),
    }),
  ),
});

const decodeNativeResponse = Schema.decodeUnknownEffect(
  Schema.fromJsonString(NativeGeminiResponse),
);
const decodeOpenAiResponse = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OpenAiCompletionsResponse),
);

const parseJsonObject = (raw: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/** Executes a single Gemini model call (native `generateContent` or OpenAI-compatible `/chat/completions`). */
export const callGeminiTurn = Effect.fn("avalonGemini.callTurn")(function* (
  clientConfig: GeminiClientConfig,
  request: {
    readonly system: string;
    readonly tools: ReadonlyArray<GeminiToolSpec>;
    readonly nativeContents: ReadonlyArray<Record<string, unknown>>;
    readonly openaiMessages: ReadonlyArray<Record<string, unknown>>;
    readonly stepIndex: number;
  },
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      schedule: GEMINI_RETRY,
      times: 8,
    }),
  );
  const maxTokens = clientConfig.maxOutputTokens ?? 8_192;

  if (clientConfig.baseUrl) {
    const url = `${clientConfig.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const response = yield* HttpClientRequest.post(url).pipe(
      HttpClientRequest.setHeaders(
        clientConfig.apiKey ? { Authorization: `Bearer ${clientConfig.apiKey}` } : {},
      ),
      HttpClientRequest.bodyJson({
        model: clientConfig.model,
        max_tokens: maxTokens,
        messages: request.openaiMessages,
        ...(request.tools.length > 0
          ? {
              tools: request.tools.map((spec) => ({
                type: "function",
                function: {
                  name: spec.name,
                  description: spec.description,
                  parameters: spec.parameters,
                },
              })),
            }
          : {}),
      }),
      Effect.flatMap(client.execute),
    );
    if (response.status !== 200) {
      const errBody = yield* response.text;
      return yield* Effect.die(
        new Error(`Gemini OpenAI-compat API ${response.status}: ${errBody}`),
      );
    }
    const decoded = yield* decodeOpenAiResponse(yield* response.text);
    const choice = decoded.choices?.[0];
    const message = choice?.message;
    const texts = typeof message?.content === "string" && message.content ? [message.content] : [];
    const toolCalls: Array<GeminiToolCall> = (message?.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: parseJsonObject(tc.function.arguments),
    }));
    const promptTokens = decoded.usage?.prompt_tokens ?? 0;
    const cached = decoded.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    const completionTokens = decoded.usage?.completion_tokens ?? 0;
    const reasoningTokens = decoded.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
    return {
      texts,
      toolCalls,
      stopReason:
        toolCalls.length > 0
          ? "tool_use"
          : choice?.finish_reason === "length"
            ? "max_tokens"
            : "end_turn",
      rawAssistantMessage: {
        role: "assistant",
        content: message?.content ?? null,
        ...(message?.tool_calls && message.tool_calls.length > 0
          ? { tool_calls: message.tool_calls }
          : {}),
      },
      usage: {
        input_tokens: Math.max(0, promptTokens - cached),
        output_tokens: completionTokens,
        cache_read_input_tokens: cached,
        reasoning_tokens: reasoningTokens,
      },
    };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(clientConfig.model)}:generateContent`;
  const response = yield* HttpClientRequest.post(url).pipe(
    HttpClientRequest.setHeaders({
      "x-goog-api-key": clientConfig.apiKey,
    }),
    HttpClientRequest.bodyJson({
      systemInstruction: { parts: [{ text: request.system }] },
      contents: request.nativeContents,
      ...(request.tools.length > 0 ? { tools: [{ functionDeclarations: request.tools }] } : {}),
      generationConfig: { maxOutputTokens: maxTokens },
    }),
    Effect.flatMap(client.execute),
  );
  if (response.status !== 200) {
    const errBody = yield* response.text;
    return yield* Effect.die(new Error(`Gemini API ${response.status}: ${errBody}`));
  }
  const decoded = yield* decodeNativeResponse(yield* response.text);
  const candidate = decoded.candidates?.[0];
  const rawParts = candidate?.content?.parts ?? [];
  const texts: Array<string> = [];
  const toolCalls: Array<GeminiToolCall> = [];
  let callIndex = 0;
  for (const part of rawParts) {
    if (part.thought === true) continue;
    if (typeof part.text === "string" && part.text.length > 0) {
      texts.push(part.text);
    }
    if (isRecord(part.functionCall) && typeof part.functionCall.name === "string") {
      const id =
        typeof part.functionCall.id === "string"
          ? part.functionCall.id
          : `gemini_call_${request.stepIndex}_${callIndex++}`;
      toolCalls.push({
        id,
        name: part.functionCall.name,
        args: isRecord(part.functionCall.args) ? part.functionCall.args : {},
      });
    }
  }
  const promptTokens = decoded.usageMetadata?.promptTokenCount ?? 0;
  const cached = decoded.usageMetadata?.cachedContentTokenCount ?? 0;
  const candidatesTokens = decoded.usageMetadata?.candidatesTokenCount ?? 0;
  const thoughtsTokens = decoded.usageMetadata?.thoughtsTokenCount ?? 0;
  return {
    texts,
    toolCalls,
    stopReason:
      toolCalls.length > 0
        ? "tool_use"
        : candidate?.finishReason === "MAX_TOKENS"
          ? "max_tokens"
          : "end_turn",
    rawModelParts: rawParts,
    usage: {
      input_tokens: Math.max(0, promptTokens - cached),
      output_tokens: candidatesTokens + thoughtsTokens,
      cache_read_input_tokens: cached,
      reasoning_tokens: thoughtsTokens,
    },
  };
});

/** Runs one MCP tool-use eval sample on Gemini with full tool-calling loop, rescue/nudge, and grading. */
export const runGeminiSample = Effect.fn("avalonGemini.runSample")(function* (
  testCase: McpToolUseCase,
  options: {
    readonly client: GeminiClientConfig;
    readonly base: Base;
    readonly layout: SessionWire.AvalonLayout;
    readonly maxSteps: number;
    readonly judgeModel: string;
    readonly shellConfig: RunConfig;
  },
  spent: { readonly usage: GeminiUsage; readonly judgeUsage: GeminiUsage },
) {
  const sample: Sample = {
    ...makeSample(testCase, options.base),
    shellUsage: spent.judgeUsage,
  };
  yield* withDevices(sample);
  yield* withBackgroundWait(sample);
  sample.avalonFiles = yield* Avalon.avalonTurnFiles(testCase);
  const built = buildGeminiRequest(sample, {
    model: options.client.model,
    layout: options.layout,
    baseUrl: options.client.baseUrl,
    ...(options.client.maxOutputTokens === undefined
      ? {}
      : { maxOutputTokens: options.client.maxOutputTokens }),
  });

  const { calls, responses } = sample;
  const avalonLead = testCase.setup.world?.avalonLead === true;
  const outsideTriage = avalonSeatOf(testCase) === "outside-triage";
  const { textMustNot: _textMustNot, limits: _limits, ...callChecks } = testCase.expect;
  const stopsEarly = () =>
    !outsideTriage &&
    failedEarly(
      avalonLead ? callChecks : testCase.expect,
      { calls, text: avalonLead ? "" : Avalon.shownText(responses), stopReason },
      pastedText(testCase),
    );

  let maxSteps =
    outsideTriage || options.maxSteps === 0
      ? 40
      : Math.max(options.maxSteps, testCase.maxSteps ?? 0);
  let stopReason = "max_steps";
  let finalText = "";
  let followUp: ReturnType<typeof Avalon.replyFollowUp>;

  const nativeContents = [...built.nativeContents];
  const openaiMessages = [...built.openaiMessages];

  for (let step = 0; step < maxSteps; step++) {
    const turn = yield* callGeminiTurn(options.client, {
      system: built.system,
      tools: built.tools,
      nativeContents,
      openaiMessages,
      stepIndex: step,
    });
    addUsage(spent.usage, turn.usage);
    spent.usage.reasoning += turn.usage.reasoning_tokens;

    const blocks: Array<Block> = [
      ...turn.texts.map((t): Block => ({ type: "text", text: t })),
      ...turn.toolCalls.map((tc): Block => {
        const canonical = built.toolNameMap.get(tc.name) ?? tc.name;
        return { type: "tool_use", id: tc.id, name: canonical, input: tc.args };
      }),
    ];
    responses.push(blocks);

    if (built.mode === "native") {
      nativeContents.push({
        role: "model",
        parts:
          turn.rawModelParts && turn.rawModelParts.length > 0
            ? turn.rawModelParts
            : [{ text: turn.texts.join("\n\n") }],
      });
    } else if (turn.rawAssistantMessage) {
      openaiMessages.push(turn.rawAssistantMessage);
    }

    const uses = turn.toolCalls.map((tc) => ({
      type: "tool_use" as const,
      id: tc.id,
      name: built.toolNameMap.get(tc.name) ?? tc.name,
      input: tc.args,
    }));

    if (uses.length > 0) {
      const recorded = ranCalls(sample, step, uses);
      calls.push(...recorded);
    }

    if (uses.length === 0) {
      stopReason = turn.stopReason;
      finalText = turn.texts.join("\n\n");
      if (stopReason !== "end_turn" || followUp !== undefined) break;
      followUp = Avalon.replyFollowUp(sample, finalText);
      if (followUp === undefined) break;
      if (built.mode === "native") {
        nativeContents.push({ role: "user", parts: [{ text: followUp.prompt }] });
      } else {
        openaiMessages.push({ role: "user", content: followUp.prompt });
      }
      stopReason = "max_steps";
      maxSteps = Math.max(maxSteps, step + 3);
      continue;
    }

    if (stopsEarly()) {
      stopReason = "failed_early";
      break;
    }

    const nativeResponseParts: Array<Record<string, unknown>> = [];
    for (let idx = 0; idx < uses.length; idx++) {
      const use = uses[idx]!;
      const rawCall = turn.toolCalls[idx]!;
      const own = calls.find((call) => call.id === use.id);
      const result = settle(
        own,
        yield* answerToolCall(
          sample,
          options.shellConfig,
          Avalon.filledEvent(testCase, use, normalizeToolName),
        ),
      );
      const outputText = valueText(result.content);
      if (built.mode === "native") {
        nativeResponseParts.push({
          functionResponse: {
            name: rawCall.name,
            response: {
              output: outputText,
              ...(result.is_error === true ? { isError: true } : {}),
            },
          },
        });
      } else {
        openaiMessages.push({
          role: "tool",
          tool_call_id: rawCall.id,
          content: outputText,
        });
      }
    }
    if (built.mode === "native" && nativeResponseParts.length > 0) {
      nativeContents.push({ role: "user", parts: nativeResponseParts });
    }
  }

  const run: SampleRun = {
    calls,
    text: Avalon.shownText(responses),
    wroteText: Avalon.writtenText(responses),
    ...Avalon.avalonDelivery(sample),
    stopReason,
    finalText,
    linked: [...sample.linked],
  };

  let rubricResults: ReadonlyArray<Margin.Check> = [];
  if (testCase.expect.rubric !== undefined) {
    if (run.stopReason === "failed_early") {
      rubricResults = testCase.expect.rubric.checks.map((question) => ({
        check: `rubric ${question}`,
        pass: false,
        why: "not judged: the turn was cut off at a forbidden call",
      }));
    } else {
      const judgeRes = yield* callGeminiJudge(
        options.judgeModel,
        testCase.expect.rubric,
        rubricTurn(testCase, run, valueText),
        { apiKey: options.client.apiKey, baseUrl: options.client.baseUrl },
      );
      addUsage(spent.judgeUsage, judgeRes.usage);
      rubricResults = rubricChecks(testCase.expect.rubric, judgeRes.content);
    }
  }

  const checks = gradeReply(testCase, run, rubricResults);
  return {
    run,
    checks,
    outcome: Avalon.sampleOutcome(testCase, run, checks),
  };
});

/** Auto-discovers all `cases/avalon*.ndjson` files sorted alphabetically. */
export const discoverAvalonCaseFiles = (casesDir = NodePath.join(import.meta.dirname, "cases")) =>
  NodeFS.readdirSync(casesDir)
    .filter((name) => name.startsWith("avalon") && name.endsWith(".ndjson"))
    .toSorted()
    .map((name) => NodePath.join(casesDir, name));

const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(McpToolUseCase));
const decodeCapture = Schema.decodeUnknownEffect(Schema.fromJsonString(Capture));

const loadCases = (files: ReadonlyArray<string>): ReadonlyArray<McpToolUseCase> =>
  files.flatMap((file) =>
    NodeFS.readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .map((line, index) => {
        try {
          return decodeCase(line);
        } catch (cause) {
          throw new Error(`${file}:${index + 1}: invalid case`, { cause });
        }
      }),
  );

const buildBaseCache = Effect.fn("avalonGemini.buildBases")(function* (
  selected: ReadonlyArray<McpToolUseCase>,
  templatePath: string,
) {
  const bytes = NodeFS.readFileSync(templatePath);
  const raw = new TextDecoder().decode(
    templatePath.endsWith(".gz") ? NodeZlib.gunzipSync(bytes) : bytes,
  );
  const capture = yield* decodeCapture(raw);
  const bases = new Map<string, Base>();
  const keyOf = (testCase: McpToolUseCase) => {
    const { setup } = testCase;
    return `${setup.role}:${setup.world?.deviceAgentAccess !== false}:${setup.world?.browserAgentAccess !== false}:${setup.forge !== false}:${setup.world?.agentFeedback ?? "off"}:${Object.values(Avalon.avalonOptions(testCase)).join(",")}`;
  };
  for (const testCase of selected) {
    const key = keyOf(testCase);
    if (bases.has(key)) continue;
    const { setup } = testCase;
    bases.set(
      key,
      buildBase(capture.request.provider_native, {
        model: DEFAULT_BASE_TEMPLATE_MODEL,
        keepUserInstructions: false,
        subagent: setup.role === "delegated-child",
        nativeSubagent: setup.role === "native-subagent",
        forge: setup.forge !== false,
        ...Avalon.avalonOptions(testCase),
        deviceAccess: setup.world?.deviceAgentAccess !== false,
        browserAccess: setup.world?.browserAgentAccess !== false,
        agentFeedback: (setup.world?.agentFeedback ?? "off") as AgentFeedbackMode,
        arm: "tools",
      }),
    );
  }
  return (testCase: McpToolUseCase): Base => {
    const built = bases.get(keyOf(testCase))!;
    return Avalon.avalonDated(testCase, inWorldCwd(built, testCase.setup.world?.cwd));
  };
});

export const formatGeminiEstimate = (
  sizes: ReadonlyArray<{ readonly prefixChars: number; readonly messageChars: number }>,
  options: { readonly samples: number; readonly concurrency: number },
) => {
  const models = Object.keys(GEMINI_PRICES);
  const rows = models.map((model) =>
    estimate(model, GEMINI_PRICES[model]!, sizes, {
      samples: options.samples,
      concurrency: options.concurrency,
      shape: ASSUMED_SHAPE,
    }),
  );
  return estimateTable(rows, ASSUMED_SHAPE);
};

const spendUsd = (usages: ReadonlyArray<Usage>, model: string) => {
  const prices = GEMINI_PRICES[model] ?? GEMINI_PRICES[DEFAULT_GEMINI_MODEL]!;
  const sum = (key: keyof Usage) => usages.reduce((acc, u) => acc + u[key], 0);
  const input = sum("input");
  const output = sum("output");
  const cacheWrite = sum("cacheWrite");
  const cacheRead = sum("cacheRead");
  const cost =
    (input * prices.input +
      output * prices.output +
      cacheWrite * prices.cacheWrite +
      cacheRead * prices.cacheRead) /
    1_000_000;
  return {
    cost,
    tokens: `input ${input}, output ${output}, cacheWrite ${cacheWrite}, cacheRead ${cacheRead}`,
  };
};

const program = Effect.fn("avalonGemini.main")(function* () {
  const { values } = NodeUtil.parseArgs({
    options: {
      model: { type: "string", default: DEFAULT_GEMINI_MODEL },
      "judge-model": { type: "string", default: DEFAULT_GEMINI_JUDGE_MODEL },
      cases: { type: "string", multiple: true },
      case: { type: "string", multiple: true },
      samples: { type: "string", default: "1" },
      concurrency: { type: "string", default: "4" },
      "max-steps": { type: "string", default: "8" },
      "no-step-limit": { type: "boolean", default: false },
      "avalon-layout": { type: "string", default: "legacy" },
      "first-per-area": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      estimate: { type: "boolean", default: false },
      out: { type: "string" },
      template: { type: "string" },
    },
  });

  const model = values.model;
  const judgeModel = values["judge-model"];
  const samples = Number(values.samples);
  const concurrency = Number(values.concurrency);
  const maxSteps = values["no-step-limit"] ? 0 : Number(values["max-steps"]);
  const layout: SessionWire.AvalonLayout =
    values["avalon-layout"] === "session" ? "session" : "legacy";

  if (!Number.isSafeInteger(samples) || samples < 1)
    return yield* Effect.die(new Error("Use a positive integer for --samples."));
  if (!Number.isSafeInteger(concurrency) || concurrency < 1)
    return yield* Effect.die(new Error("Use a positive integer for --concurrency."));

  const caseFiles =
    values.cases && values.cases.length > 0 ? values.cases : discoverAvalonCaseFiles();
  const allCases = loadCases(caseFiles);
  const duplicates = allCases.filter(
    (one, idx) => allCases.findIndex(({ id }) => id === one.id) !== idx,
  );
  if (duplicates.length > 0)
    return yield* Effect.die(
      new Error(`Duplicate case ids: ${duplicates.map(({ id }) => id).join(", ")}`),
    );

  const wanted = values.case?.flatMap((ids) => ids.split(","));
  let matching = allCases.filter(
    ({ id, setup }) =>
      (wanted === undefined || wanted.includes(id)) &&
      (setup.harness === undefined || setup.harness === "claude"),
  );
  if (values["first-per-area"]) {
    matching = matching.filter(
      (one, idx) => matching.findIndex(({ area }) => area === one.area) === idx,
    );
  }
  if (matching.length === 0) return yield* Effect.die(new Error("No case matches selection."));

  const selected = yield* Effect.forEach(matching, (testCase) =>
    SessionWire.prepareEvalCase(testCase, "tools"),
  );
  const templatePath =
    values.template || NodePath.join(import.meta.dirname, "templates", "claude.json.gz");
  const baseFor = yield* buildBaseCache(selected, templatePath);

  const apiKey = Redacted.value(
    yield* Config.Redacted("GEMINI_API_KEY").pipe(Config.withDefault(Redacted.make(""))),
  );
  const baseUrl = yield* Config.String("GEMINI_BASE_URL").pipe(Config.withDefault(""));

  if (values["dry-run"] || values.estimate) {
    const problems: Array<string> = [];
    const sizes: Array<{ prefixChars: number; messageChars: number }> = [];
    const dryCases =
      layout === "session"
        ? selected.filter((testCase) => testCase.setup.carry !== undefined)
        : selected;
    for (const testCase of dryCases) {
      const sample = yield* prepareDrySample(testCase, baseFor(testCase));
      const built = buildGeminiRequest(sample, { model, layout, baseUrl });
      const encoded = yield* encodeJson(built.body);
      const tools = new Set(
        [...sample.tools, ...sample.base.deferred].map((tool) => normalizeToolName(tool.name)),
      );
      const unfilled = [...new Set(encoded.match(/\{\{[A-Z_]+\}\}/g) ?? [])].map(
        (placeholder) => `placeholder left unfilled: ${placeholder}`,
      );
      const gradingTools =
        testCase.setup.world?.avalonLead && avalonSeatOf(testCase) === undefined
          ? new Set([...tools, "avalon_send"])
          : tools;
      const forGrading = {
        ...testCase,
        expect: SessionWire.expectationsForLayout(testCase, "tools", layout),
      };
      const found = [
        ...caseProblems(forGrading, gradingTools),
        ...unfilled,
        ...avalonCaseProblems(testCase, tools),
      ];
      problems.push(...found.map((problem) => `${testCase.id}: ${problem}`));
      sizes.push({
        prefixChars: built.system.length + (yield* encodeJson(built.tools)).length,
        messageChars: (yield* encodeJson(
          built.mode === "openai" ? built.openaiMessages : built.nativeContents,
        )).length,
      });
    }
    if (problems.length > 0)
      return yield* Effect.die(new Error(`Malformed cases:\n${problems.join("\n")}`));
    process.stdout.write(
      `${formatGeminiEstimate(sizes, { samples, concurrency })}\n` +
        `GEMINI DRY RUN PASS: ${dryCases.length} cases across ${caseFiles.length} file(s) built cleanly for ${model} (${layout}, ${baseUrl ? "openai-compat" : "native"}).\n`,
    );
    return;
  }

  if ((!apiKey && !baseUrl) || !values.out) {
    return yield* Effect.die(
      new Error("Set GEMINI_API_KEY (or GEMINI_BASE_URL) and pass --out <directory>."),
    );
  }

  const outDir = values.out;
  NodeFS.mkdirSync(outDir, { recursive: true });

  const commit = Option.getOrElse(
    Option.liftThrowable(() =>
      NodeChildProcess.execFileSync("git", ["describe", "--always", "--dirty"], {
        encoding: "utf8",
      }).trim(),
    )(),
    () => "unknown",
  );
  const templateHash = Gate.hash(NodeFS.readFileSync(templatePath));
  const graderHash = Gate.hash(Gate.graderSourcesForRun().join("\0"));

  const manifestCases: Record<string, { case: string; request: string }> = {};
  for (const testCase of selected) {
    const drySample = yield* prepareDrySample(testCase, baseFor(testCase));
    const built = buildGeminiRequest(drySample, { model, layout, baseUrl });
    manifestCases[testCase.id] = {
      case: Gate.hash(yield* encodeJson(testCase)),
      request: Gate.hash(yield* encodeJson(built.body)),
    };
  }
  const manifest: Gate.RunManifest = {
    avalonLayout: layout,
    arm: "tools",
    commit,
    model,
    effort: "default",
    harness: "gemini",
    shellModel: judgeModel,
    maxSteps,
    userInstructions: "drop",
    template: templateHash,
    grader: graderHash,
    samples,
    topUp: samples,
    text: Gate.hash(
      Object.entries(manifestCases)
        .map(([id, entry]) => `${id}:${entry.request}`)
        .join("\n"),
    ),
    cases: manifestCases,
  };
  const manifestJson = yield* encodeJson(manifest);
  NodeFS.writeFileSync(NodePath.join(outDir, "run.json"), `${manifestJson}\n`);

  const clientConfig: GeminiClientConfig = { model, apiKey, baseUrl };
  const shellConfig: RunConfig = {
    apiKey: "",
    model: DEFAULT_BASE_TEMPLATE_MODEL,
    effort: "medium",
    avalonLayout: layout,
    maxSteps,
    shellModel: "claude-haiku-5-5",
  };

  const inFlight = yield* Semaphore.make(concurrency);
  const rows: Array<
    Record<string, unknown> & {
      id: string;
      pass: boolean;
      error?: string;
      usage: GeminiUsage;
      shellUsage: GeminiUsage;
    }
  > = [];

  const runOne = (testCase: McpToolUseCase) => {
    const spent = { usage: emptyGeminiUsage(), judgeUsage: emptyGeminiUsage() };
    const forGrading: McpToolUseCase = {
      ...testCase,
      expect: SessionWire.expectationsForLayout(testCase, "tools", layout),
    };
    return runGeminiSample(
      forGrading,
      {
        client: clientConfig,
        base: baseFor(testCase),
        layout,
        maxSteps,
        judgeModel,
        shellConfig,
      },
      spent,
    ).pipe(
      Effect.timed,
      inFlight.withPermits(1),
      Effect.matchCause({
        onFailure: (cause) => ({
          id: testCase.id,
          kind: testCase.kind,
          pattern: testCase.pattern,
          model,
          pass: false,
          error: Cause.pretty(cause).replaceAll(apiKey || "\0", "[redacted]"),
          usage: spent.usage,
          shellUsage: spent.judgeUsage,
        }),
        onSuccess: ([elapsed, result]) => ({
          id: testCase.id,
          kind: testCase.kind,
          pattern: testCase.pattern,
          model,
          latencyMs: Duration.toMillis(elapsed),
          ...result.outcome,
          checks: result.checks,
          ...result.run,
          usage: spent.usage,
          shellUsage: spent.judgeUsage,
        }),
      }),
      Effect.tap((row) =>
        encodeJson(row).pipe(
          Effect.tap((line) =>
            Effect.sync(() => {
              rows.push(row);
              NodeFS.appendFileSync(NodePath.join(outDir, "results.jsonl"), `${line}\n`);
              const status =
                "error" in row && row.error !== undefined ? "ERROR" : row.pass ? "PASS" : "FAIL";
              process.stderr.write(`${row.id}: ${status}\n`);
            }),
          ),
        ),
      ),
    );
  };

  const jobs = selected.flatMap((testCase) => Array.from({ length: samples }, () => testCase));
  yield* Effect.forEach(jobs, runOne, { concurrency: "unbounded" });

  const finished = rows.filter((row) => row.error === undefined);
  const passed = finished.filter((row) => row.pass);
  const agentSpend = spendUsd(
    rows.map((r) => r.usage),
    model,
  );
  const judgeSpend = spendUsd(
    rows.map((r) => r.shellUsage),
    judgeModel,
  );
  const summary = [
    `# Gemini MCP tool-use eval (${model})`,
    "",
    `- Cases: ${selected.length}, samples per case: ${samples}, layout: ${layout}`,
    `- Pass: ${passed.length}/${finished.length} (${finished.length === 0 ? "0%" : `${Math.round((passed.length / finished.length) * 100)}%`}), errored: ${rows.length - finished.length}`,
    `- Estimated cost: $${(agentSpend.cost + judgeSpend.cost).toFixed(4)} (agent ${agentSpend.tokens}; judge ${judgeModel}: ${judgeSpend.tokens})`,
    "",
  ].join("\n");
  NodeFS.writeFileSync(NodePath.join(outDir, "summary.md"), summary);
  process.stdout.write(summary);
  if (passed.length < finished.length || finished.length < rows.length) process.exitCode = 1;
});

if (import.meta.main) {
  program().pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer, PlatformNodeCrypto.layer),
    ),
    NodeRuntime.runMain,
  );
}
