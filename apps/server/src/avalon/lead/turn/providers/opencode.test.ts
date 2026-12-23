import { assert, it } from "@effect/vitest";
import { ThreadId, STORED_ID } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { SESSION_REFUSAL } from "../../Audience.ts";
import type { AvalonSessionPlan } from "../session.ts";
import { refusal } from "./opencode.ts";

it.effect.each(["grep", "glob", "read"])(
  "%s checks the target, not a search pattern",
  (permission) =>
    Effect.gen(function* () {
      const checked: unknown[] = [];
      const plan: AvalonSessionPlan = {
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
        fileRead: (path) =>
          Effect.sync(() => {
            checked.push(path);
            return path === "/private" ? SESSION_REFUSAL.outside : undefined;
          }),
      };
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
