import { assert, describe, it } from "@effect/vitest";
import {
  AvalonChatError,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonUiSnapshot,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CodingAgentCall } from "../work/keyCall.ts";
import { cancel, confirm, propose } from "./actions.ts";
import { snapshot } from "./bind.ts";
import { compileUi } from "./compile.ts";
import { layer, seedFigure } from "./AvalonUi.testkit.ts";

const isChatError = Schema.is(AvalonChatError);
const encodeSnapshot = Schema.encodeSync(AvalonUiSnapshot);

/** Open tasks, and a form that renames the one picked: a figure a group chat can share. */
const program = {
  v: 1,
  title: "Open tasks",
  fallback: "A table of open tasks with a form to rename one.",
  root: "main",
  state: [
    { id: "picked", type: "text", initial: "", maxLength: 80 },
    { id: "newTitle", type: "text", initial: "", maxLength: 200 },
  ],
  data: [
    {
      id: "tasks",
      source: "space",
      space: "tasks",
      part: "entries",
      fields: ["title", "state"],
      limit: 20,
    },
  ],
  nodes: [
    { id: "main", kind: "stack", children: ["list", "rename"] },
    {
      id: "list",
      kind: "table",
      data: "tasks",
      columns: [
        { field: "title", label: "Task" },
        { field: "state", label: "State" },
      ],
    },
    {
      id: "rename",
      kind: "form",
      fields: [{ bind: "newTitle", label: "New title" }],
      submit: {
        label: "Rename",
        action: {
          kind: "spaceEdit",
          data: "tasks",
          selection: "$state.picked",
          fields: [{ field: "title", bind: "newTitle" }],
        },
      },
    },
  ],
};

const seed = seedFigure(program);

const reasonOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => (isChatError(error) ? error.reason : error)));

describe("compileUi", () => {
  it.effect("keeps a whole program and every word the agent wrote in it", () =>
    Effect.gen(function* () {
      const compiled = yield* compileUi(program);
      assert.deepStrictEqual([...compiled.actions.keys()], ["rename"]);
      for (const word of ["Open tasks", "Task", "State", "New title", "Rename", "tasks"])
        assert.include(compiled.literals, word);
    }),
  );

  const node = (patch: Record<string, unknown>) => ({
    ...program,
    nodes: program.nodes.map((one) => (one.id === patch.id ? { ...one, ...patch } : one)),
  });
  const withChild = (child: string) => ({
    id: "main",
    kind: "stack",
    children: ["list", "rename", child],
  });
  const deep = (depth: number): unknown =>
    depth === 0 ? { op: "literal", value: 1 } : { op: "round", arg: deep(depth - 1) };
  it.effect.each([
    ["a cycle", node({ id: "list", kind: "stack", children: ["main"] })],
    ["a node in two places", node({ id: "main", children: ["list", "rename", "list"] })],
    [
      "a node nothing shows",
      { ...program, nodes: [...program.nodes, { id: "lost", kind: "stack", children: [] }] },
    ],
    [
      "a reserved name",
      { ...program, state: [...program.state, { ...program.state[0], id: "constructor" }] },
    ],
    ["an inherited key", JSON.parse(`{"__proto__":{"v":1},"v":1}`)],
    ["too many bytes", { ...program, fallback: "x".repeat(40 * 1024) }],
    [
      "an expression too deep",
      {
        ...program,
        nodes: [
          ...program.nodes.map((one) => (one.id === "main" ? withChild("big") : one)),
          { id: "big", kind: "metric", label: "Deep", value: deep(12) },
        ],
      },
    ],
    [
      "a slider with no range",
      {
        ...program,
        state: [...program.state, { id: "qty", type: "number", initial: 1 }],
        nodes: [
          ...program.nodes.map((one) => (one.id === "main" ? withChild("pick") : one)),
          { id: "pick", kind: "slider", bind: "qty", label: "Quantity", step: 1 },
        ],
      },
    ],
    [
      "a static row of the wrong width",
      {
        ...program,
        data: [
          ...program.data,
          { id: "fixed", source: "static", columns: ["a", "b"], rows: [["one"]] },
        ],
      },
    ],
    [
      "an edit outside the bound columns",
      node({
        id: "rename",
        submit: {
          label: "Rename",
          action: {
            kind: "spaceEdit",
            data: "tasks",
            selection: "$state.picked",
            fields: [{ field: "owner", bind: "newTitle" }],
          },
        },
      }),
    ],
    ["a slot that isn't there", node({ id: "rename", fields: [{ bind: "nowhere", label: "X" }] })],
  ] as const)("refuses %s", ([, raw]) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* reasonOf(compileUi(raw)), "invalid_state");
    }),
  );
});

describe("a figure's rows", () => {
  it.effect(
    "each reader of one group message sees only rows they may read, and the wire carries no other",
    () =>
      Effect.gen(function* () {
        const { secret, mine, who, target } = yield* seed;
        const forRhea = yield* snapshot(who("rhea"), target);
        const forDev = yield* snapshot(who("dev"), target);
        assert.strictEqual(forRhea._tag, "ready");
        assert.strictEqual(forDev._tag, "ready");
        const keys = (one: AvalonUiSnapshot) =>
          one._tag === "ready"
            ? one.data.flatMap((data) =>
                data._tag === "rows" ? data.rows.map((row) => row.key) : [],
              )
            : [];
        assert.sameMembers(keys(forRhea), [secret.key, mine.key]);
        assert.deepStrictEqual(keys(forDev), [mine.key]);
        const wire = JSON.stringify(encodeSnapshot(forDev));
        assert.notInclude(wire, "payroll");
        assert.notInclude(wire, secret.key);
        assert.notStrictEqual(
          forRhea._tag === "ready" && forRhea.revision,
          forDev._tag === "ready" && forDev.revision,
        );
        // Not in the chat, or no longer in it: the same answer as a figure that isn't there.
        assert.strictEqual(yield* reasonOf(snapshot(who("zoya"), target)), "not_found");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DELETE FROM avalon_chat_members WHERE member_id = 'gm-dev'`;
        assert.strictEqual(yield* reasonOf(snapshot(who("dev"), target)), "not_found");
        assert.strictEqual(
          yield* reasonOf(snapshot(who("rhea"), { ...target, figureId: "f_zzzzzzzzzz" })),
          "not_found",
        );
      }).pipe(Effect.provide(layer)),
  );
});

describe("a figure's change", () => {
  const titleOf = (orgId: AvalonOrgId, key: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ title: string; rev: number }>`SELECT title, rev FROM avalon_records
        WHERE org_id = ${orgId} AND key = ${key}`;
      return row!;
    });

  it.effect(
    "writes only on its proposer's own Confirm of what they saw, once, and never after Cancel",
    () =>
      Effect.gen(function* () {
        const { secret, mine, orgId, who, target } = yield* seed;
        const ask = (key: string, rev: number, title: string, request = "tap-1") =>
          propose(who("dev"), {
            ...target,
            actionId: "rename",
            selection: key,
            values: [{ field: "title", value: title }],
            revision: rev,
            clientRequestId: request,
          });
        const titled = (key: string) => titleOf(orgId, key);
        // A row the reader can't see is refused like one that isn't there.
        assert.strictEqual(yield* reasonOf(ask(secret.key, secret.rev, "Mine now")), "not_found");
        assert.strictEqual(yield* reasonOf(ask(mine.key, mine.rev + 1, "Late")), "invalid_state");
        const proposal = yield* ask(mine.key, mine.rev, "Invented shelf fix");
        assert.deepStrictEqual(proposal.changes, [
          { field: "title", before: "Invented shelf repair", after: "Invented shelf fix" },
        ]);
        assert.strictEqual((yield* titled(mine.key)).title, "Invented shelf repair");
        // The same tap again is the same proposal.
        assert.strictEqual(
          (yield* ask(mine.key, mine.rev, "Invented shelf fix")).opId,
          proposal.opId,
        );
        const input = {
          ...target,
          opId: proposal.opId,
          payload: proposal.payload,
          expectedPayloadHash: proposal.payloadHash,
        };
        // Someone else, another message, or a payload other than the one reviewed: nothing runs.
        assert.strictEqual(yield* reasonOf(confirm(who("rhea"), input)), "not_allowed");
        assert.strictEqual(
          yield* reasonOf(
            confirm(who("dev"), {
              ...input,
              payload: { ...input.payload, values: [{ field: "title", value: "Else" }] },
            }),
          ),
          "invalid_state",
        );
        assert.strictEqual(
          yield* reasonOf(
            confirm(who("dev"), { ...input, messageId: AvalonMessageId.make("other") }),
          ),
          "not_found",
        );
        assert.strictEqual(
          yield* reasonOf(
            confirm(who("dev"), input).pipe(Effect.provideService(CodingAgentCall, "dev-key")),
          ),
          "not_allowed",
        );
        assert.strictEqual((yield* titled(mine.key)).title, "Invented shelf repair");
        const done = yield* confirm(who("dev"), input);
        assert.strictEqual(done._tag, "done");
        const after = yield* titled(mine.key);
        assert.strictEqual(after.title, "Invented shelf fix");
        // A second tap of the same Confirm runs nothing more.
        yield* Effect.exit(confirm(who("dev"), input));
        assert.deepStrictEqual(yield* titled(mine.key), after);

        const second = yield* ask(mine.key, after.rev, "Invented shelf swap", "tap-2");
        yield* cancel(who("dev"), { ...target, opId: second.opId });
        const late = yield* Effect.exit(
          confirm(who("dev"), {
            ...target,
            opId: second.opId,
            payload: second.payload,
            expectedPayloadHash: second.payloadHash,
          }),
        );
        assert.isFalse(late._tag === "Success" && late.value._tag === "done");
        assert.deepStrictEqual(yield* titled(mine.key), after);
        assert.strictEqual(
          yield* reasonOf(
            ask(mine.key, after.rev, "Keyed").pipe(Effect.provideService(CodingAgentCall, "k")),
          ),
          "not_allowed",
        );
      }).pipe(Effect.provide(layer)),
  );
});
