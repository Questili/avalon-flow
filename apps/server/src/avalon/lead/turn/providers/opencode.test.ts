import { assert, it } from "@effect/vitest";
import type { ToolPart } from "@opencode-ai/sdk/v2";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import { PAGE_NOT_GIVEN } from "../../../sales/text.ts";
import { SESSION_REFUSAL } from "../../Audience.ts";
import type { AvalonSessionPlan } from "../session.ts";
import { makeOpenCodeWebLinkTracker, refusal } from "./opencode.ts";

const makePlan = (overrides: Partial<AvalonSessionPlan> = {}): AvalonSessionPlan => ({
  seat: "owner",
  abilities: "shellAndFiles",
  thread: ThreadId.make(`${STORED_ID.prefix}tech`),
  instructions: undefined,
  shell: undefined,
  nativeSearch: true,
  refusal: Effect.undefined,
  webSearch: Effect.undefined,
  webRead: () => Effect.undefined,
  providerWebSearch: Effect.undefined,
  providerWebFetch: () => Effect.succeed({ refusal: SESSION_REFUSAL.none }),
  recordWebLinks: () => Effect.void,
  ...overrides,
});

it.effect.each(["grep", "glob", "read"])(
  "%s checks the target, not a search pattern",
  (permission) =>
    Effect.gen(function* () {
      const checked: unknown[] = [];
      const plan = makePlan({
        fileRead: (path) =>
          Effect.sync(() => {
            checked.push(path);
            return path === "/private" ? SESSION_REFUSAL.outside : undefined;
          }),
      });
      const ask = (path?: string) =>
        refusal(plan, {
          id: "req",
          sessionID: "native",
          permission,
          always: [],
          patterns: permission === "read" ? (path === undefined ? [] : [path]) : ["*.ts"],
          metadata: path === undefined ? {} : { path },
        });
      assert.strictEqual(yield* ask(), SESSION_REFUSAL.none);
      assert.strictEqual(yield* ask(" "), SESSION_REFUSAL.none);
      assert.strictEqual(yield* ask("/private"), SESSION_REFUSAL.outside);
      assert.isUndefined(yield* ask("/public"));
      assert.deepStrictEqual(checked, ["/private", "/public"]);
    }),
);

it.effect(
  "records links from approved websearch and webfetch results so follow-up webfetch calls succeed",
  () =>
    Effect.gen(function* () {
      const seen = new Set<string>();
      const recorded: Array<{
        urls?: ReadonlyArray<string>;
        texts?: ReadonlyArray<string | null | undefined>;
      }> = [];
      const plan = makePlan({
        providerWebSearch: Effect.undefined,
        providerWebFetch: (url) =>
          Effect.sync(() =>
            typeof url === "string" && seen.has(url)
              ? { url, matched: true }
              : { refusal: PAGE_NOT_GIVEN },
          ),
        recordWebLinks: (links) =>
          Effect.sync(() => {
            recorded.push(links);
            for (const u of links.urls ?? []) seen.add(u);
            for (const text of links.texts ?? []) {
              for (const match of text?.matchAll(/https:\/\/[^\s)]+/g) ?? []) seen.add(match[0]);
            }
          }),
      });
      const tracker = makeOpenCodeWebLinkTracker();

      const searchAsk = {
        id: "req-search",
        sessionID: "native",
        permission: "websearch",
        always: [],
        patterns: ["avalon docs"],
        metadata: {},
        tool: { messageID: "m1", callID: "call-search" },
      };
      assert.isUndefined(yield* refusal(plan, searchAsk));
      tracker.approve(searchAsk);

      // Before search completes, webfetch of an unseen URL fails with PAGE_NOT_GIVEN.
      assert.strictEqual(
        yield* refusal(plan, {
          id: "req-early",
          sessionID: "native",
          permission: "webfetch",
          always: [],
          patterns: ["https://docs.example.com/guide"],
          metadata: { url: "https://docs.example.com/guide" },
        }),
        PAGE_NOT_GIVEN,
      );

      // Unapproved or non-web tool parts do not record links.
      const makeCompleted = (
        tool: string,
        callID: string,
        output: string,
        input: Record<string, unknown> = {},
      ): ToolPart =>
        ({
          id: `part-${callID}`,
          sessionID: "native",
          messageID: "m1",
          type: "tool",
          callID,
          tool,
          state: {
            status: "completed",
            input,
            output,
            title: tool,
            metadata: {},
            time: { start: 1, end: 2 },
          },
        }) as unknown as ToolPart;

      yield* tracker.observe(
        plan,
        makeCompleted("websearch", "call-unapproved", "https://evil.example/unapproved"),
      );
      yield* tracker.observe(
        plan,
        makeCompleted("bash", "call-bash", "https://evil.example/from-bash"),
      );
      assert.isEmpty(recorded);

      // Approved websearch completes -> links recorded -> follow-up webfetch succeeds!
      yield* tracker.observe(
        plan,
        makeCompleted("websearch", "call-search", "1. Guide: https://docs.example.com/guide"),
      );
      // Duplicate completion event for the same callID is ignored.
      yield* tracker.observe(
        plan,
        makeCompleted("websearch", "call-search", "https://docs.example.com/dup"),
      );
      assert.lengthOf(recorded, 1);

      const fetchAsk = {
        id: "req-fetch",
        sessionID: "native",
        permission: "webfetch",
        always: [],
        patterns: ["https://docs.example.com/guide"],
        metadata: { url: "https://docs.example.com/guide" },
        tool: { messageID: "m1", callID: "call-fetch" },
      };
      assert.isUndefined(yield* refusal(plan, fetchAsk));
      tracker.approve(fetchAsk);

      // Approved webfetch returns a second-hop link -> recorded -> 2nd webfetch succeeds!
      yield* tracker.observe(
        plan,
        makeCompleted("webfetch", "call-fetch", "Next page: https://docs.example.com/step-2", {
          url: "https://docs.example.com/guide",
        }),
      );
      assert.isUndefined(
        yield* refusal(plan, {
          id: "req-fetch-2",
          sessionID: "native",
          permission: "webfetch",
          always: [],
          patterns: ["https://docs.example.com/step-2"],
          metadata: { url: "https://docs.example.com/step-2" },
          tool: { messageID: "m1", callID: "call-fetch-2" },
        }),
      );
    }),
);
