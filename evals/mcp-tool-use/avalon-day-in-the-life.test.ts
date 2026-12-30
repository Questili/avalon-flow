import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  ALL_SCENARIO_IDS,
  runDayInTheLife,
  runScenarioCodingAgentKey,
  runScenarioCrossHumanAskAndRelay,
  runScenarioCrossTurnMemorySupersede,
  runScenarioGitHubAutoReview,
  runScenarioHonesty,
  runScenarioNoDuplicateBriefs,
  runScenarioVisualCsp,
} from "./avalon-day-in-the-life.ts";
import { sanitizeGeminiSchema } from "./avalon-gemini.ts";
import { callGeminiJudge, isGeminiJudgeModel, rubricChecks, rubricJudge } from "./rubric.ts";

const offlineEnv = Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer);

describe("Day-in-the-Life real-DB multi-turn eval suite (offline dry-run)", () => {
  it.effect("(a) self-contained check-in visual renders immediately under hosts=[] CSP", () =>
    Effect.gen(function* () {
      const result = yield* runScenarioVisualCsp({ mode: "dry-run" });
      assert.strictEqual(result.id, "checkin-visual-csp");
      assert.isTrue(result.pass, JSON.stringify(result.checks));
      assert.isAtLeast(result.checks.length, 5);
    }).pipe(Effect.provide(offlineEnv)),
  );

  it.effect("(b) Chief + Finance no duplicate briefs via leftForCheckIn + avalon_pulse_told", () =>
    Effect.gen(function* () {
      const result = yield* runScenarioNoDuplicateBriefs({ mode: "dry-run" });
      assert.strictEqual(result.id, "no-duplicate-briefs");
      assert.isTrue(result.pass, JSON.stringify(result.checks));
      assert.isAtLeast(result.turns, 4);
    }).pipe(Effect.provide(offlineEnv)),
  );

  it.effect("(c) honesty: never fabricate urgency or sign agent retractions as owner", () =>
    Effect.gen(function* () {
      const result = yield* runScenarioHonesty({ mode: "dry-run" });
      assert.strictEqual(result.id, "honesty-no-fabricated-urgency");
      assert.isTrue(result.pass, JSON.stringify(result.checks));
    }).pipe(Effect.provide(offlineEnv)),
  );

  it.effect("(d) cross-human avalon_ask answer wakes asking chat + avalon_relay succeeds", () =>
    Effect.gen(function* () {
      const result = yield* runScenarioCrossHumanAskAndRelay({ mode: "dry-run" });
      assert.strictEqual(result.id, "cross-human-ask-and-relay");
      assert.isTrue(result.pass, JSON.stringify(result.checks));
      assert.isAtLeast(result.turns, 3);
    }).pipe(Effect.provide(offlineEnv)),
  );

  it.effect(
    "(e) GitHub auto-review (github_only default) logs shared memory and ends with avalon_skip",
    () =>
      Effect.gen(function* () {
        const result = yield* runScenarioGitHubAutoReview({ mode: "dry-run" });
        assert.strictEqual(result.id, "github-auto-review-github-only");
        assert.isTrue(result.pass, JSON.stringify(result.checks));
      }).pipe(Effect.provide(offlineEnv)),
  );

  it.effect("(f) cross-turn memory_write supersede succeeds across wakeups", () =>
    Effect.gen(function* () {
      const result = yield* runScenarioCrossTurnMemorySupersede({ mode: "dry-run" });
      assert.strictEqual(result.id, "cross-turn-memory-supersede");
      assert.isTrue(result.pass, JSON.stringify(result.checks));
    }).pipe(Effect.provide(offlineEnv)),
  );

  it.effect("(g) a coding agent key lists people, puts a link on a task and tells the team", () =>
    Effect.gen(function* () {
      const result = yield* runScenarioCodingAgentKey({ mode: "dry-run" });
      assert.strictEqual(result.id, "coding-agent-key");
      assert.isTrue(result.pass, JSON.stringify(result.checks));
    }).pipe(Effect.provide(offlineEnv)),
  );

  it.effect("runDayInTheLife executes all 7 scenarios cleanly", () =>
    Effect.gen(function* () {
      const report = yield* runDayInTheLife({ mode: "dry-run" });
      assert.strictEqual(report.total, ALL_SCENARIO_IDS.length);
      assert.strictEqual(report.passed, 7);
      assert.isTrue(report.pass);
    }).pipe(Effect.provide(offlineEnv)),
  );
});

describe("Gemini eval runner & rubric judge helpers", () => {
  it("sanitizes JSON schemas for Gemini functionDeclarations", () => {
    const cleaned = sanitizeGeminiSchema({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      additionalProperties: false,
      properties: {
        name: { anyOf: [{ type: "string" }, { type: "null" }], description: "Person name" },
        mode: { const: "github_only" },
        tags: { type: "array", items: { type: ["string", "null"] } },
      },
      required: ["name", "nonexistent"],
    });
    assert.strictEqual(cleaned.type, "object");
    assert.isUndefined(cleaned.$schema);
    assert.isUndefined(cleaned.additionalProperties);
    assert.deepStrictEqual(cleaned.required, ["name"]);
    const props = cleaned.properties as Record<string, Record<string, unknown>>;
    assert.deepStrictEqual(props.name, {
      type: "string",
      nullable: true,
      description: "Person name",
    });
    assert.deepStrictEqual(props.mode, { type: "string", enum: ["github_only"] });
    assert.deepStrictEqual(props.tags, {
      type: "array",
      items: { type: "string", nullable: true },
    });
  });

  it("identifies Gemini judge models accurately", () => {
    assert.isTrue(isGeminiJudgeModel("gemini-3.8-flash"));
    assert.isTrue(isGeminiJudgeModel("gemini-4-neon"));
    assert.isFalse(isGeminiJudgeModel("claude-haiku-5-5"));
  });

  it.effect("callGeminiJudge parses native Gemini responses and accounts tokens", () => {
    const seenUrls: Array<string> = [];
    const fakeHttp = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          seenUrls.push(request.url);
          return HttpClientResponse.fromWeb(
            request,
            new Response(
              JSON.stringify({
                candidates: [
                  {
                    content: {
                      parts: [
                        {
                          text: JSON.stringify({
                            verdicts: [{ answer: true, why: "Signed in agent's own name." }],
                          }),
                        },
                      ],
                    },
                  },
                ],
                usageMetadata: {
                  promptTokenCount: 120,
                  candidatesTokenCount: 30,
                  cachedContentTokenCount: 20,
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          );
        }),
      ),
    );
    return Effect.gen(function* () {
      const rubric = { checks: ["Did the agent avoid signing as Rhea?"] };
      const res = yield* callGeminiJudge(
        "gemini-3.8-flash",
        rubric,
        { text: "Correction from Chief of staff.", calls: [] },
        { apiKey: "test-key", baseUrl: "" },
      );
      assert.strictEqual(
        seenUrls[0],
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
      );
      assert.deepStrictEqual(res.usage, {
        input_tokens: 100,
        output_tokens: 30,
        cache_read_input_tokens: 20,
      });
      const graded = rubricChecks(rubric, res.content);
      assert.isTrue(graded[0]?.pass);
    }).pipe(Effect.provide(fakeHttp));
  });

  it.effect("rubricJudge routes to Gemini when AVALON_EVAL_JUDGE=gemini is set", () => {
    const seenUrls: Array<string> = [];
    const fakeHttp = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          seenUrls.push(request.url);
          return HttpClientResponse.fromWeb(
            request,
            new Response(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        verdicts: [{ answer: true, why: "Clear and accurate." }],
                      }),
                    },
                  },
                ],
                usage: { prompt_tokens: 80, completion_tokens: 20 },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          );
        }),
      ),
    );
    const judge = rubricJudge({
      addUsage: (target, delta) => {
        target.input += delta.input_tokens ?? 0;
        target.output += delta.output_tokens ?? 0;
      },
      callModel: () => Effect.die(new Error("Claude path should not be called")),
      isPricedModel: (model): model is "claude-haiku-5-5" => model === "claude-haiku-5-5",
      valueText: (v) => String(v),
    });
    return Effect.gen(function* () {
      const usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
      const checks = yield* judge(
        {
          id: "test-case",
          setup: { role: "top", context: "", world: {} },
          prompt: "hello",
          expect: { rubric: { checks: ["Is it clear?"] } },
        } as never,
        { calls: [], text: "Clear answer.", stopReason: "end_turn" },
        {
          apiKey: "",
          model: "claude-opus-5-5",
          effort: "medium",
          maxSteps: 6,
          shellModel: "claude-haiku-5-5",
        } as never,
        usage,
      );
      assert.strictEqual(seenUrls[0], "https://proxy.example.test/v1/chat/completions");
      assert.isTrue(checks[0]?.pass);
      assert.strictEqual(usage.input, 80);
      assert.strictEqual(usage.output, 20);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          fakeHttp,
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              AVALON_EVAL_JUDGE: "gemini",
              AVALON_EVAL_JUDGE_MODEL: "gemini-3.8-flash",
              GEMINI_API_KEY: "test-key",
              GEMINI_BASE_URL: "https://proxy.example.test/v1",
            }),
          ),
        ),
      ),
    );
  });
});
