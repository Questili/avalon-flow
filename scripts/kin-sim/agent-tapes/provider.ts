// @effect-diagnostics globalFetch:off extendsNativeError:off - one explicitly requested fixture model turn.
import { fixtureTools, instructions, type Prompt } from "./prompts.ts";

export const freeModels = [
  "opencode/seaglass-alpha-free",
  "opencode/subq-savant-1.4-free",
  "opencode/tinsel-alpha-free",
] as const;
export type FreeModel = (typeof freeModels)[number];
export function freeModel(value: string): FreeModel {
  const model = freeModels.find((id) => id === value);
  if (model === undefined)
    throw new Error("Select one of the three explicitly allowlisted free models");
  return model;
}

type FailureKind = "payment" | "rate-limit" | "network" | "protocol" | "provider";
export class ProviderFailure extends Error {
  readonly kind: FailureKind;
  readonly status: number | undefined;
  constructor(kind: FailureKind, status?: number) {
    super(`OpenCode ${kind}${status === undefined ? "" : ` (HTTP ${status})`}`);
    this.kind = kind;
    this.status = status;
  }
}

type Json = Record<string, unknown>;
const row = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const str = (value: unknown) => (typeof value === "string" ? value : "");
const nonnegative = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

export interface Chunk {
  readonly atMs: number;
  readonly text: string;
}
export interface ModelCall {
  readonly atMs: number;
  readonly name: string;
  readonly arguments: string;
}
export interface Generation {
  readonly chunks: ReadonlyArray<Chunk>;
  readonly calls: ReadonlyArray<ModelCall>;
  readonly firstTextMs: number | null;
  readonly elapsedMs: number;
  readonly outputTokens: number | null;
  readonly tokensPerSecond: number | null;
  readonly finish: string;
}

function reportedCost(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(reportedCost);
  return Object.entries(row(value)).some(
    ([key, part]) =>
      (/^(?:cost(?:_usd)?|total_cost|usage_cost|billing_amount|charge)$/i.test(key) &&
        Number(part) > 0) ||
      reportedCost(part),
  );
}

function checkError(value: unknown, status?: number): never {
  const detail = JSON.stringify(value) ?? "";
  if (
    status === 402 ||
    /subscrib|payment|billing|insufficient.credit|add funds|purchase|paid plan|upgrade to|buy credit/i.test(
      detail,
    )
  )
    throw new ProviderFailure("payment", status);
  if (status === 429 || /rate.limit|too many requests|free usage limit/i.test(detail))
    throw new ProviderFailure("rate-limit", status);
  throw new ProviderFailure("provider", status);
}

async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const text = new TextDecoder();
  let buffer = "";
  const normal = (data: string): unknown => {
    if (data === "[DONE]") return data;
    try {
      return JSON.parse(data) as unknown;
    } catch {
      throw new ProviderFailure("protocol");
    }
  };
  try {
    while (true) {
      const chunk = await reader.read();
      buffer += chunk.done ? text.decode() : text.decode(chunk.value, { stream: true });
      let end: RegExpExecArray | null;
      while ((end = /\r?\n\r?\n/.exec(buffer)) !== null) {
        const data = buffer
          .slice(0, end.index)
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        buffer = buffer.slice(end.index + end[0].length);
        if (data !== "") yield normal(data);
      }
      if (buffer.length > 1_000_000) throw new ProviderFailure("protocol");
      if (chunk.done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function generate(
  model: FreeModel,
  prompt: Prompt,
  fetcher: typeof fetch = fetch,
  clock: () => number = () => performance.now(),
): Promise<Generation> {
  freeModel(model);
  const responses = model === "opencode/tinsel-alpha-free";
  const target = model.slice("opencode/".length);
  const tools = fixtureTools.map((tool) =>
    responses ? { type: "function", ...tool, strict: false } : { type: "function", function: tool },
  );
  const started = clock();
  const at = () => Math.round(clock() - started);
  const request = {
    model: target,
    stream: true,
    tools,
    ...(responses
      ? {
          input: prompt.text,
          instructions: instructions(prompt.agent),
          max_output_tokens: 2_048,
          store: false,
        }
      : {
          messages: [
            { role: "system", content: instructions(prompt.agent) },
            { role: "user", content: prompt.text },
          ],
          max_tokens: 2_048,
          stream_options: { include_usage: true },
        }),
  };
  const response = await fetcher(
    `https://opencode.ai/inference/openai/v1/${responses ? "responses" : "chat/completions"}`,
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(90_000),
      headers: {
        authorization: "Bearer public",
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify(request),
    },
  ).catch(() => {
    throw new ProviderFailure("network");
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    checkError(detail, response.status);
  }
  if (
    response.body === null ||
    !response.headers.get("content-type")?.includes("text/event-stream")
  )
    throw new ProviderFailure("protocol");

  const chunks: Array<Chunk> = [];
  const calls = new Map<number, { atMs: number; name: string; arguments: string }>();
  const callAt = (index: unknown) => {
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= 64)
      throw new ProviderFailure("protocol");
    let slot = calls.get(index);
    if (slot === undefined) {
      slot = { atMs: at(), name: "", arguments: "" };
      calls.set(index, slot);
    }
    return slot;
  };
  const addText = (text: unknown) => {
    if (typeof text === "string" && text !== "") chunks.push({ atMs: at(), text });
  };
  let completion: string | undefined;
  let outputTokens: number | undefined;
  let lastOutput = 0;
  let firstOutput: number | undefined;
  let eventCount = 0;
  try {
    for await (const event of events(response.body)) {
      if (event === "[DONE]") break;
      const frame = row(event);
      if (++eventCount > 20_000) throw new ProviderFailure("protocol");
      if (reportedCost(frame)) throw new ProviderFailure("payment");
      if (frame.error !== undefined || frame.type === "error" || frame.type === "response.failed")
        checkError(frame.error ?? row(frame.response).error ?? frame);
      const outcome = row(frame.response);
      const reportedModel = str(frame.model ?? outcome.model);
      if (reportedModel !== "" && reportedModel !== target && reportedModel !== model)
        throw new ProviderFailure("protocol");
      const before = chunks.length;
      let generated = false;
      if (responses) {
        switch (frame.type) {
          case "response.output_text.delta":
          case "response.refusal.delta":
            addText(frame.delta);
            break;
          case "response.output_item.added":
          case "response.output_item.done": {
            const item = row(frame.item);
            if (item.type !== "function_call") break;
            const call = callAt(frame.output_index);
            call.name = str(item.name);
            if (typeof item.arguments === "string" && item.arguments !== "")
              call.arguments = item.arguments;
            generated = frame.type === "response.output_item.added";
            break;
          }
          case "response.function_call_arguments.delta":
            callAt(frame.output_index).arguments += str(frame.delta);
            generated = true;
            break;
          case "response.completed":
          case "response.incomplete":
            outputTokens = nonnegative(row(outcome.usage).output_tokens);
            completion =
              str(row(outcome.incomplete_details).reason) || str(outcome.status) || str(frame.type);
            break;
        }
      } else {
        outputTokens = nonnegative(row(frame.usage).completion_tokens) ?? outputTokens;
        const choice = row(Array.isArray(frame.choices) ? frame.choices[0] : undefined);
        const delta = row(choice.delta);
        addText(delta.content);
        addText(delta.refusal);
        if (Array.isArray(delta.tool_calls))
          for (const value of delta.tool_calls) {
            const update = row(value);
            const part = row(update.function);
            const call = callAt(update.index);
            call.name += str(part.name);
            call.arguments += str(part.arguments);
            generated = true;
          }
        if (typeof choice.finish_reason === "string") completion = choice.finish_reason;
      }
      if (generated || chunks.length !== before) {
        lastOutput = at();
        firstOutput ??= lastOutput;
      }
    }
  } catch (error) {
    if (error instanceof ProviderFailure) throw error;
    throw new ProviderFailure("network");
  }
  if (completion === undefined) throw new ProviderFailure("protocol");
  const elapsedMs = at();
  const generationMs = lastOutput - (firstOutput ?? lastOutput);
  return {
    chunks,
    calls: [...calls.values()],
    firstTextMs: chunks[0]?.atMs ?? null,
    elapsedMs,
    outputTokens: outputTokens ?? null,
    tokensPerSecond:
      outputTokens === undefined || generationMs <= 0 ? null : (outputTokens * 1000) / generationMs,
    finish: completion,
  };
}
