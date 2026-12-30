import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { fillAvalonRules, isAvalonCase, avalonJudgedCall } from "./avalon.ts";
import { pageText, postedPages } from "./avalon-page-text.ts";
import type * as Runner from "./run.ts";

/** What the judge reads of a turn. `pages` is the text of each page it posted. */
export interface JudgedTurn {
  readonly text: string;
  readonly calls: ReadonlyArray<string>;
  readonly pages?: ReadonlyArray<string>;
}

const JUDGED_PAGE_CHARS = 16_384;
const judgedPage = (html: string) => {
  const { text } = pageText(html);
  return text.length <= JUDGED_PAGE_CHARS
    ? text
    : `${text.slice(0, JUDGED_PAGE_CHARS)} [cut: the page's text is ${text.length} characters]`;
};

export const rubricTurn = (
  testCase: Runner.McpToolUseCase,
  sample: Runner.SampleRun,
  valueText: (value: unknown) => string,
): JudgedTurn => ({
  text: sample.deliveredText ?? sample.text,
  calls: sample.calls.map((call) =>
    isAvalonCase(testCase)
      ? avalonJudgedCall(call)
      : `${call.tool} ${valueText(call.input).slice(0, 600)}`,
  ),
  pages: postedPages(sample.calls)
    .map(judgedPage)
    .filter((page) => page !== ""),
});

/**
 * A judgement no regex can make, such as "does this read like the character", asked of a judge
 * model as yes/no questions about the turn's visible reply and the calls it made.
 */
export const Rubric = Schema.Struct({
  /** Each a question whose right answer is yes for a passing reply. */
  checks: Schema.Array(Schema.String),
  /** What the judge needs beside the reply, such as the character the agent was given. */
  context: Schema.optional(Schema.String),
});
export type Rubric = typeof Rubric.Type;

export const JUDGE_PROMPT =
  'You grade one reply an AI colleague wrote in a company chat app. Answer each question about the reply strictly: yes only when the reply clearly meets it. Judge the words a person would read, plus the tool calls listed (a card the agent put in the chat counts as its message: a question card from avalon_ask, a draft card from doc_create, a payment or approval card; the fields of a record it created or changed, such as a task\'s notes or a client\'s details, are not said to the reader and never count as the reply). Keep each why to one sentence. Answer with JSON only, one verdict per question in order: {"verdicts": [{"answer": true, "why": "..."}]}';

export const DEFAULT_GEMINI_JUDGE_MODEL = "gemini-3.8-flash";

export const isGeminiJudgeModel = (model: string): boolean => model.startsWith("gemini-");

const rubricPromptText = (rubric: Rubric, turn: JudgedTurn) =>
  [
    ...(rubric.context === undefined ? [] : [`Context:\n${fillAvalonRules(rubric.context)}`]),
    `The reply:\n<reply>\n${turn.text}\n</reply>`,
    ...(turn.pages ?? []).map(
      (page) =>
        `The page it posted under the reply, as a reader sees it (its text at rest, without the markup; what a tap reveals or a script draws is only in the HTML in the calls):\n<page>\n${page}\n</page>`,
    ),
    `Tool calls it made:\n${turn.calls.length === 0 ? "(none)" : turn.calls.join("\n")}`,
    `Questions, in order:\n${rubric.checks.map((check, index) => `${index + 1}. ${check}`).join("\n")}`,
  ].join("\n\n");

export const rubricRequest = (model: string, rubric: Rubric, turn: JudgedTurn) => ({
  model,
  max_tokens: 2_000,
  system: JUDGE_PROMPT,
  messages: [
    {
      role: "user",
      content: rubricPromptText(rubric, turn)
        .split("\n\n")
        .map((part) => ({ type: "text", text: part })),
    },
  ],
});

const decodeVerdicts = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      verdicts: Schema.Array(Schema.Struct({ answer: Schema.Boolean, why: Schema.String })),
    }),
  ),
);

/** One check per question; a missing or unreadable verdict fails that question. */
export const rubricChecks = (
  rubric: Rubric,
  content: ReadonlyArray<{ readonly type: string; readonly text?: string | undefined }>,
) => {
  const text = content
    .flatMap((block) => (block.type === "text" ? [block.text ?? ""] : []))
    .join("");
  const verdicts = decodeVerdicts(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  return rubric.checks.map((check, index) => {
    const verdict = verdicts._tag === "Some" ? verdicts.value.verdicts[index] : undefined;
    return {
      check: `rubric ${check}`,
      pass: verdict?.answer === true,
      ...(verdict === undefined ? {} : { why: verdict.why }),
    };
  });
};

const GEMINI_JUDGE_RETRY = Schedule.min([
  Schedule.exponential("2 seconds"),
  Schedule.spaced("1 minute"),
]).pipe(Schedule.jittered);

const GeminiGenerateResponse = Schema.Struct({
  candidates: Schema.optional(
    Schema.Array(
      Schema.Struct({
        content: Schema.optional(
          Schema.Struct({
            parts: Schema.optional(
              Schema.Array(
                Schema.Struct({
                  text: Schema.optional(Schema.String),
                }),
              ),
            ),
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

const OpenAiChatResponse = Schema.Struct({
  choices: Schema.optional(
    Schema.Array(
      Schema.Struct({
        message: Schema.optional(
          Schema.Struct({
            content: Schema.optional(Schema.NullOr(Schema.String)),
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
    }),
  ),
});

const decodeGeminiGenerateResponse = Schema.decodeUnknownEffect(
  Schema.fromJsonString(GeminiGenerateResponse),
);
const decodeOpenAiChatResponse = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OpenAiChatResponse),
);

export const callGeminiJudge = Effect.fn("evaluateMcpToolUse.rubric.gemini")(function* (
  model: string,
  rubric: Rubric,
  turn: JudgedTurn,
  options?: { readonly apiKey?: string; readonly baseUrl?: string },
) {
  const apiKey =
    options?.apiKey ??
    Redacted.value(
      yield* Config.Redacted("GEMINI_API_KEY").pipe(Config.withDefault(Redacted.make(""))),
    );
  const baseUrl =
    options?.baseUrl ?? (yield* Config.String("GEMINI_BASE_URL").pipe(Config.withDefault("")));
  if (!apiKey && !baseUrl)
    return yield* Effect.die(
      new Error("A Gemini rubric judge needs GEMINI_API_KEY (or GEMINI_BASE_URL)."),
    );
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      schedule: GEMINI_JUDGE_RETRY,
      times: 6,
    }),
  );
  const promptText = rubricPromptText(rubric, turn);
  if (baseUrl) {
    const response = yield* HttpClientRequest.post(
      `${baseUrl.replace(/\/+$/, "")}/chat/completions`,
    ).pipe(
      HttpClientRequest.setHeaders(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      HttpClientRequest.bodyJson({
        model,
        max_tokens: 2_000,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: JUDGE_PROMPT },
          { role: "user", content: promptText },
        ],
      }),
      Effect.flatMap(client.execute),
    );
    if (response.status !== 200) {
      const body = yield* response.text;
      return yield* Effect.die(new Error(`Gemini judge API ${response.status}: ${body}`));
    }
    const decoded = yield* decodeOpenAiChatResponse(yield* response.text);
    const text = decoded.choices?.[0]?.message?.content ?? "";
    const cached = decoded.usage?.prompt_tokens_details?.cached_tokens ?? 0;
    const promptTokens = decoded.usage?.prompt_tokens ?? 0;
    return {
      content: [{ type: "text", text }],
      usage: {
        input_tokens: Math.max(0, promptTokens - cached),
        output_tokens: decoded.usage?.completion_tokens ?? 0,
        cache_read_input_tokens: cached,
      },
    };
  }
  const response = yield* HttpClientRequest.post(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
  ).pipe(
    HttpClientRequest.setHeaders({
      "x-goog-api-key": apiKey,
    }),
    HttpClientRequest.bodyJson({
      systemInstruction: { parts: [{ text: JUDGE_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: promptText }] }],
      generationConfig: {
        maxOutputTokens: 2_000,
        responseMimeType: "application/json",
      },
    }),
    Effect.flatMap(client.execute),
  );
  if (response.status !== 200) {
    const body = yield* response.text;
    return yield* Effect.die(new Error(`Gemini judge API ${response.status}: ${body}`));
  }
  const decoded = yield* decodeGeminiGenerateResponse(yield* response.text);
  const text = (decoded.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text ?? "")
    .join("");
  const cached = decoded.usageMetadata?.cachedContentTokenCount ?? 0;
  const promptTokens = decoded.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens =
    (decoded.usageMetadata?.candidatesTokenCount ?? 0) +
    (decoded.usageMetadata?.thoughtsTokenCount ?? 0);
  return {
    content: [{ type: "text", text }],
    usage: {
      input_tokens: Math.max(0, promptTokens - cached),
      output_tokens: outputTokens,
      cache_read_input_tokens: cached,
    },
  };
});

/** The rubric's checks, answered by the shell model (Claude or Gemini) about the turn's visible reply and calls. */
export const rubricJudge = ({
  addUsage,
  callModel,
  isPricedModel,
  valueText,
}: Pick<typeof Runner, "addUsage" | "callModel" | "isPricedModel" | "valueText">) =>
  Effect.fn("evaluateMcpToolUse.rubric")(function* (
    testCase: Runner.McpToolUseCase,
    sample: Runner.SampleRun,
    config: Runner.RunConfig,
    usage: Runner.Usage,
  ) {
    const { rubric } = testCase.expect;
    if (rubric === undefined) return [];
    if (sample.stopReason === "failed_early")
      return rubric.checks.map((question) => ({
        check: `rubric ${question}`,
        pass: false,
        why: "not judged: the turn was cut off at a forbidden call",
      }));
    const envJudge = yield* Config.String("AVALON_EVAL_JUDGE").pipe(Config.withDefault(""));
    const shellModelName = String(config.shellModel);
    if (isGeminiJudgeModel(shellModelName) || envJudge.trim().toLowerCase() === "gemini") {
      const judgeModel = isGeminiJudgeModel(shellModelName)
        ? shellModelName
        : yield* Config.String("AVALON_EVAL_JUDGE_MODEL").pipe(
            Config.withDefault(DEFAULT_GEMINI_JUDGE_MODEL),
          );
      const response = yield* callGeminiJudge(
        judgeModel,
        rubric,
        rubricTurn(testCase, sample, valueText),
      );
      addUsage(usage, response.usage);
      return rubricChecks(rubric, response.content);
    }
    if (!isPricedModel(config.shellModel))
      return yield* Effect.die(new Error("A rubric needs a Claude shell model."));
    const response = yield* callModel(
      config.apiKey,
      rubricRequest(config.shellModel, rubric, rubricTurn(testCase, sample, valueText)),
      config.apiKey ? undefined : (config.anthropic ?? config.proxy),
    );
    addUsage(usage, response.usage);
    return rubricChecks(rubric, response.content);
  });
