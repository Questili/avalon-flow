import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { run, person, actor, at, chief, drain, reasonOf, type Ctx } from "./workflow.testkit.ts";
import {
  EnvironmentId,
  KinChatError,
  KinChatId,
  KinPersonId,
  KinRecordKey,
  KinMemberId,
  KinMessageId,
  KinWidgetId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type { McpInvocationScope } from "../../../mcp/McpInvocationContext.ts";
import { scopesNamed } from "../../access/KinScopes.testkit.ts";
import { KinChatService } from "../../chat/KinChatService.ts";
import { startAgentWakeup } from "../../chat/WakeupAuthority.testkit.ts";
import { KinRecords, type Writer } from "../../work/KinRecords.ts";
import { CodingAgentCall } from "../../work/keyCall.ts";
import * as Deals from "../../work/deals.ts";
import * as LeadMoney from "../../work/leadMoney.ts";
import * as LeadWork from "../../work/leadWork.ts";
import * as KinWork from "../../work/ownerWork.ts";
import * as OwnerDocs from "../../work/ownerDocs.ts";
import { defineList, listDef, proposalFor } from "../../work/registers.ts";
import { updateList } from "../../work/ownerMoney.ts";
import WorkflowAudience from "../../persistence/migrations/K313_WorkflowAudience.ts";
import * as KinShell from "../../shell/KinShell.ts";
import * as KinSpaces from "../KinSpaces.ts";
import { control, propose } from "./lifecycle.ts";
import type { Process } from "./model.ts";
import { tick } from "./runner.ts";
import { cards } from "./store.ts";
import { runWriter } from "./work.ts";
type ControlAction = Parameters<typeof control>[1]["action"];
const act = (
  ctx: Ctx,
  id: string,
  rev: number,
  action: ControlAction,
  requestId: string,
  runId?: string,
) =>
  control(person(ctx), {
    id,
    rev,
    action,
    requestId,
    ...(runId === undefined ? {} : { run: runId }),
  });

/** Saves a draft through the Chief's own authoring path and turns it on as the owner would. */
const activated = Effect.fn("test.activated")(function* (ctx: Ctx, def: Process) {
  const draft = yield* propose(actor(ctx), "wake-1", { draft: def });
  const id = draft.workflow.id!;
  yield* act(ctx, id, draft.rev, "activate", "on-" + id);
  return { id, rev: draft.rev + 1 };
});

const approvedRun = Effect.fn("test.approvedRun")(function* (ctx: Ctx, def: Process) {
  const { id, rev } = yield* activated(ctx, def);
  yield* act(ctx, id, rev, "run", "go");
  yield* drain(ctx.orgId);
  const review = yield* reviewOf(ctx, id);
  yield* act(ctx, id, rev, "approve", "yes", review);
  return { id, rev };
});

const runs = (ctx: Ctx, id: string) =>
  ctx.sql<{
    runId: string;
    status: string;
    outcome: string | null;
    step: number;
    checkpoint: string | null;
    dueAt: number | null;
  }>`
    SELECT run_id AS "runId", status, outcome, step, checkpoint, due_at AS "dueAt" FROM kin_process_runs
    WHERE org_id = ${ctx.orgId} AND process_id = ${id} ORDER BY created_at, rowid`;

const messages = (ctx: Ctx) =>
  ctx.sql<{ body: string }>`SELECT body FROM kin_messages
    WHERE org_id = ${ctx.orgId} AND chat_id = ${ctx.chat} AND kind = 'text' ORDER BY seq`.pipe(
    Effect.map((rows) => rows.map((row) => row.body)),
  );

const tasks = (ctx: Ctx, title: string) =>
  ctx.sql<{ key: string; createdBy: string }>`SELECT key, created_by_id AS "createdBy"
    FROM kin_records WHERE org_id = ${ctx.orgId} AND register_id = 'work' AND title = ${title}`;

const workCount = (ctx: Ctx) =>
  ctx.sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_records
    WHERE org_id = ${ctx.orgId} AND register_id = 'work'`.pipe(Effect.map(([row]) => row!.n));

const reviewOf = Effect.fn("test.reviewOf")(function* (ctx: Ctx, id: string) {
  const card = (yield* cards(person(ctx))).find((c) => c.id === id);
  const run = card?.review?.run;
  assert.isDefined(run);
  return run!;
});
const ownerWriter = (personId: KinPersonId): Writer => ({
  actor: { _tag: "person", personId },
  via: "owner",
  teamShared: true,
});

const weekly: Process = {
  name: "Invented weekly follow-up",
  start: { when: "button" },
  steps: [
    { action: "sendMessage", with: { text: "Invented: starting the weekly check." } },
    { action: "requestApproval", with: { question: "Create the weekly follow-up task?" } },
    { action: "createTask", with: { title: "Invented: weekly follow-up" } },
    { waitMinutes: 30 },
    { action: "sendMessage", with: { text: "Invented: follow-up filed." } },
  ],
};

it.effect("runs a button workflow only once on, through decline, approval and a wait", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const draft = yield* propose(actor(ctx), "wake-1", { draft: weekly });
      const id = draft.workflow.id!;
      const [stored] = yield* ctx.sql<{ status: string; rev: number }>`SELECT status, rev
        FROM kin_space_processes WHERE org_id = ${ctx.orgId} AND process_id = ${id}`;
      assert.deepStrictEqual(stored, { status: "draft", rev: 1 });
      const notOn = yield* Effect.flip(act(ctx, id, 1, "run", "early"));
      assert.strictEqual(reasonOf(notOn), "invalid_state");
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 0);
      assert.lengthOf(yield* messages(ctx), 0);

      yield* act(ctx, id, 1, "activate", "on");
      const stale = yield* Effect.flip(act(ctx, id, 1, "run", "first"));
      assert.strictEqual(reasonOf(stale), "invalid_state");

      // A doubled button press is one run.
      yield* act(ctx, id, 2, "run", "first");
      yield* act(ctx, id, 2, "run", "first");
      assert.lengthOf(yield* runs(ctx, id), 1);

      yield* drain(ctx.orgId);
      const [waiting] = yield* runs(ctx, id);
      assert.strictEqual(waiting!.status, "review");
      assert.isNotNull(waiting!.checkpoint);
      assert.deepStrictEqual(yield* messages(ctx), ["Invented: starting the weekly check."]);
      const first = yield* reviewOf(ctx, id);
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* messages(ctx), 1);

      yield* act(ctx, id, 2, "decline", "no", first);
      const again = yield* Effect.flip(act(ctx, id, 2, "approve", "yes", first));
      assert.strictEqual(reasonOf(again), "invalid_state");
      yield* drain(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, id))[0]!.status, "stopped");
      assert.lengthOf(yield* tasks(ctx, "Invented: weekly follow-up"), 0);

      yield* act(ctx, id, 2, "run", "second");
      yield* drain(ctx.orgId);
      const second = yield* reviewOf(ctx, id);
      assert.notStrictEqual(second, first);
      yield* act(ctx, id, 2, "approve", "ok", second);
      const doubled = yield* Effect.flip(act(ctx, id, 2, "approve", "ok", second));
      assert.strictEqual(reasonOf(doubled), "invalid_state");

      // The checkpoint resumes after the approval: the opening message isn't sent again.
      yield* drain(ctx.orgId);
      const made = yield* tasks(ctx, "Invented: weekly follow-up");
      assert.lengthOf(made, 1);
      assert.strictEqual(made[0]!.createdBy, chief);
      const paused = (yield* runs(ctx, id))[1]!;
      assert.strictEqual(paused.status, "waiting");
      assert.strictEqual(paused.dueAt, 30 * 60_000);
      assert.isNotNull(paused.checkpoint);
      assert.deepStrictEqual(yield* messages(ctx), [
        "Invented: starting the weekly check.",
        "Invented: starting the weekly check.",
      ]);

      yield* TestClock.adjust("29 minutes");
      yield* drain(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, id))[1]!.status, "waiting");
      yield* TestClock.adjust("1 minute");
      yield* drain(ctx.orgId);
      yield* drain(ctx.orgId);
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["stopped", "done"],
      );
      assert.lengthOf(yield* tasks(ctx, "Invented: weekly follow-up"), 1);
      assert.deepStrictEqual((yield* messages(ctx)).slice(2), ["Invented: follow-up filed."]);
    }),
  ),
);

it.effect("does no approved work once the Chief is revoked, and keeps the run", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id } = yield* approvedRun(ctx, {
        name: "Invented approval then task",
        start: { when: "button" },
        steps: [
          { action: "requestApproval", with: { question: "File the venue task?" } },
          { action: "createTask", with: { title: "Invented: venue task" } },
        ],
      });
      assert.strictEqual((yield* runs(ctx, id))[0]!.status, "queued");

      yield* ctx.sql`UPDATE kin_agents SET retired_at = ${at}
        WHERE org_id = ${ctx.orgId} AND agent_id = ${chief}`;
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Invented: venue task"), 0);
      const [stored] = yield* ctx.sql<{ status: string }>`SELECT status FROM kin_space_processes
        WHERE org_id = ${ctx.orgId} AND process_id = ${id}`;
      assert.strictEqual(stored!.status, "paused");
      assert.notInclude(["done", "executing"], (yield* runs(ctx, id))[0]!.status);
    }),
  ),
);

it.effect("still does nothing when the owner loses owner access after approving", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* approvedRun(ctx, {
        name: "Invented approval then message",
        start: { when: "button" },
        steps: [
          { action: "requestApproval", with: { question: "Tell me when done?" } },
          { action: "createTask", with: { title: "Invented: after access change" } },
          { action: "sendMessage", with: { text: "Invented: done." } },
        ],
      });
      yield* ctx.sql`UPDATE kin_people SET access = 'member'
        WHERE org_id = ${ctx.orgId} AND person_id = ${ctx.personId}`;
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Invented: after access change"), 0);
      assert.lengthOf(yield* messages(ctx), 0);
    }),
  ),
);

it.effect("answers each change of A→B→A inside one interval, making one Work task", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const writer = ownerWriter(ctx.personId);
      const { row } = yield* records.create(ctx.orgId, writer, {
        originKey: "invented-venue",
        list: "work",
        title: "Invented: venue booking",
        owner: { _tag: "person", personId: ctx.personId },
      });
      const { id } = yield* activated(ctx, {
        name: "Invented review when started",
        start: { when: "changed", list: "work", field: "state", becomes: "doing" },
        steps: [
          {
            action: "createTask",
            with: {
              title: { calculation: "join", values: ["Invented review: ", { field: "title" }] },
            },
          },
        ],
      });
      const doing = yield* records.update(ctx.orgId, writer, row.key, { state: "doing" }, row.rev);
      yield* records.update(ctx.orgId, writer, row.key, { state: row.state }, doing.rev);
      assert.lengthOf(yield* runs(ctx, id), 2);
      const before = yield* workCount(ctx);

      yield* drain(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Invented review: Invented: venue booking"), 1);
      assert.strictEqual(yield* workCount(ctx), before + 1);
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["done", "skipped"],
      );
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 2);
      assert.strictEqual(yield* workCount(ctx), before + 1);
    }),
  ),
);

const isChatError = Schema.is(KinChatError);
const clientWork = Effect.fn("test.clientWork")(function* (ctx: Ctx) {
  const { orgId, personId } = ctx;
  const records = yield* KinRecords;
  const writer = ownerWriter(personId);
  const owner = { _tag: "person" as const, personId };
  const client = (title: string) =>
    records.create(orgId, writer, { list: "clients", originKey: title, title, owner });
  const { row: river } = yield* client("River Studio");
  const { row: cedar } = yield* client("Cedar");
  const task = (title: string, partyId: string, teamShared = true) =>
    records
      .create(
        orgId,
        { ...writer, teamShared },
        { list: "work", originKey: title, title, owner, partyId },
      )
      .pipe(Effect.map(({ row }) => row));
  const start = (row: Effect.Success<ReturnType<typeof task>>) =>
    records.update(orgId, writer, row.key, { state: "doing" }, row.rev);
  const broad: Process = {
    name: "Review new work",
    start: { when: "changed", list: "work", field: "state", becomes: "doing" },
    steps: [
      {
        action: "createTask",
        with: { title: { calculation: "join", values: ["Review ", { field: "title" }] } },
      },
    ],
  };
  const scoped: Process = {
    ...broad,
    name: "Check River work",
    condition: { calculation: "equal", values: [{ field: "client" }, river.key] },
    steps: [
      {
        action: "createTask",
        with: { title: { calculation: "join", values: ["Check ", { field: "title" }] } },
      },
    ],
    figures: { Last: { field: "title" } },
  };
  return { river, cedar, task, start, broad, scoped, records, writer };
});

it.effect(
  "a filtered task view does not narrow a workflow or broaden an explicit client condition",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId, personId } = ctx;
        const { river, cedar, task, start, broad, scoped } = yield* clientWork(ctx);
        const proof = yield* task("proof", river.recordId);
        const quote = yield* task("quote", cedar.recordId);
        const people = [{ _tag: "person" as const, orgId, personId }];
        const caller = KinSpaces.personCaller(people, orgId, "kin.spaces.shape");
        if (isChatError(caller)) return yield* caller;
        const filter = (rev: number, key: string) =>
          KinSpaces.shape(caller, {
            orgId,
            space: "tasks",
            rev,
            ops: [
              {
                op: "set",
                part: "entries",
                props: {
                  source: { list: "work", where: [{ field: "party", op: "is", value: key }] },
                },
              },
            ],
          });
        const showing = KinSpaces.rows(people, {
          orgId,
          space: "tasks",
          part: "entries",
          limit: 50,
        }).pipe(Effect.map((page) => page.rows.map((row) => row.key)));
        const layout = yield* filter(0, river.key);
        assert.isTrue(layout.ok);
        assert.deepStrictEqual(yield* showing, [proof.key]);
        yield* activated(ctx, broad);
        const { id } = yield* activated(ctx, scoped);
        yield* start(quote);
        yield* drain(orgId);
        assert.lengthOf(yield* tasks(ctx, "Review quote"), 1);
        assert.isEmpty(yield* tasks(ctx, "Check quote"));
        assert.isUndefined((yield* cards(person(ctx))).find((card) => card.id === id)?.figures);
        assert.isTrue((yield* filter(layout.rev, cedar.key)).ok);
        assert.deepStrictEqual(yield* showing, [quote.key]);
        yield* start(proof);
        yield* drain(orgId);
        assert.lengthOf(yield* tasks(ctx, "Review proof"), 1);
        assert.lengthOf(yield* tasks(ctx, "Check proof"), 1);
        const privateTask = yield* task("private", river.recordId, false);
        yield* start(privateTask);
        yield* drain(orgId);
        assert.isEmpty(yield* tasks(ctx, "Review private"));
        assert.isEmpty(yield* tasks(ctx, "Check private"));
        const statuses = (yield* runs(ctx, id)).map((row) => row.status);
        assert.deepStrictEqual(statuses, ["skipped", "done", "skipped"]);
        assert.deepStrictEqual(
          (yield* cards(person(ctx))).find((card) => card.id === id)?.figures,
          [{ label: "Last", value: "proof" }],
        );
      }),
    ),
);

it.effect.each(["reassigned", "removed"] as const)(
  "does not resume work for a %s client after waiting",
  (reason) =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId } = ctx;
        const { river, cedar, task, start, scoped, records, writer } = yield* clientWork(ctx);
        const { id } = yield* activated(ctx, {
          ...scoped,
          steps: [{ waitMinutes: 1 }, ...scoped.steps],
        });
        const changed = yield* start(yield* task("proof", river.recordId));
        yield* drain(orgId);
        assert.strictEqual((yield* runs(ctx, id))[0]?.status, "waiting");
        if (reason === "reassigned") {
          yield* records.update(
            orgId,
            writer,
            changed.key,
            { partyId: cedar.recordId },
            changed.rev,
          );
        } else {
          // A client can only be closed once its work is finished.
          yield* records.update(orgId, writer, changed.key, { state: "done" }, changed.rev);
          yield* records.update(orgId, writer, river.key, { state: "dropped" }, river.rev);
        }
        yield* TestClock.adjust("1 minute");
        yield* drain(orgId);
        assert.isEmpty(yield* tasks(ctx, "Check proof"));
        assert.strictEqual((yield* runs(ctx, id))[0]?.status, "stopped");
        assert.isUndefined((yield* cards(person(ctx)))[0]?.figures);
      }),
    ),
);

it.effect("an unavailable client cannot be previewed, drafted, or enabled by its old key", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { river, scoped, records, writer } = yield* clientWork(ctx);
      const draft = yield* propose(actor(ctx), "river", { draft: scoped });
      const renamed = yield* records.update(
        ctx.orgId,
        writer,
        river.key,
        { title: "River Design" },
        river.rev,
      );
      const [card] = yield* cards(person(ctx));
      assert.include(card!.summary, "River Design");
      assert.include(card!.summary, river.key);
      yield* records.update(ctx.orgId, writer, river.key, { sensitive: true }, renamed.rev);
      const [hidden] = yield* cards(person(ctx));
      assert.notInclude(hidden!.summary, "River Design");
      assert.notInclude(hidden!.summary, river.key);
      const refusal = yield* Effect.flip(
        act(ctx, draft.workflow.id!, draft.rev, "activate", "on-river"),
      );
      assert.strictEqual(reasonOf(refusal), "not_allowed");
      for (const key of [river.key, "C-99999"]) {
        const def = {
          ...scoped,
          condition: { calculation: "equal", values: [{ field: "client" }, key] },
        };
        for (const input of [{ preview: def, example: { client: key } }, { draft: def }]) {
          const error = yield* Effect.flip(propose(actor(ctx), "other", input));
          assert.strictEqual(reasonOf(error), "not_allowed");
        }
      }
      const remaining = yield* cards(person(ctx));
      assert.lengthOf(remaining, 1);
      assert.strictEqual(remaining[0]?.status, "draft");
    }),
  ),
);

it.effect("never fires a workflow from its own Work task", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const { id } = yield* activated(ctx, {
        name: "Invented follow-up for every task",
        start: { when: "created", list: "work" },
        steps: [
          {
            action: "createTask",
            with: {
              title: { calculation: "join", values: ["Invented follow-up: ", { field: "title" }] },
            },
          },
        ],
      });
      const before = yield* workCount(ctx);
      yield* records.create(ctx.orgId, ownerWriter(ctx.personId), {
        originKey: "invented-supplier",
        list: "work",
        title: "Invented: call the supplier",
        owner: { _tag: "person", personId: ctx.personId },
      });
      assert.lengthOf(yield* runs(ctx, id), 1);
      yield* drain(ctx.orgId);
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Invented follow-up: Invented: call the supplier"), 1);
      assert.strictEqual(yield* workCount(ctx), before + 2);
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["done"],
      );
    }),
  ),
);

it.effect("an interval fires once after downtime, and a pause suppresses the next run", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id, rev } = yield* activated(ctx, {
        name: "Stock cycle",
        start: { when: "every", minutes: 5 },
        steps: [{ remember: "price", value: 20 }],
        figures: { Total: { calculation: "multiply", values: [{ variable: "price" }, 3] } },
      });
      yield* TestClock.adjust("24 minutes");
      yield* drain(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 1);
      const [card] = yield* cards(person(ctx));
      assert.deepStrictEqual(card?.figures, [{ label: "Total", value: "60" }]);
      yield* act(ctx, id, rev, "pause", "pause");
      yield* TestClock.adjust("5 minutes");
      yield* tick(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 1);
    }),
  ),
);

it.effect("an approval cannot silently apply to a different record revision", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id, rev } = yield* activated(ctx, {
        name: "Check the quote",
        start: { when: "created", list: "work" },
        steps: [
          { action: "requestApproval", with: { question: { field: "title" } } },
          { action: "createTask", with: { title: "Order print" } },
        ],
      });
      const records = yield* KinRecords;
      const writer = ownerWriter(ctx.personId);
      const { row } = yield* records.create(ctx.orgId, writer, {
        originKey: "quote",
        list: "work",
        title: "Order 20 copies?",
        owner: { _tag: "person", personId: ctx.personId },
      });
      yield* tick(ctx.orgId);
      const review = yield* reviewOf(ctx, id);
      yield* records.update(ctx.orgId, writer, row.key, { title: "Order 90 copies?" }, row.rev);
      yield* act(ctx, id, rev, "approve", "old-quote", review);
      yield* tick(ctx.orgId);
      assert.isEmpty(yield* tasks(ctx, "Order print"));
      assert.strictEqual((yield* runs(ctx, id))[0]?.status, "stopped");
    }),
  ),
);

it.effect("rejects a bad source before saving, and timeouts end rather than retry forever", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const flow = {
        name: "Review",
        start: { when: "changed", list: "work", field: "ammount" },
        steps: [{ stop: true }],
      } as const;
      const rejected = yield* Effect.flip(propose(actor(ctx), "bad", { draft: flow }));
      assert.strictEqual(reasonOf(rejected), "not_allowed");
      assert.isEmpty(yield* cards(person(ctx)));
      const { id, rev } = yield* activated(ctx, {
        name: "Review period",
        start: { when: "button" },
        steps: [
          { waitUntil: false, timeoutMinutes: 2 },
          { action: "createTask", with: { title: "Should never appear" } },
        ],
      });
      yield* act(ctx, id, rev, "run", "timer");
      yield* tick(ctx.orgId);
      yield* TestClock.adjust("3 minutes");
      yield* tick(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, id))[0]?.status, "stopped");
      assert.isUndefined((yield* cards(person(ctx)))[0]?.retry);
      assert.isEmpty(yield* tasks(ctx, "Should never appear"));
    }),
  ),
);

it.effect("retries a failed write from its saved step without repeating earlier work", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { id, rev } = yield* activated(ctx, {
        name: "Two checks",
        start: { when: "button" },
        steps: [
          { action: "createTask", with: { title: "First check" } },
          { action: "createTask", with: { title: "Second check" } },
        ],
      });
      yield* ctx.sql`CREATE TRIGGER fail_second BEFORE INSERT ON kin_records WHEN NEW.title='Second check'
      BEGIN SELECT RAISE(ABORT,'temporary failure'); END`;
      yield* act(ctx, id, rev, "run", "two");
      yield* tick(ctx.orgId);
      const failed = (yield* runs(ctx, id))[0]!;
      assert.strictEqual(failed.status, "failed");
      assert.strictEqual(failed.step, 1);
      assert.isNotNull(failed.checkpoint);
      assert.lengthOf(yield* tasks(ctx, "First check"), 1);
      assert.isEmpty(yield* tasks(ctx, "Second check"));
      const retry = (yield* cards(person(ctx)))[0]?.retry;
      assert.strictEqual(retry, failed.runId + ":1");

      const wrong = yield* Effect.flip(act(ctx, id, rev, "retry", "r0", failed.runId + ":0"));
      assert.strictEqual(reasonOf(wrong), "invalid_state");
      yield* act(ctx, id, rev, "pause", "hold");
      const paused = yield* Effect.flip(act(ctx, id, rev + 1, "retry", "r1", retry!));
      assert.strictEqual(reasonOf(paused), "invalid_state");
      yield* act(ctx, id, rev + 1, "activate", "on2");

      yield* ctx.sql`DROP TRIGGER fail_second`;
      yield* act(ctx, id, rev + 2, "retry", "fix", retry!);
      const [requeued] = yield* runs(ctx, id);
      assert.strictEqual(requeued?.status, "queued");
      assert.strictEqual(requeued?.step, 1);
      assert.strictEqual(requeued?.checkpoint, failed.checkpoint);
      assert.isUndefined((yield* cards(person(ctx)))[0]?.retry);
      const twice = yield* Effect.flip(act(ctx, id, rev + 2, "retry", "fix", retry!));
      assert.strictEqual(reasonOf(twice), "invalid_state");
      yield* tick(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, id))[0]?.status, "done");
      assert.lengthOf(yield* tasks(ctx, "First check"), 1);
      assert.lengthOf(yield* tasks(ctx, "Second check"), 1);
    }),
  ),
);

const followUp: Process = {
  name: "Kickoff",
  start: { when: "changed", list: "deals", field: "state", from: "open", becomes: "done" },
  steps: [{ action: "createTask", with: { title: "Plan the kickoff call" } }],
};

const sales = Effect.fn("test.sales")(function* (ctx: Ctx) {
  const { orgId, personId } = ctx;
  const people = [{ _tag: "person" as const, orgId, personId }];
  const { river, cedar, records, writer } = yield* clientWork(ctx);
  const open = (party = river.key, sensitive = false) =>
    Deals.create(people, {
      orgId,
      party,
      sensitive,
      title: "Invented confidential pitch",
      clientRequestId: party,
      value: { currency: "EUR", minor: 123456 },
    }).pipe(Effect.map(({ deal }) => deal));
  type Deal = Effect.Success<ReturnType<typeof open>>;
  const move = (deal: Deal, to: "won" | "reopen") =>
    Deals.move(people, { orgId, key: deal.key, rev: deal.rev, to: { _tag: to } }).pipe(
      Effect.map((result) => result.deal),
    );
  return { open, move, people, river, cedar, records, writer };
});

it.effect(
  "a human win makes one unlinked team task, replay and reopening make none, a fresh win makes one more",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId, personId, sql } = ctx;
        const { open, move, river, cedar } = yield* sales(ctx);
        const { id } = yield* activated(ctx, {
          ...followUp,
          condition: { calculation: "equal", values: [{ field: "client" }, river.key] },
        });
        yield* move(yield* open(cedar.key), "won");
        yield* drain(orgId);
        assert.strictEqual(yield* workCount(ctx), 0);
        const won = yield* move(yield* open(), "won");
        yield* drain(orgId);
        yield* move(won, "won");
        yield* drain(orgId);
        assert.deepStrictEqual(
          yield* sql`SELECT title, team_shared, owner_id, owner_kind, party_id, project_id, notes,
       (SELECT count(*) FROM kin_record_links l WHERE l.org_id=r.org_id AND l.record_id=r.record_id) AS links
       FROM kin_records r WHERE org_id=${orgId} AND register_id='work'`,
          [
            {
              title: "Plan the kickoff call",
              team_shared: 1,
              owner_id: personId,
              owner_kind: "person",
              party_id: null,
              project_id: null,
              notes: "",
              links: 0,
            },
          ],
        );
        const again = yield* move(won, "reopen");
        yield* drain(orgId);
        assert.strictEqual(yield* workCount(ctx), 1);
        yield* move(again, "won");
        yield* drain(orgId);
        assert.strictEqual(yield* workCount(ctx), 2);
        assert.lengthOf(
          (yield* runs(ctx, id)).filter((r) => r.status === "done"),
          2,
        );
      }),
    ),
);

it.effect("a win by an agent is not a person's win", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId } = ctx;
      const { open, move } = yield* sales(ctx);
      yield* activated(ctx, followUp);
      const deal = yield* open();
      const agent = yield* Deals.agentActor(orgId, {
        actor: { _tag: "agent", agentId: chief },
        via: "lead",
        askedBy: personId,
      });
      const moved = yield* Deals.moveAs(agent, deal.key, { _tag: "won" }, deal.rev);
      yield* drain(orgId);
      assert.strictEqual(yield* workCount(ctx), 0);
      const reopened = yield* move({ ...deal, rev: moved.row.rev }, "reopen");
      yield* move(reopened, "won");
      yield* drain(orgId);
      assert.strictEqual(yield* workCount(ctx), 1);
    }),
  ),
);

it.effect(
  "neither a private deal nor a private client can turn a past win into a shared task by unhiding it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId } = ctx;
        const { open, move, river, cedar, records, writer, people } = yield* sales(ctx);
        yield* activated(ctx, followUp);
        const won = yield* move(yield* open(river.key, true), "won");
        yield* Deals.update(people, { orgId, key: won.key, rev: won.rev, sensitive: false });
        const deal = yield* open(cedar.key);
        const hidden = yield* records.update(
          orgId,
          writer,
          cedar.key,
          { sensitive: true },
          cedar.rev,
        );
        yield* move(deal, "won");
        yield* records.update(orgId, writer, cedar.key, { sensitive: false }, hidden.rev);
        yield* drain(orgId);
        assert.strictEqual(yield* workCount(ctx), 0);
      }),
    ),
);

it.effect.each([
  "reopened",
  "superseded",
  "held",
  "hidden",
  "section off",
  "owner removed",
] as const)("a delayed win does no work when %s", (reason) =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql, personId } = ctx;
      const { open, move, river, records, writer } = yield* sales(ctx);
      const { id } = yield* activated(ctx, {
        ...followUp,
        steps: [{ waitMinutes: 1 }, ...followUp.steps],
      });
      const won = yield* move(yield* open(), "won");
      yield* drain(orgId);
      assert.strictEqual((yield* runs(ctx, id))[0]?.status, "waiting");
      if (reason === "reopened") yield* move(won, "reopen");
      if (reason === "superseded") yield* move(yield* move(won, "reopen"), "won");
      if (reason === "hidden")
        yield* records.update(orgId, writer, river.key, { sensitive: true }, river.rev);
      if (reason === "held")
        yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, for_person_id, until_at, set_by_kind, set_by_id, set_at)
      VALUES ('hold', ${orgId}, ${river.recordId}, ${personId}, 120000, 'person', ${personId}, 0)`;
      if (reason === "owner removed")
        yield* sql`UPDATE kin_people SET removed_at=${at} WHERE org_id=${orgId} AND person_id=${personId}`;
      if (reason === "section off")
        yield* KinShell.set(orgId, personId, 0, [{ id: "deals", on: false }]);
      yield* TestClock.adjust("1 minute");
      yield* drain(orgId);
      assert.strictEqual(yield* workCount(ctx), 0);
      if (reason !== "owner removed")
        assert.strictEqual((yield* runs(ctx, id))[0]?.status, "stopped");
      if (reason === "superseded") {
        assert.strictEqual(
          (yield* runs(ctx, id))[0]?.outcome,
          "The deal was reopened before the task was made.",
        );
        yield* TestClock.adjust("1 minute");
        yield* drain(orgId);
        assert.strictEqual(yield* workCount(ctx), 1);
      }
    }),
  ),
);

it.effect("a later win does not hide an earlier failed step or invalidate its retry", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql } = ctx;
      const { open, move, cedar } = yield* sales(ctx);
      const { id, rev } = yield* activated(ctx, followUp);
      yield* sql`CREATE TRIGGER fail_won BEFORE INSERT ON kin_records WHEN NEW.register_id='work'
        BEGIN SELECT RAISE(ABORT,'temporary failure'); END`;
      yield* move(yield* open(), "won");
      yield* drain(orgId);
      const original = (yield* cards(person(ctx)))[0]?.retry;
      assert.isDefined(original);
      yield* sql`DROP TRIGGER fail_won`;
      yield* move(yield* open(cedar.key), "won");
      yield* drain(orgId);
      const [card] = yield* cards(person(ctx));
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["failed", "done"],
      );
      assert.strictEqual(card?.retry, original);
      assert.include(card!.latest!, "Saved");
      assert.include(card!.latest!, "Step 1");
      yield* act(ctx, id, rev, "retry", "recover", original);
      yield* drain(orgId);
      assert.deepStrictEqual(
        (yield* runs(ctx, id)).map((r) => r.status),
        ["done", "done"],
      );
      assert.isUndefined((yield* cards(person(ctx)))[0]?.retry);
      assert.strictEqual(yield* workCount(ctx), 2);
    }),
  ),
);

it.effect(
  "failed steps outlive settled history and remain reachable until retried or stopped",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId, sql } = ctx;
        const def: Process = {
          name: "Check rota",
          start: { when: "button" },
          steps: [{ action: "createTask", with: { title: "Check rota" } }],
        };
        const { id, rev } = yield* activated(ctx, def);
        const fail = sql`CREATE TRIGGER fail_rota BEFORE INSERT ON kin_records WHEN NEW.register_id='work'
        BEGIN SELECT RAISE(ABORT,'temporary failure'); END`;
        yield* fail;
        yield* act(ctx, id, rev, "run", "one");
        yield* act(ctx, id, rev, "run", "two");
        yield* tick(orgId);
        const [first, second] = yield* runs(ctx, id);
        yield* sql`DROP TRIGGER fail_rota`;
        // Seed 99 newer receipts, then let the runner cross its 100-receipt retention limit.
        yield* sql`INSERT INTO kin_process_runs(org_id,process_id,version,run_id,status,created_at,updated_at)
        WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<99)
        SELECT ${orgId},${id},1,'done:'||i,'done',0,0 FROM n`;
        yield* act(ctx, id, rev, "run", "next");
        yield* tick(orgId);
        const [card] = yield* cards(person(ctx));
        assert.strictEqual(card?.retry, first!.runId + ":0");
        yield* act(ctx, id, rev, "retry", "recover", card!.retry);
        yield* tick(orgId);
        assert.strictEqual((yield* cards(person(ctx)))[0]?.retry, second!.runId + ":0");
        yield* act(ctx, id, rev, "pause", "pause");
        const [paused] = yield* cards(person(ctx));
        assert.isUndefined(paused?.pending);
        assert.isTrue(paused?.canStopFailed);
        yield* act(ctx, id, rev + 1, "stop", "dismiss");
        yield* act(ctx, id, rev + 2, "activate", "resume");
        assert.isUndefined((yield* cards(person(ctx)))[0]?.retry);
        assert.strictEqual(yield* workCount(ctx), 2);

        // A failure must not prevent the maker from fixing the workflow itself.
        yield* fail;
        yield* act(ctx, id, rev + 3, "run", "another");
        yield* tick(orgId);
        assert.isDefined((yield* cards(person(ctx)))[0]?.retry);
        yield* act(ctx, id, rev + 3, "pause", "edit");
        const edited = yield* propose(actor(ctx), "edit", { id, rev: rev + 4, draft: def });
        assert.strictEqual(edited.workflow.version, 2);
      }),
    ),
);

it.effect("a repeating failure keeps a bounded history without losing the offered Retry", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql } = ctx;
      const { id, rev } = yield* activated(ctx, {
        name: "Check rota",
        start: { when: "button" },
        steps: [{ action: "createTask", with: { title: "Check shift" } }],
      });
      yield* sql`CREATE TRIGGER fail_shift BEFORE INSERT ON kin_records WHEN NEW.register_id='work'
        BEGIN SELECT RAISE(ABORT,'temporary failure'); END`;
      yield* act(ctx, id, rev, "run", "first");
      yield* tick(orgId);
      const original = (yield* cards(person(ctx)))[0]?.retry;
      assert.isDefined(original);
      yield* act(ctx, id, rev, "retry", "still-broken", original);
      yield* tick(orgId);
      assert.strictEqual((yield* cards(person(ctx)))[0]?.retry, original);
      yield* sql`INSERT INTO kin_process_runs(org_id,process_id,version,run_id,status,created_at,updated_at)
        WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<99)
        SELECT ${orgId},${id},1,'failed:'||i,'failed',0,0 FROM n`;
      yield* act(ctx, id, rev, "run", "new");
      yield* tick(orgId);
      const kept = yield* runs(ctx, id);
      assert.lengthOf(kept, 100);
      assert.strictEqual(kept.at(-1)?.status, "failed");
      assert.strictEqual((yield* cards(person(ctx)))[0]?.retry, original);
      yield* sql`DROP TRIGGER fail_shift`;
      yield* act(ctx, id, rev, "retry", "fixed", original);
      yield* tick(orgId);
      assert.strictEqual(yield* workCount(ctx), 1);
      assert.notStrictEqual((yield* cards(person(ctx)))[0]?.retry, original);
    }),
  ),
);

it.effect("a retry rechecks the won revision even if another win replaced it", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql } = ctx;
      const { open, move } = yield* sales(ctx);
      const { id, rev } = yield* activated(ctx, followUp);
      yield* sql`CREATE TRIGGER fail_task BEFORE INSERT ON kin_records WHEN NEW.register_id='work'
      BEGIN SELECT RAISE(ABORT,'temporary failure'); END`;
      const won = yield* move(yield* open(), "won");
      yield* drain(orgId);
      const retry = (yield* cards(person(ctx)))[0]?.retry;
      assert.isDefined(retry);
      yield* sql`DROP TRIGGER fail_task`;
      yield* move(yield* move(won, "reopen"), "won");
      yield* act(ctx, id, rev, "retry", "try-again", retry!);
      yield* drain(orgId);
      assert.strictEqual(yield* workCount(ctx), 1);
    }),
  ),
);

it.effect.each(["amount", "notes", "title"] as const)(
  "a win survives a later edit to the %s, even across a wait",
  (field) =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId } = ctx;
        const { open, move, people } = yield* sales(ctx);
        const wait = field !== "amount";
        const { id } = yield* activated(
          ctx,
          wait ? { ...followUp, steps: [{ waitMinutes: 1 }, ...followUp.steps] } : followUp,
        );
        const won = yield* move(yield* open(), "won");
        if (wait) {
          yield* drain(orgId);
          assert.strictEqual((yield* runs(ctx, id))[0]?.status, "waiting");
        }
        const patch =
          field === "amount"
            ? { value: { currency: "EUR", minor: 140000 } }
            : field === "notes"
              ? { notes: "Private next steps" }
              : { title: "New title" };
        yield* Deals.update(people, { orgId, key: won.key, rev: won.rev, ...patch });
        yield* TestClock.adjust("1 minute");
        yield* drain(orgId);
        assert.strictEqual(yield* workCount(ctx), 1);
        assert.strictEqual((yield* runs(ctx, id))[0]?.status, "done");
      }),
    ),
);

it.effect.each(["reopen", "private", "rewin"] as const)(
  "before the first tick, %s stops the original win with a safe receipt",
  (change) =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId } = ctx;
        const { open, move, people } = yield* sales(ctx);
        const { id } = yield* activated(ctx, followUp);
        const won = yield* move(yield* open(), "won");
        if (change === "private") {
          yield* Deals.update(people, { orgId, key: won.key, rev: won.rev, sensitive: true });
        } else {
          const reopened = yield* move(won, "reopen");
          if (change === "rewin") yield* move(reopened, "won");
        }
        yield* drain(orgId);
        const receipt =
          change === "private"
            ? "The deal is no longer available for this task."
            : "The deal was reopened before the task was made.";
        const history = yield* runs(ctx, id);
        assert.strictEqual(history[0]?.status, "stopped");
        assert.strictEqual(history[0]?.outcome, receipt);
        assert.strictEqual(yield* workCount(ctx), change === "rewin" ? 1 : 0);
        if (change === "rewin") assert.strictEqual(history.at(-1)?.status, "done");
        else assert.strictEqual((yield* cards(person(ctx)))[0]?.latest, receipt);
      }),
    ),
);

it.effect("only one active Won rule can cover a client, even after pausing and resuming", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { open, move, river, cedar, people } = yield* sales(ctx);
      const scoped = (name: string, key: string): Process => ({
        ...followUp,
        name,
        condition: { calculation: "equal", values: [{ field: "client" }, key] },
      });
      const first = yield* activated(ctx, scoped("River kickoff", river.key));
      const other = yield* propose(actor(ctx), "another", {
        draft: scoped("Another kickoff", river.key),
      });
      const id = other.workflow.id!;
      const caller = KinSpaces.personCaller(people, ctx.orgId, "kin.spaces.shape");
      if (isChatError(caller)) return yield* caller;
      const conflict = yield* Effect.flip(
        KinSpaces.shape(caller, {
          orgId: ctx.orgId,
          space: "tasks",
          processAction: { id, rev: other.rev, action: "activate", requestId: "second" },
        }),
      );
      if (!isChatError(conflict)) return assert.fail("Expected the host to refuse activation");
      assert.strictEqual(conflict.reason, "invalid_state");
      assert.strictEqual(
        conflict.message,
        "A Won rule is already on. Change “River kickoff” instead.",
      );
      const separate = yield* activated(ctx, scoped("Cedar kickoff", cedar.key));
      const all = yield* propose(actor(ctx), "all", { draft: followUp });
      const broad = yield* Effect.flip(act(ctx, all.workflow.id!, all.rev, "activate", "all-on"));
      assert.strictEqual(reasonOf(broad), "invalid_state");
      yield* move(yield* open(), "won");
      yield* drain(ctx.orgId);
      assert.strictEqual(yield* workCount(ctx), 1);
      assert.strictEqual((yield* runs(ctx, first.id))[0]?.status, "done");
      assert.lengthOf(yield* runs(ctx, id), 0);
      yield* act(ctx, first.id, first.rev, "pause", "pause");
      yield* act(ctx, id, other.rev, "activate", "replace");
      assert.strictEqual(
        reasonOf(yield* Effect.flip(act(ctx, first.id, first.rev + 1, "activate", "resume"))),
        "invalid_state",
      );
      yield* act(ctx, id, other.rev + 1, "pause", "next-pause");
      yield* act(ctx, id, other.rev + 2, "remove", "remove");
      yield* act(ctx, first.id, first.rev + 1, "activate", "resume-again");
      yield* move(yield* open(cedar.key), "won");
      yield* drain(ctx.orgId);
      assert.deepStrictEqual(
        (yield* runs(ctx, separate.id)).map((r) => r.status),
        ["skipped", "done"],
      );
      assert.deepStrictEqual(
        (yield* runs(ctx, first.id)).map((r) => r.status),
        ["done", "skipped"],
      );
      assert.strictEqual(yield* workCount(ctx), 2);
    }),
  ),
);

it.effect("retrying the same win after a note edit still makes just one task", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql } = ctx;
      const { open, move, people } = yield* sales(ctx);
      const { id, rev } = yield* activated(ctx, followUp);
      yield* sql`CREATE TRIGGER fail_won BEFORE INSERT ON kin_records WHEN NEW.register_id='work'
      BEGIN SELECT RAISE(ABORT,'temporary failure'); END`;
      const won = yield* move(yield* open(), "won");
      yield* drain(orgId);
      const retry = (yield* cards(person(ctx)))[0]?.retry;
      assert.isDefined(retry);
      yield* sql`DROP TRIGGER fail_won`;
      const edited = yield* Deals.update(people, {
        orgId,
        key: won.key,
        rev: won.rev,
        notes: "Another note",
      });
      yield* act(ctx, id, rev, "retry", "retry-edit", retry!);
      yield* drain(orgId);
      yield* move(edited.deal, "won");
      yield* drain(orgId);
      assert.strictEqual((yield* runs(ctx, id))[0]?.status, "done");
      assert.strictEqual(yield* workCount(ctx), 1);
    }),
  ),
);

it.effect(
  "an active company-wide Won rule blocks a new client rule without disclosing someone else's name",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { river } = yield* sales(ctx);
        const { id } = yield* activated(ctx, followUp);
        yield* ctx.sql`UPDATE kin_space_processes SET person_id='another-person',space_id='other-space'
      WHERE org_id=${ctx.orgId} AND process_id=${id}`;
        const draft = yield* propose(actor(ctx), "river-2", {
          draft: {
            ...followUp,
            condition: { calculation: "equal", values: [{ field: "client" }, river.key] },
          },
        });
        const result = yield* Effect.flip(
          act(ctx, draft.workflow.id!, draft.rev, "activate", "mine"),
        );
        if (!isChatError(result)) return assert.fail("Expected a refusal");
        assert.strictEqual(
          result.message,
          "Someone else already has a rule for won deals turned on. Ask them to change it.",
        );
      }),
    ),
);

const forZoya = (ctx: Ctx, access = "member") =>
  ctx.sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
    VALUES ('zoya', ${ctx.orgId}, 'zoya', 'Invented Zoya', ${access}, ${at})`;
const zoyaFollowUp: Process = {
  ...followUp,
  steps: [
    { action: "createTask", with: { title: "Plan the kickoff call", assignee: "Invented Zoya" } },
  ],
};
const workRows = (ctx: Ctx) =>
  ctx.sql`SELECT title, team_shared, sensitive, owner_id, party_id, project_id, notes,
    (SELECT count(*) FROM kin_record_links l WHERE l.org_id=r.org_id AND l.record_id=r.record_id) AS links
    FROM kin_records r WHERE org_id=${ctx.orgId} AND register_id='work'`;

it.effect("a won deal's task goes to the named teammate, who is told and sees only its title", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { open, move } = yield* sales(ctx);
      yield* forZoya(ctx);
      const { id } = yield* activated(ctx, zoyaFollowUp);
      const [stored] = yield* ctx.sql<{ body: string }>`SELECT body FROM kin_process_versions
        WHERE org_id = ${ctx.orgId} AND process_id = ${id}`;
      assert.include(stored!.body, '"assignee":"zoya"');
      assert.include(
        (yield* cards(person(ctx)))[0]!.summary,
        'Create a team task for "Invented Zoya"',
      );
      yield* move(yield* open(), "won");
      yield* drain(ctx.orgId);
      assert.deepStrictEqual(yield* workRows(ctx), [
        {
          title: "Plan the kickoff call",
          team_shared: 1,
          sensitive: 0,
          owner_id: "zoya",
          party_id: null,
          project_id: null,
          notes: "",
          links: 0,
        },
      ]);
      assert.strictEqual((yield* runs(ctx, id))[0]?.outcome, "Saved W-1");
      const told = yield* ctx.sql<{ body: string }>`SELECT body FROM kin_held_posts
        WHERE org_id = ${ctx.orgId} AND person_id = 'zoya' AND kind LIKE 'kin-task-news:%'`;
      assert.lengthOf(told, 1);
      assert.notInclude(told[0]!.body, "confidential");
    }),
  ),
);

it.effect("a task for someone not in the company, or carrying record details, is refused", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      const unknown = yield* Effect.flip(
        propose(actor(ctx), "nobody", {
          draft: {
            ...followUp,
            steps: [{ action: "createTask", with: { title: "Plan", assignee: "Invented Nobody" } }],
          },
        }),
      );
      if (!isChatError(unknown)) return assert.fail("Expected a refusal");
      assert.match(unknown.message, /^No one called Invented Nobody is in the company\./);
      yield* forZoya(ctx);
      const copied = yield* Effect.flip(
        propose(actor(ctx), "copied", {
          draft: {
            name: "Invented copy",
            start: { when: "created", list: "work" },
            steps: [
              {
                action: "createTask",
                with: { title: { field: "title" }, assignee: "Invented Zoya" },
              },
            ],
          },
        }),
      );
      if (!isChatError(copied)) return assert.fail("Expected a refusal");
      assert.strictEqual(
        copied.message,
        "A task for someone else takes a plain title and notes, so it passes on nothing from the record.",
      );
      assert.lengthOf(yield* cards(person(ctx)), 0);
    }),
  ),
);

it.effect("a task meant for a teammate who has left goes to the maker, and the run says so", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { open, move } = yield* sales(ctx);
      yield* forZoya(ctx);
      const won = yield* activated(ctx, zoyaFollowUp);
      const button = yield* activated(ctx, {
        name: "Invented two tasks",
        start: { when: "button" },
        steps: [
          zoyaFollowUp.steps[0]!,
          { action: "createTask", with: { title: "Invented second task" } },
        ],
      });
      yield* ctx.sql`UPDATE kin_people SET removed_at = 1 WHERE person_id = 'zoya'`;
      yield* move(yield* open(), "won");
      yield* act(ctx, button.id, button.rev, "run", "go");
      yield* drain(ctx.orgId);
      const left = "The person this task was for has left the company, so it went to you.";
      assert.strictEqual((yield* runs(ctx, won.id))[0]?.outcome, "Saved W-1. " + left);
      assert.strictEqual((yield* runs(ctx, button.id))[0]?.outcome, "Completed. " + left);
      const owners = yield* ctx.sql<{ owner: string }>`SELECT owner_id AS owner FROM kin_records
        WHERE org_id = ${ctx.orgId} AND register_id = 'work'`;
      assert.deepStrictEqual(
        owners.map((row) => row.owner),
        [ctx.personId, ctx.personId, ctx.personId],
      );
      assert.include(
        (yield* cards(person(ctx))).find((card) => card.id === won.id)!.summary,
        'for "the maker, as that person has left"',
      );
    }),
  ),
);

it.effect("a workflow's summary names tasks, deals, dates and team fields as the screens do", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      const summary = (def: Process) =>
        Effect.map(
          propose(actor(ctx), "words", { preview: def }),
          (preview) => preview.workflow.summary,
        );
      const notify = [{ action: "sendMessage", with: { text: "Invented note" } }] as const;
      assert.include(
        yield* summary({
          name: "Invented start",
          start: { when: "changed", list: "work", field: "state", becomes: "doing" },
          steps: notify,
        }),
        "When a task’s Status changes to In progress.",
      );
      assert.include(
        yield* summary({
          name: "Invented due",
          start: { when: "date", list: "work", field: "due", days: -2 },
          steps: notify,
        }),
        "2 days before a task’s Due.",
      );
      assert.include(
        yield* summary(followUp),
        "When someone marks an open deal Won, the whole team will see the task assigned to you.",
      );
      const list = yield* proposalFor(ctx.orgId, {
        name: "Incidents",
        team: true,
        fields: [{ label: "Severity", type: "choice", choices: ["Low", "Critical"] }],
      });
      yield* defineList(ctx.orgId, list, 0);
      const incident = yield* summary({
        name: "Invented incident",
        start: { when: "created", list: `list:${list.id}` },
        condition: { calculation: "equal", values: [{ field: "severity" }, "Critical"] },
        steps: [{ action: "createTask", with: { title: "Invented follow-up" } }],
      });
      assert.include(incident, "Only goes ahead if the incident’s Severity equals Critical.");
      assert.notInclude(incident, '"severity"');
    }),
  ),
);

it.effect(
  "preview and draft name the co-owner whose Won rule is on, and say nothing about it",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { river, cedar } = yield* sales(ctx);
        const scoped = (key: string): Process => ({
          ...followUp,
          condition: { calculation: "equal", values: [{ field: "client" }, key] },
        });
        const mine = yield* propose(actor(ctx), "mine", { draft: followUp });
        const { id } = yield* activated(ctx, {
          ...scoped(river.key),
          name: "Invented private rule",
        });
        yield* ctx.sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
        VALUES ('peer', ${ctx.orgId}, 'peer', 'Invented Zoya', 'co_owner', ${at})`;
        yield* ctx.sql`UPDATE kin_space_processes SET person_id = 'peer', space_id = 'other-space'
        WHERE org_id = ${ctx.orgId} AND process_id = ${id}`;
        const refusals = [
          yield* Effect.flip(propose(actor(ctx), "check", { preview: scoped(river.key) })),
          yield* Effect.flip(propose(actor(ctx), "save", { draft: followUp })),
          yield* Effect.flip(act(ctx, mine.workflow.id!, mine.rev, "activate", "race")),
        ];
        for (const error of refusals) {
          if (!isChatError(error)) return assert.fail("Expected a refusal");
          assert.strictEqual(
            error.message,
            "“Invented Zoya” already has a rule for won deals turned on. Ask them to change it.",
          );
        }
        assert.lengthOf(yield* cards(person(ctx)), 1);
        yield* propose(actor(ctx), "separate", { draft: scoped(cedar.key) });
      }),
    ),
);

const recordFlow: Process = {
  name: "Check this task",
  start: { when: "recordButton", list: "work" },
  steps: [{ action: "sendMessage", with: { text: { field: "title" } } }],
};
const pressRecord = (
  ctx: Ctx,
  id: string,
  row: { key: string; rev: number },
  space = "tasks",
  personId = ctx.personId,
  requestId = "tap",
) =>
  Effect.gen(function* () {
    const { orgId } = ctx;
    const caller = KinSpaces.personCaller(
      [{ _tag: "person", orgId, personId }],
      orgId,
      "kin.spaces.shape",
    );
    if (!("person" in caller)) return yield* caller;
    return yield* KinSpaces.shape(caller, {
      space,
      orgId,
      processAction: {
        id,
        rev: 2,
        action: "run",
        requestId,
        record: { key: KinRecordKey.make(row.key), rev: row.rev },
      },
    });
  });

it.effect("presses a record once and uses its safe values as of the press", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { river, task, records, writer } = yield* clientWork(ctx);
      const row = yield* task("Studio tour", river.recordId);
      const { id } = yield* activated(ctx, recordFlow);
      const card = (yield* cards(person(ctx)))[0]!;
      assert.strictEqual(card.recordList, "work");
      assert.isFalse(card.manual);
      yield* Effect.flip(act(ctx, id, 2, "run", "no-record"));
      assert.isTrue((yield* pressRecord(ctx, id, row)).ok);
      assert.isTrue((yield* pressRecord(ctx, id, row)).ok);
      assert.lengthOf(yield* runs(ctx, id), 1);
      yield* records.update(ctx.orgId, writer, row.key, { title: "Changed later" }, row.rev);
      yield* drain(ctx.orgId);
      assert.deepStrictEqual(yield* messages(ctx), ["Studio tour"]);
      assert.strictEqual((yield* cards(person(ctx)))[0]?.latest, "Completed");
    }),
  ),
);

it.effect("refuses private, wrong-list and stale records, and rechecks access on execution", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { river, task, records, writer } = yield* clientWork(ctx);
      const { id } = yield* activated(ctx, recordFlow);
      const peer = KinPersonId.make("peer");
      yield* ctx.sql`INSERT INTO kin_people(person_id,org_id,handle,display_name,access,created_at)
      VALUES (${peer},${ctx.orgId},'peer','Peer','co_owner',${at})`;
      const hidden = yield* task("Private", river.recordId, false);
      const row = yield* task("Visit", river.recordId);
      assert.isUndefined(
        (yield* cards({ ...person(ctx), personId: peer }, "owners"))[0]?.recordList,
      );
      yield* Effect.flip(pressRecord(ctx, id, row, "tasks", peer));
      for (const wrong of [hidden, river, { ...row, rev: row.rev + 1 }])
        yield* Effect.flip(pressRecord(ctx, id, wrong));
      assert.lengthOf(yield* runs(ctx, id), 0);
      yield* pressRecord(ctx, id, row);
      yield* records.update(ctx.orgId, writer, row.key, { sensitive: true }, row.rev);
      yield* drain(ctx.orgId);
      assert.deepStrictEqual(yield* messages(ctx), []);
    }),
  ),
);

it.effect("refuses another member, a paused workflow and an archived Space before enqueueing", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId, sql } = ctx;
      const { river, task } = yield* clientWork(ctx);
      const row = yield* task("Prepare tour", river.recordId);
      const space = "mine-inventedrota00001";
      const member = KinPersonId.make("member");
      yield* sql`INSERT INTO kin_people(person_id,org_id,handle,display_name,access,created_at)
      VALUES (${member},${orgId},'member','Member','member',${at})`;
      yield* sql`INSERT INTO kin_space_shapes (org_id,space_id,person_id,rev,body_json,set_by,via,set_at)
      VALUES (${orgId},${space},${personId},1,'{"version":1,"name":"Rota","pages":[{"id":"home","blocks":[]}]}','person:owner','rpc',1)`;
      const made = yield* propose({ ...actor(ctx), space }, "press", { draft: recordFlow });
      const id = made.workflow.id!;
      const here = { ...person(ctx), space };
      yield* control(here, { id, rev: 1, action: "activate", requestId: "on" });
      yield* Effect.flip(pressRecord(ctx, id, row, space, member));
      yield* control(here, { id, rev: 2, action: "pause", requestId: "pause" });
      const paused = yield* Effect.flip(pressRecord(ctx, id, row, space));
      assert.strictEqual(paused.message, "This workflow is paused.");
      const caller = KinSpaces.personCaller(
        [{ _tag: "person", orgId, personId }],
        orgId,
        "kin.spaces.shape",
      );
      if (!("person" in caller)) return yield* caller;
      yield* KinSpaces.shape(caller, { orgId, space, rev: 1, archive: true });
      const archived = yield* Effect.flip(pressRecord(ctx, id, row, space));
      assert.strictEqual(archived.message, "This Space is archived.");
      assert.lengthOf(yield* runs(ctx, id), 0);
    }),
  ),
);

it.effect("gives the same refusal for every unusable record and queues nothing", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { sql, orgId, personId } = ctx;
      const { river, cedar, task, records, writer } = yield* clientWork(ctx);
      const { id } = yield* activated(ctx, recordFlow);
      const row = yield* task("Shared", river.recordId);
      const peer = KinPersonId.make("peer");
      yield* sql`INSERT INTO kin_people(person_id,org_id,handle,display_name,access,created_at)
        VALUES (${peer},${orgId},'peer','Peer','co_owner',${at})`;
      const privateTask = yield* records.create(
        orgId,
        { ...ownerWriter(peer), teamShared: false },
        {
          list: "work",
          originKey: "private",
          title: "Private",
          owner: { _tag: "person", personId: peer },
        },
      );
      const secret = yield* task("Sensitive", river.recordId);
      const sensitive = yield* records.update(
        orgId,
        writer,
        secret.key,
        { sensitive: true },
        secret.rev,
      );
      const other = yield* records.update(orgId, writer, cedar.key, { sensitive: true }, cedar.rev);
      const held = yield* task("Held", river.recordId);
      yield* sql`INSERT INTO kin_holds (hold_id,org_id,record_id,until_at,set_by_kind,set_by_id,set_at)
        VALUES ('hold',${orgId},${held.recordId},60000,'person',${personId},0)`;
      const suggestion = yield* task("Suggestion", river.recordId);
      yield* sql`UPDATE kin_records SET confirmed=0 WHERE record_id=${suggestion.recordId}`;

      const list = yield* proposalFor(orgId, {
        name: "Inspections",
        fields: [{ label: "Score", type: "number" }],
        team: true,
      });
      yield* defineList(orgId, list, 0);
      const entry = yield* records.create(orgId, writer, {
        list: list.id,
        originKey: "entry",
        title: "Inspection",
        owner: { _tag: "person", personId },
      });
      const custom = yield* activated(ctx, {
        ...recordFlow,
        name: "Inspect",
        start: { when: "recordButton", list: `list:${list.id}` },
      });
      yield* sql`UPDATE kin_registers SET definition_json=json_set(definition_json,'$.teamSince',${entry.row.createdAt + 1})
        WHERE org_id=${orgId} AND register_id=${list.id}`;

      const cases = [
        ["missing", id, { key: "W-999", rev: 1 }],
        ["wrong revision", id, { ...row, rev: row.rev + 1 }],
        ["other list", id, river],
        ["sensitive on another list", id, other],
        ["private to a co-owner", id, privateTask.row],
        ["sensitive", id, sensitive],
        ["held", id, held],
        ["unconfirmed", id, suggestion],
        ["private list entry", custom.id, entry.row],
        ["archived list", custom.id, entry.row],
      ] as const;
      const answers = [];
      for (const [name, flow, record] of cases) {
        if (name === "archived list")
          yield* sql`UPDATE kin_registers SET archived_at=1,definition_json=json_set(definition_json,'$.teamSince',0)
            WHERE org_id=${orgId} AND register_id=${list.id}`;
        const error = yield* Effect.flip(pressRecord(ctx, flow, record));
        answers.push([name, reasonOf(error), error.message]);
      }
      assert.isEmpty(yield* runs(ctx, id));
      assert.isEmpty(yield* runs(ctx, custom.id));
      assert.deepStrictEqual(
        answers,
        cases.map(([name]) => [
          name,
          "invalid_state",
          "Open a current record this workflow can use.",
        ]),
      );
    }),
  ),
);

it.effect("checks a record button condition before starting a run", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { river, cedar, task, scoped } = yield* clientWork(ctx);
      const yes = yield* task("Review", river.recordId);
      const no = yield* task("Visit", cedar.recordId);
      for (const condition of [
        { calculation: "equal", values: [{ field: "title" }, "Review"] } as const,
        scoped.condition!,
      ]) {
        const { id } = yield* activated(ctx, {
          ...recordFlow,
          name: condition === scoped.condition ? "By client" : "By title",
          condition,
        });
        const error = yield* Effect.flip(pressRecord(ctx, id, no));
        assert.strictEqual(error.message, "This workflow doesn't apply to this record.");
        assert.isEmpty(yield* runs(ctx, id));
        assert.isTrue((yield* pressRecord(ctx, id, yes)).ok);
        assert.lengthOf(yield* runs(ctx, id), 1);
      }
    }),
  ),
);

const calendar = Effect.fn("test.calendar")(function* (ctx: Ctx) {
  const { orgId, personId, sql } = ctx;
  yield* sql`INSERT INTO kin_trigger_settings VALUES (${orgId}, 'America/New_York', '08:30', '18:30',
    '03:00', 0, 1, '09:00', '{"from":"22:00","to":"08:30"}')
    ON CONFLICT(org_id) DO UPDATE SET time_zone=excluded.time_zone,quiet_hours_json=excluded.quiet_hours_json`;
  const records = yield* KinRecords;
  const writer = ownerWriter(personId);
  const create = (title: string, date: string, list = "work") =>
    records
      .create(orgId, writer, {
        list,
        originKey: title,
        title,
        owner: { _tag: "person", personId },
        ...(list === "work" ? { dueAt: Date.parse(date) } : { fields: { renewal: date } }),
      })
      .pipe(Effect.map(({ row }) => row));
  return { create, records, writer };
});
const onDate: Process = {
  name: "Call before renewal",
  start: { when: "date", list: "work", field: "due", days: 0 },
  steps: [
    {
      action: "createTask",
      with: { title: { calculation: "join", values: ["Call ", { field: "title" }] } },
    },
  ],
};

it.effect("date starts use company days across spring DST and month end, after quiet hours", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { create } = yield* calendar(ctx);
      const def = {
        ...onDate,
        start: { when: "date", list: "work", field: "due", days: -30 },
      } as const;
      // April 8 at 03:30 UTC is April 7 in New York. Minus 30 days is March 8.
      const due = "2026-04-08T03:30:00Z";
      const preview = yield* propose(actor(ctx), "sample", { preview: def, example: { due } });
      assert.deepInclude(preview.workflow, { runDay: "2026-03-08" });
      yield* create("River", due);
      yield* create("Cedar", "2026-04-08T04:00:00Z");
      const { id, rev } = yield* activated(ctx, def);
      assert.include((yield* cards(person(ctx)))[0]!.summary, "30 days before");
      yield* TestClock.setTime(Date.parse("2026-03-08T12:29:00Z"));
      yield* tick(ctx.orgId);
      assert.isEmpty(yield* runs(ctx, id));
      yield* TestClock.adjust("1 minute");
      yield* Effect.all([tick(ctx.orgId), tick(ctx.orgId)], { concurrency: 2 });
      assert.lengthOf(yield* tasks(ctx, "Call River"), 1);
      assert.isEmpty(yield* tasks(ctx, "Call Cedar"));
      // A cold pass cannot rely on the last tick, or on the 100 most recent receipts.
      yield* ctx.sql`DELETE FROM kin_process_runs WHERE process_id=${id}`;
      yield* act(ctx, id, rev, "pause", "pause");
      yield* act(ctx, id, rev + 1, "activate", "back");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const file = (yield* fs.makeTempDirectoryScoped()) + "/restarted.sqlite";
          yield* ctx.sql`VACUUM INTO ${file}`;
          yield* Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* tick(ctx.orgId);
            assert.deepStrictEqual(
              yield* sql`SELECT next_at FROM kin_space_processes WHERE process_id=${id}`,
              [{ next_at: Date.parse("2026-03-09T04:00:00Z") }],
            );
            assert.isEmpty(yield* runs({ ...ctx, sql }, id));
            assert.lengthOf(yield* tasks({ ...ctx, sql }, "Call River"), 1);
          }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: file })));
        }),
      ).pipe(Effect.provide(NodeServices.layer));
      yield* tick(ctx.orgId);
      assert.isEmpty(yield* runs(ctx, id));
      yield* TestClock.adjust("1 day");
      yield* tick(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Call Cedar"), 1);
      assert.lengthOf(yield* tasks(ctx, "Call River"), 1);
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect(
  "date starts catch up at most three days after activation, downtime, pause and edits",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { create, records, writer } = yield* calendar(ctx);
        const { orgId } = ctx;
        yield* TestClock.setTime(Date.parse("2026-05-10T15:00:00Z"));
        const due = (day: number) => `2026-05-${String(day).padStart(2, "0")}T15:00:00Z`;
        yield* create("Old", due(6));
        let row = yield* create("Birch", due(7));
        const { id, rev } = yield* activated(ctx, onDate);
        yield* tick(orgId);
        assert.lengthOf(yield* tasks(ctx, "Call Birch"), 1);
        assert.isEmpty(yield* tasks(ctx, "Call Old"));
        const move = Effect.fn("test.changeDue")(function* (day: number) {
          row = yield* records.update(
            orgId,
            writer,
            row.key,
            { dueAt: Date.parse(due(day)) },
            row.rev,
          );
          yield* tick(orgId);
        });
        yield* move(15);
        yield* move(6);
        yield* move(7);
        assert.lengthOf(yield* runs(ctx, id), 1);
        yield* move(9);
        yield* create("Late", due(8));
        yield* tick(orgId);
        assert.lengthOf(yield* tasks(ctx, "Call Birch"), 2);
        assert.lengthOf(yield* tasks(ctx, "Call Late"), 1);
        yield* move(11);
        yield* act(ctx, id, rev, "pause", "pause");
        yield* TestClock.adjust("1 day");
        yield* tick(orgId);
        assert.lengthOf(yield* runs(ctx, id), 3);
        yield* TestClock.adjust("3 days");
        yield* act(ctx, id, rev + 1, "activate", "resume");
        yield* tick(orgId);
        assert.lengthOf(yield* tasks(ctx, "Call Birch"), 3);
        yield* create("Missed", due(15));
        yield* create("Recent", due(16));
        yield* tick(orgId);
        yield* TestClock.adjust("5 days");
        yield* tick(orgId);
        assert.isEmpty(yield* tasks(ctx, "Call Missed"));
        assert.lengthOf(yield* tasks(ctx, "Call Recent"), 1);
        assert.lengthOf(yield* runs(ctx, id), 5);
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

it.effect("renaming a date workflow does not repeat today’s or late tasks", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { create } = yield* calendar(ctx);
      yield* TestClock.setTime(Date.parse("2026-05-10T15:00:00Z"));
      yield* create("River", "2026-05-10T16:00:00Z");
      yield* create("Cedar", "2026-05-07T16:00:00Z");
      const { id, rev } = yield* activated(ctx, onDate);
      yield* tick(ctx.orgId);
      assert.lengthOf(yield* runs(ctx, id), 2);
      yield* act(ctx, id, rev, "pause", "pause");
      const renamed = yield* propose(actor(ctx), "rename", {
        id,
        rev: rev + 1,
        draft: { ...onDate, name: "Renewal calls" },
      });
      yield* act(ctx, id, renamed.rev, "activate", "resume");
      yield* tick(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Call River"), 1);
      assert.lengthOf(yield* tasks(ctx, "Call Cedar"), 1);
      assert.lengthOf(yield* runs(ctx, id), 2);
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect.each([
  { edit: "moving the time", due: "2026-04-07T21:00:00Z", allDay: false },
  { edit: "switching to all-day", due: "2026-04-08T03:59:59.999Z", allDay: true },
])("$edit on the same company day does not repeat a date run", ({ due, allDay }) =>
  run((ctx) =>
    Effect.gen(function* () {
      const { create, records, writer } = yield* calendar(ctx);
      yield* TestClock.setTime(Date.parse("2026-03-08T15:00:00Z"));
      const row = yield* create("River", "2026-04-07T20:00:00Z");
      const { id } = yield* activated(ctx, {
        ...onDate,
        start: { when: "date", list: "work", field: "due", days: -30 },
      });
      yield* tick(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Call River"), 1);
      const edited = yield* records.update(
        ctx.orgId,
        writer,
        row.key,
        {
          dueAt: Date.parse(due),
          dueAllDay: allDay,
        },
        row.rev,
      );
      yield* tick(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Call River"), 1);
      assert.lengthOf(yield* runs(ctx, id), 1);
      yield* records.update(
        ctx.orgId,
        writer,
        row.key,
        {
          dueAt: Date.parse("2026-04-08T04:00:00Z"),
          dueAllDay: false,
        },
        edited.rev,
      );
      yield* TestClock.adjust("1 day");
      yield* tick(ctx.orgId);
      assert.lengthOf(yield* tasks(ctx, "Call River"), 2);
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect("date starts skip inaccessible records and false conditions without queuing a run", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { create, records, writer } = yield* calendar(ctx);
      const { orgId, personId, sql } = ctx;
      const due = "2026-03-15T16:00:00Z";
      yield* TestClock.setTime(Date.parse(due));
      const { id } = yield* activated(ctx, {
        ...onDate,
        condition: { calculation: "notEqual", values: [{ field: "title" }, "No"] },
      });
      for (const name of ["Yes", "No", "Sensitive", "Private", "Held", "Unconfirmed"])
        yield* create(name, due);
      const original = yield* create("First title", due);
      const keyed = yield* records.update(
        orgId,
        writer,
        original.key,
        { title: "Keyed" },
        original.rev,
      );
      yield* sql`UPDATE kin_records SET sensitive=1 WHERE title='Sensitive'`;
      yield* sql`UPDATE kin_records SET team_shared=0 WHERE title='Private'`;
      yield* sql`UPDATE kin_records SET confirmed=0 WHERE title='Unconfirmed'`;
      yield* sql`UPDATE kin_record_changes SET coding_agent_key='key-1' WHERE org_id=${orgId} AND record_id=${keyed.recordId} AND rev=${keyed.rev}`;
      yield* sql`INSERT INTO kin_holds (hold_id,org_id,record_id,until_at,set_by_kind,set_by_id,set_at)
      SELECT 'hold',org_id,record_id,${Date.parse(due) + 60000},'person',${personId},0 FROM kin_records WHERE title='Held'`;
      const list = yield* proposalFor(orgId, {
        name: "Members",
        team: true,
        fields: [{ label: "Renewal", type: "date" }],
      });
      yield* defineList(orgId, list, 0);
      const other = yield* create("Other", "2026-03-15", list.id);
      yield* sql`UPDATE kin_records SET due_at=${Date.parse(due)} WHERE record_id=${other.recordId}`;
      yield* tick(orgId);
      assert.lengthOf(yield* tasks(ctx, "Call Yes"), 1);
      assert.lengthOf(yield* runs(ctx, id), 1);
      assert.isEmpty(yield* tasks(ctx, "Call Keyed"));
      assert.include((yield* cards(person(ctx)))[0]!.summary, "last edited by a coding agent");
      yield* records.update(orgId, writer, keyed.key, { title: "Checked" }, keyed.rev);
      yield* tick(orgId);
      assert.lengthOf(yield* tasks(ctx, "Call Checked"), 1);
      yield* create("Revoked", due);
      yield* sql`UPDATE kin_people SET access='member' WHERE person_id=${personId}`;
      yield* tick(orgId);
      assert.lengthOf(yield* runs(ctx, id), 2);
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect(
  "a date start passes over entries another workflow made, scheduled or already queued",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { create } = yield* calendar(ctx);
        const { orgId, sql } = ctx;
        yield* TestClock.setTime(Date.parse("2026-11-02T14:00:00Z"));
        const list = yield* proposalFor(orgId, {
          name: "Members",
          team: true,
          fields: [{ label: "Renewal", type: "date" }],
        });
        yield* defineList(orgId, list, 0);
        const key = `list:${list.id}` as const;
        const dated = yield* activated(ctx, {
          ...onDate,
          start: { when: "date", list: key, field: "renewal", days: 0 },
        });
        const maker = yield* activated(ctx, {
          name: "Start trial",
          start: { when: "button" },
          steps: [
            {
              action: "createEntry",
              with: { list: key, title: "By workflow", renewal: "2026-11-03" },
            },
          ],
        });
        yield* act(ctx, maker.id, maker.rev, "run", "trial");
        yield* drain(orgId);
        yield* create("By person", "2026-11-03", list.id);
        yield* TestClock.adjust("24 hours");
        yield* drain(orgId);
        assert.lengthOf(yield* tasks(ctx, "Call By person"), 1);
        assert.isEmpty(yield* tasks(ctx, "Call By workflow"));
        assert.lengthOf(yield* runs(ctx, dated.id), 1);

        // A run queued for it anyway is passed over when it executes.
        yield* sql`INSERT INTO kin_process_runs(org_id,process_id,version,run_id,event_seq,status,due_at,created_at,updated_at)
        SELECT ${orgId},${dated.id},1,'date:queued',c.seq,'queued',0,0,0
        FROM kin_records r JOIN kin_record_changes c USING(org_id,record_id)
        WHERE r.org_id=${orgId} AND r.title='By workflow' ORDER BY c.seq DESC LIMIT 1`;
        yield* drain(orgId);
        assert.isEmpty(yield* tasks(ctx, "Call By workflow"));
        assert.deepInclude(
          (yield* runs(ctx, dated.id)).find((one) => one.runId === "date:queued"),
          { status: "skipped" },
        );
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

it.effect("a date start follows who last wrote the date, a person or a workflow run", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { create, records, writer } = yield* calendar(ctx);
      const { orgId, personId } = ctx;
      yield* TestClock.setTime(Date.parse("2026-11-02T14:00:00Z"));
      const list = yield* proposalFor(orgId, {
        name: "Members",
        team: true,
        fields: [{ label: "Renewal", type: "date" }],
      });
      yield* defineList(orgId, list, 0);
      const key = `list:${list.id}` as const;
      const dated = yield* activated(ctx, {
        ...onDate,
        start: { when: "date", list: key, field: "renewal", days: 0 },
      });
      const maker = yield* activated(ctx, {
        name: "Start trial",
        start: { when: "button" },
        steps: ["Person edits", "Run edits"].map((title) => ({
          action: "createEntry",
          with: { list: key, title, renewal: "2026-11-20" },
        })),
      });
      yield* act(ctx, maker.id, maker.rev, "run", "trial");
      yield* drain(orgId);
      const made = yield* create("Run dates", "2026-11-20", list.id);
      // No step edits an existing entry's date yet, so these write as a run's steps would.
      const byRun = runWriter(personId, chief);
      const redate = (title: string, by: Writer) =>
        Effect.gen(function* () {
          const [row] = yield* ctx.sql<{ key: string; rev: number }>`SELECT key, rev
            FROM kin_records WHERE org_id = ${orgId} AND title = ${title}`;
          yield* records.update(
            orgId,
            by,
            row!.key,
            { fields: { renewal: "2026-11-03" } },
            row!.rev,
          );
        });
      yield* redate("Person edits", writer);
      yield* redate("Run edits", byRun);
      yield* redate(made.title, byRun);
      yield* TestClock.adjust("24 hours");
      yield* drain(orgId);
      yield* TestClock.adjust("24 hours");
      yield* drain(orgId);
      assert.lengthOf(yield* tasks(ctx, "Call Person edits"), 1);
      assert.isEmpty(yield* tasks(ctx, "Call Run edits"));
      assert.isEmpty(yield* tasks(ctx, "Call Run dates"));
      assert.lengthOf(yield* runs(ctx, dated.id), 1);
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect(
  "date starts read only safe team date fields and bound work for a 20,000-entry list",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { create } = yield* calendar(ctx);
        const { orgId, personId, sql } = ctx;
        yield* TestClock.setTime(Date.parse("2026-11-02T14:00:00Z"));
        const list = yield* proposalFor(orgId, {
          name: "Members",
          team: true,
          fields: [
            { label: "Renewal", type: "date" },
            { label: "Memo", type: "text" },
            { label: "Birthday", type: "date", sensitive: true },
          ],
        });
        yield* defineList(orgId, list, 0);
        const def = {
          ...onDate,
          start: { when: "date", list: `list:${list.id}`, field: "renewal", days: 1 },
        } as const;
        const preview = yield* propose(actor(ctx), "sample", {
          preview: def,
          example: { renewal: "2026-11-01" },
        });
        assert.deepInclude(preview.workflow, { runDay: "2026-11-02" });
        assert.include(
          preview.workflow.summary!,
          '1 day after a member’s Renewal.\nSkips records last edited by a coding agent.\n  1. Create a team task titled "Call " joined with the member’s title.',
        );
        for (const field of ["memo", "birthday", "before.renewal", "updated"]) {
          yield* Effect.flip(
            propose(actor(ctx), "bad", { draft: { ...def, start: { ...def.start, field } } }),
          );
        }
        const privateList = yield* proposalFor(orgId, {
          name: "Personal",
          fields: [{ label: "Renewal", type: "date" }],
        });
        yield* defineList(orgId, privateList, 0);
        // A private list is watched only on a date, and only to make owner-level tasks.
        for (const draft of [
          { ...def, start: { when: "created", list: `list:${privateList.id}` } },
          {
            ...def,
            start: { ...def.start, list: `list:${privateList.id}` },
            steps: [{ action: "createEntry", with: { list: `list:${list.id}`, title: "Copy" } }],
          },
        ] as const) {
          const denied = yield* Effect.flip(propose(actor(ctx), "private", { draft }));
          assert.strictEqual(reasonOf(denied), "not_allowed");
        }
        yield* create("Aspen", "2026-11-01", list.id);
        yield* create("Beech", "2026-11-01T23:59", list.id);
        yield* sql`WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<19998)
      INSERT INTO kin_records(org_id,register_id,record_id,key,title,owner_kind,owner_id,fields_json,created_by_kind,origin_key,created_at,updated_at)
      SELECT ${orgId},${list.id},'test-'||n,'B-'||n,'Later','person',${personId},'{"renewal":"2027-01-01"}','person','test-'||n,1,1 FROM nums`;
        yield* sql`INSERT INTO kin_record_changes (org_id,record_id,rev,at,actor_kind,actor_id,via,kind,fields_json)
          SELECT org_id,record_id,1,1,'person',${personId},'owner','created','[]'
          FROM kin_records WHERE register_id=${list.id} AND record_id LIKE 'test-%'`;
        const { id } = yield* activated(ctx, def);
        yield* tick(orgId);
        assert.lengthOf(yield* runs(ctx, id), 2);
        assert.lengthOf(yield* tasks(ctx, "Call Aspen"), 1);
        assert.lengthOf(yield* tasks(ctx, "Call Beech"), 1);
        // A second pass sees every date due. Only one bounded batch may leave SQLite.
        yield* act(ctx, id, 2, "pause", "again");
        yield* sql`UPDATE kin_records SET fields_json='{"renewal":"2026-11-01"}' WHERE register_id=${list.id}`;
        yield* act(ctx, id, 3, "activate", "again2");
        yield* tick(orgId);
        const pending = sql<{
          n: number;
        }>`SELECT count(*) AS n FROM kin_process_date_candidates WHERE process_id=${id}`;
        assert.deepStrictEqual(yield* pending, [{ n: 19968 }]);
        yield* tick(orgId);
        assert.deepStrictEqual(yield* pending, [{ n: 19936 }]);
        yield* act(ctx, id, 4, "pause", "hold");
        assert.deepStrictEqual(yield* pending, [{ n: 0 }]);
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

it.effect(
  "a date workflow on a private list makes Only me tasks, for owner level and the teammate it names",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { create, records, writer } = yield* calendar(ctx);
        const { orgId, personId, sql } = ctx;
        yield* TestClock.setTime(Date.parse("2026-11-02T14:00:00Z"));
        yield* forZoya(ctx);
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
          VALUES ('meera', ${orgId}, 'meera', 'Invented Meera', 'co_owner', ${at})`;
        const vendors = yield* proposalFor(orgId, {
          name: "Vendor contracts",
          amount: true,
          fields: [{ label: "Renewal", type: "date" }],
        });
        yield* defineList(orgId, vendors, 0);
        const lumen = yield* create("Lumen Cloud", "2026-11-01", vendors.id);
        assert.strictEqual(lumen.sensitive, 1);
        // A person's own label stays theirs: no workflow reads it.
        const marked = yield* create("Harbour Print", "2026-11-01", vendors.id);
        yield* records.update(orgId, writer, marked.key, { sensitive: true }, marked.rev);
        const renegotiate: Process = {
          name: "Renegotiate before renewal",
          start: { when: "date", list: `list:${vendors.id}`, field: "renewal", days: 1 },
          steps: [
            {
              action: "createTask",
              with: {
                title: { calculation: "join", values: ["Renegotiate ", { field: "title" }] },
              },
            },
            {
              action: "createTask",
              with: { title: "Check vendor terms", assignee: "Invented Zoya" },
            },
            {
              action: "createTask",
              with: { title: "Approve renewal", assignee: "Invented Meera" },
            },
          ],
        };
        // Before it is on, the maker reads who sees what, field by field.
        const preview = yield* propose(actor(ctx), "sample", {
          preview: {
            ...renegotiate,
            steps: [
              {
                action: "createTask",
                with: { title: "Check vendor terms", assignee: "Invented Zoya" },
              },
            ],
          },
          example: { renewal: "2026-11-01" },
        });
        assert.include(
          preview.workflow.summary!,
          'It watches a private list: only owners and co-owners see this workflow, and each task it makes is marked Only me.\n"Invented Zoya" will see only the tasks given to them: the plain title and notes written here, and nothing from the list.\nChecks eligible private entries',
        );
        assert.include(
          preview.workflow.summary!,
          '1. Create a private task for "Invented Zoya" titled "Check vendor terms".',
        );
        const { id } = yield* activated(ctx, renegotiate);
        yield* tick(orgId);
        yield* drain(orgId);
        const made = yield* sql<{
          title: string;
          holder: string;
          sensitive: number;
          markedBy: string;
          teamShared: number;
        }>`SELECT title, owner_id AS holder, sensitive, marked_by_person_id AS "markedBy",
            team_shared AS "teamShared"
          FROM kin_records WHERE org_id = ${orgId} AND register_id = 'work' ORDER BY rowid`;
        const only = { sensitive: 1, markedBy: personId, teamShared: 0 };
        assert.deepStrictEqual(made, [
          { title: "Renegotiate Lumen Cloud", holder: personId, ...only },
          { title: "Check vendor terms", holder: "zoya", ...only },
          { title: "Approve renewal", holder: "meera", ...only },
        ]);
        const [run] = yield* runs(ctx, id);
        assert.strictEqual(run?.status, "done");
        assert.strictEqual(run?.outcome, "Completed");

        // Zoya, a member, has the one task she was named for, and nothing else: no other task,
        // no entry or amount, no workflow, no search hit.
        const zoya = { _tag: "person" as const, orgId, personId: KinPersonId.make("zoya") };
        const listed = yield* KinWork.list([zoya], { orgId, list: "work" });
        assert.deepStrictEqual(
          listed.records.map((record) => record.title),
          ["Check vendor terms"],
        );
        assert.deepStrictEqual(
          (yield* KinWork.list([zoya], { orgId, list: vendors.id })).records,
          [],
        );
        const keys = yield* sql<{ key: string }>`SELECT key FROM kin_records
          WHERE org_id = ${orgId} AND register_id IN ('work', ${vendors.id})
            AND title <> 'Check vendor terms'`;
        for (const { key } of keys)
          assert.include(yield* Effect.flip(KinWork.get([zoya], { orgId, key })), {
            reason: "not_found",
          });
        assert.notProperty(yield* KinSpaces.view([zoya], { orgId, space: "tasks" }), "processes");
        const owner = { _tag: "person" as const, orgId, personId };
        assert.lengthOf(
          (yield* KinSpaces.view([owner], { orgId, space: "tasks" })).processes ?? [],
          1,
        );
        const found = yield* OwnerDocs.search([zoya], { orgId, text: "Lumen", closed: true });
        assert.deepStrictEqual(found.hits, []);
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

it.effect.each(["settings", "chat"] as const)(
  "a private-list workflow keeps making Only me tasks after its list is shared (%s)",
  (path) =>
    run((ctx) =>
      Effect.gen(function* () {
        const { create } = yield* calendar(ctx);
        const { orgId, sql } = ctx;
        yield* TestClock.setTime(Date.parse("2026-11-02T14:00:00Z"));
        yield* forZoya(ctx);
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
          VALUES ('meera', ${orgId}, 'meera', 'Invented Meera', 'co_owner', ${at})`;
        yield* scopesNamed(orgId);
        const vendors = yield* proposalFor(orgId, {
          name: "Vendors",
          fields: [{ label: "Renewal", type: "date" }],
        });
        yield* defineList(orgId, vendors, 0);
        const { id } = yield* activated(ctx, {
          name: "Renewals",
          start: { when: "date", list: `list:${vendors.id}`, field: "renewal", days: 0 },
          steps: [
            {
              action: "createTask",
              with: { title: "Restricted vendor debrief", notes: "Private terms, draft" },
            },
          ],
        });
        const made = sql<{ key: string; sensitive: number; shared: number }>`SELECT key,
          sensitive, team_shared AS shared FROM kin_records
          WHERE org_id = ${orgId} AND register_id = 'work' ORDER BY rowid`;
        const private_ = "1. Create a private task titled";
        const card = () =>
          cards(person(ctx)).pipe(Effect.map((all) => all.find((one) => one.id === id)!));
        const approved = yield* card();
        assert.include(approved.summary, private_);
        yield* create("Before", "2026-11-02", vendors.id);
        yield* drain(orgId);
        const said = (yield* messages(ctx)).length;

        yield* TestClock.adjust("1 minute");
        if (path === "settings") {
          const meera = [{ _tag: "person" as const, orgId, personId: KinPersonId.make("meera") }];
          const { rev } = (yield* listDef(orgId, vendors.id))!;
          yield* updateList(meera, { orgId, list: vendors.id, rev, team: true });
        } else {
          const share = yield* proposalFor(orgId, { list: vendors.id, team: true });
          yield* defineList(orgId, share, Date.parse("2026-11-02T14:01:00Z"));
        }
        yield* TestClock.adjust("1 minute");
        yield* create("After", "2026-11-02", vendors.id);
        yield* drain(orgId);

        // Same approval, same audience: on, unchanged, with no new card or message.
        const rows = yield* made;
        assert.deepStrictEqual(
          rows.map(({ sensitive, shared }) => ({ sensitive, shared })),
          [
            { sensitive: 1, shared: 0 },
            { sensitive: 1, shared: 0 },
          ],
        );
        const zoya = [{ _tag: "person" as const, orgId, personId: KinPersonId.make("zoya") }];
        assert.deepStrictEqual((yield* KinWork.list(zoya, { orgId, list: "work" })).records, []);
        for (const { key } of rows)
          assert.include(yield* Effect.flip(KinWork.get(zoya, { orgId, key })), {
            reason: "not_found",
          });
        const after = yield* card();
        assert.include(after, { status: "active", rev: approved.rev });
        assert.include(after.summary, private_);
        // It reads the shared entries now; only the tasks it makes stay Only me.
        assert.include(after.summary, "Checks eligible shared entries");
        assert.notInclude(after.summary, "It watches a private list");
        assert.lengthOf(yield* messages(ctx), said);

        // Turning it on again is the approval of a team task, as the card now says.
        yield* act(ctx, id, after.rev, "pause", "off");
        assert.include((yield* card()).summary, "1. Create a team task titled");
        yield* act(ctx, id, after.rev + 1, "activate", "on-team");
        yield* TestClock.adjust("1 minute");
        yield* create("Later", "2026-11-02", vendors.id);
        yield* drain(orgId);
        assert.deepInclude((yield* made).at(-1), { sensitive: 0, shared: 1 });
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

/** A Vendors list, a date rule on it, and what a member sees of the tasks it makes. */
const vendorRule = Effect.fn("test.vendorRule")(function* (ctx: Ctx, team: boolean) {
  const { create } = yield* calendar(ctx);
  const { orgId, sql } = ctx;
  yield* TestClock.setTime(Date.parse("2026-11-02T14:00:00Z"));
  yield* forZoya(ctx);
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
    VALUES ('meera', ${orgId}, 'meera', 'Invented Meera', 'co_owner', ${at})`;
  yield* scopesNamed(orgId);
  const vendors = yield* proposalFor(orgId, {
    name: "Vendors",
    ...(team ? { team } : {}),
    fields: [{ label: "Renewal", type: "date" }],
  });
  yield* defineList(orgId, vendors, 0);
  const rule: Process = {
    name: "Renewals",
    start: { when: "date", list: `list:${vendors.id}`, field: "renewal", days: 0 },
    steps: [{ action: "createTask", with: { title: "Vendor debrief", notes: "Private terms" } }],
  };
  const meera = [{ _tag: "person" as const, orgId, personId: KinPersonId.make("meera") }];
  const zoya = [{ _tag: "person" as const, orgId, personId: KinPersonId.make("zoya") }];
  return {
    rule,
    share: (to: boolean) =>
      Effect.gen(function* () {
        const { rev } = (yield* listDef(orgId, vendors.id))!;
        yield* updateList(meera, { orgId, list: vendors.id, rev, team: to });
      }),
    /** Makes a dated entry, runs what is due, and says who sees the newest task. */
    next: (title: string) =>
      Effect.gen(function* () {
        yield* create(title, "2026-11-02", vendors.id);
        yield* drain(orgId);
        const [task] = yield* sql<{ sensitive: number; shared: number }>`SELECT sensitive,
          team_shared AS shared FROM kin_records
          WHERE org_id = ${orgId} AND register_id = 'work' ORDER BY rowid DESC LIMIT 1`;
        const seen = (yield* KinWork.list(zoya, { orgId, list: "work" })).records.length;
        return { ...task, seen };
      }),
  };
});
const onlyMe = { sensitive: 1, shared: 0 };
const team = { sensitive: 0, shared: 1 };

it.effect(
  "a workflow approved for the team stays team after its list is closed and shared again",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { rule, share, next } = yield* vendorRule(ctx, true);
        yield* activated(ctx, rule);
        yield* TestClock.adjust("1 minute");
        yield* share(false);
        yield* TestClock.adjust("1 minute");
        yield* share(true);
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(yield* next("After"), { ...team, seen: 1 });
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

it.effect(
  "turning on from a dialog that said Only me stays Only me if the list was shared meanwhile",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { rule, share, next } = yield* vendorRule(ctx, false);
        const draft = yield* propose(actor(ctx), "wake-1", { draft: rule });
        const id = draft.workflow.id!;
        const shown = (yield* cards(person(ctx))).find((one) => one.id === id)!;
        assert.include(shown.summary, "1. Create a private task titled");
        assert.isTrue(shown.onlyMe);
        yield* TestClock.adjust("1 minute");
        yield* share(true);
        yield* control(person(ctx), {
          id,
          rev: shown.rev,
          action: "activate",
          requestId: "on",
          onlyMe: true,
        });
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(yield* next("After"), { ...onlyMe, seen: 0 });
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

it.effect("an Only me approval decides who its tasks are for, not its other steps", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql } = ctx;
      const { rule, share, next } = yield* vendorRule(ctx, true);
      const log = yield* proposalFor(orgId, { name: "Renewal log", team: true });
      yield* defineList(orgId, log, 0);
      const draft = yield* propose(actor(ctx), "wake-1", {
        draft: {
          ...rule,
          steps: [
            { action: "createEntry", with: { list: `list:${log.id}`, title: "Renewal logged" } },
            ...rule.steps,
          ],
        },
      });
      const id = draft.workflow.id!;
      yield* TestClock.adjust("1 minute");
      yield* share(false);
      const shown = (yield* cards(person(ctx))).find((one) => one.id === id)!;
      assert.isTrue(shown.onlyMe);
      yield* TestClock.adjust("1 minute");
      yield* share(true);
      yield* control(person(ctx), {
        id,
        rev: shown.rev,
        action: "activate",
        requestId: "on",
        onlyMe: true,
      });
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* next("After"), { ...onlyMe, seen: 0 });
      const logged = yield* sql<{ title: string }>`SELECT title FROM kin_records
        WHERE org_id = ${orgId} AND register_id = ${log.id}`;
      assert.deepStrictEqual(logged, [{ title: "Renewal logged" }]);
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

/** Turned on from a card that said Only me, its list shared again before the yes. */
const onlyMeAfterShare = Effect.fn("test.onlyMeAfterShare")(function* (
  ctx: Ctx,
  steps: Process["steps"],
) {
  const { rule, share, next } = yield* vendorRule(ctx, true);
  const draft = yield* propose(actor(ctx), "wake-1", { draft: { ...rule, steps } });
  const id = draft.workflow.id!;
  yield* TestClock.adjust("1 minute");
  yield* share(false);
  const shown = (yield* cards(person(ctx))).find((one) => one.id === id)!;
  assert.isTrue(shown.onlyMe);
  yield* TestClock.adjust("1 minute");
  yield* share(true);
  yield* control(person(ctx), {
    id,
    rev: shown.rev,
    action: "activate",
    requestId: "on",
    onlyMe: true,
  });
  yield* TestClock.adjust("1 minute");
  return { id, next };
});
const debrief = {
  action: "createTask",
  with: { title: "Vendor debrief", notes: "Private terms" },
  saveAs: "task",
} as const;

it.effect("an Only me run goes on to update the task it just made", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql } = ctx;
      const renamed = yield* onlyMeAfterShare(ctx, [
        debrief,
        { action: "updateRecord", with: { key: { variable: "task" }, rev: 1, title: "Renamed" } },
      ]);
      yield* renamed.next("First");
      const [made] = yield* sql<{ title: string; sensitive: number }>`SELECT title, sensitive
        FROM kin_records WHERE org_id = ${orgId} AND register_id = 'work'
        ORDER BY rowid DESC LIMIT 1`;
      assert.deepStrictEqual(made, { title: "Renamed", sensitive: 1 });
      assert.deepInclude((yield* runs(ctx, renamed.id))[0], { status: "done" });
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect("an Only me run links an entry to its own task without showing it to the team", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql } = ctx;
      const linked = yield* onlyMeAfterShare(ctx, [
        debrief,
        { action: "linkRecords", with: { key: { field: "key" }, other: { variable: "task" } } },
      ]);
      yield* linked.next("Second");
      assert.deepInclude((yield* runs(ctx, linked.id))[0], { status: "done" });
      const [pair] = yield* sql<{
        entry: string;
        task: string;
      }>`SELECT e.key AS entry, t.key AS task
        FROM kin_record_links l JOIN kin_records e ON e.org_id = l.org_id AND e.record_id = l.record_id
        JOIN kin_records t ON t.org_id = l.org_id AND t.record_id = l.target
        WHERE l.org_id = ${orgId} AND t.register_id = 'work'`;
      assert.isDefined(pair);
      const zoya = [{ _tag: "person" as const, orgId, personId: KinPersonId.make("zoya") }];
      const seen = JSON.stringify(yield* KinWork.get(zoya, { orgId, key: pair!.entry }));
      assert.notInclude(seen, pair!.task);
      assert.notInclude(seen, "Vendor debrief");
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect("a run still can't touch a private task it didn't make", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId, sql } = ctx;
      const { row } = yield* (yield* KinRecords).create(orgId, ownerWriter(personId), {
        originKey: "owner:private",
        list: "work",
        title: "Owner's own",
        sensitive: true,
        owner: { _tag: "person", personId },
      });
      const touch = yield* activated(ctx, {
        name: "Touch",
        start: { when: "button" },
        steps: [debrief, { action: "updateRecord", with: { key: row.key, rev: 1, title: "X" } }],
      });
      yield* act(ctx, touch.id, touch.rev, "run", "touch");
      yield* drain(orgId);
      assert.deepInclude((yield* runs(ctx, touch.id))[0], {
        status: "failed",
        outcome: `Step 2: No entry ${row.key} a workflow can use.`,
      });
      const [kept] = yield* sql<{ title: string }>`SELECT title FROM kin_records
        WHERE org_id = ${orgId} AND record_id = ${row.recordId}`;
      assert.strictEqual(kept!.title, "Owner's own");
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect("a list shared in the same millisecond a workflow is turned on keeps it Only me", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { rule, share, next } = yield* vendorRule(ctx, false);
      yield* activated(ctx, rule);
      yield* share(true);
      assert.deepStrictEqual(yield* next("After"), { ...onlyMe, seen: 0 });
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect("on upgrade a workflow already on keeps making what it made before", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, sql } = ctx;
      const { rule, share, next } = yield* vendorRule(ctx, true);
      // Shared, closed and shared again before the upgrade: its tasks are team tasks today.
      const { id } = yield* activated(ctx, rule);
      yield* TestClock.adjust("1 minute");
      yield* share(false);
      yield* TestClock.adjust("1 minute");
      yield* share(true);
      const personal = yield* proposalFor(orgId, {
        name: "Personal",
        fields: [{ label: "Renewal", type: "date" }],
      });
      yield* defineList(orgId, personal, 0);
      const mine = yield* activated(ctx, {
        ...rule,
        name: "Mine",
        start: { ...rule.start, list: `list:${personal.id}` } as Process["start"],
      });
      const button = yield* activated(ctx, { ...rule, name: "Button", start: { when: "button" } });
      yield* sql`UPDATE kin_space_processes SET audience = NULL`;
      yield* WorkflowAudience;
      const audiences = yield* sql<{ id: string; audience: string }>`SELECT process_id AS id,
        audience FROM kin_space_processes ORDER BY process_id`;
      assert.sameDeepMembers(
        [...audiences],
        [
          { id, audience: "team" },
          { id: mine.id, audience: "owners" },
          { id: button.id, audience: "team" },
        ],
      );
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* next("After"), { ...team, seen: 1 });
    }).pipe(Effect.provide(TestClock.layer())),
  ),
);

it.effect(
  "a co-owner's private-list workflow messages her in her own Chief chat, and no one else",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { create } = yield* calendar(ctx);
        const { orgId, sql } = ctx;
        yield* TestClock.setTime(Date.parse("2026-11-02T14:00:00Z"));
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
        VALUES ('meera', ${orgId}, 'meera', 'Invented Meera', 'co_owner', ${at})`;
        const chats = yield* KinChatService;
        const meeraChat = yield* chats.createDirect(
          { _tag: "person", orgId, personId: KinPersonId.make("meera") },
          { orgId, agentId: chief },
        );
        const vendors = yield* proposalFor(orgId, {
          name: "Vendor contracts",
          amount: true,
          fields: [{ label: "Renewal", type: "date" }],
        });
        yield* defineList(orgId, vendors, 0);
        yield* create("Lumen Cloud", "2026-11-01", vendors.id);
        const meera = { orgId, personId: KinPersonId.make("meera"), space: "tasks" };
        const draft = yield* propose({ ...meera, agentId: chief }, "wake-meera", {
          draft: {
            name: "Renewal heads-up",
            start: { when: "date", list: `list:${vendors.id}`, field: "renewal", days: 1 },
            steps: [
              { action: "sendMessage", with: { text: "Invented: a vendor renewal is due." } },
            ],
          },
        });
        const id = draft.workflow.id!;
        yield* control(meera, { id, rev: draft.rev, action: "activate", requestId: "on-meera" });
        yield* tick(orgId);
        yield* drain(orgId);
        assert.deepInclude((yield* runs(ctx, id))[0], { status: "done" });
        const bodies = (chatId: string) =>
          sql<{ body: string }>`SELECT body FROM kin_messages
          WHERE org_id = ${orgId} AND chat_id = ${chatId} AND body LIKE 'Invented: a vendor%'`.pipe(
            Effect.map((rows) => rows.map((row) => row.body)),
          );
        assert.deepStrictEqual(yield* bodies(meeraChat.chatId), [
          "Invented: a vendor renewal is due.",
        ]);
        assert.deepStrictEqual(yield* bodies(ctx.chat), []);
      }).pipe(Effect.provide(TestClock.layer())),
    ),
);

const LEFT = "The person this task was for has left the company, so it went to you.";
const zoyaButton = (name: string, steps: Process["steps"] = zoyaFollowUp.steps): Process => ({
  name,
  start: { when: "button" },
  steps,
});
const taskOwners = (ctx: Ctx) =>
  ctx.sql<{ owner: string }>`SELECT owner_id AS owner FROM kin_records
    WHERE org_id = ${ctx.orgId} AND register_id = 'work' ORDER BY rowid`.pipe(
    Effect.map((rows) => rows.map((row) => row.owner)),
  );
const pressed = Effect.fn("test.pressed")(function* (ctx: Ctx, id: string, requestId = "go") {
  yield* act(ctx, id, 2, "run", requestId);
  yield* drain(ctx.orgId);
  return (yield* runs(ctx, id)).at(-1)!;
});

it.effect("a run gives the task to the person stored, never a newcomer with their name", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      yield* forZoya(ctx);
      const flow = yield* activated(ctx, zoyaButton("Invented hand-off"));
      yield* ctx.sql`UPDATE kin_people SET removed_at = 1 WHERE person_id = 'zoya'`;
      yield* ctx.sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
        VALUES ('zoya-2', ${ctx.orgId}, 'zoya2', 'zoya', 'member', ${at})`;
      assert.strictEqual((yield* pressed(ctx, flow.id)).outcome, "Completed. " + LEFT);
      assert.deepStrictEqual(yield* taskOwners(ctx), [ctx.personId]);
    }),
  ),
);

it.effect("a maker who names themselves gets the task with no word about anyone leaving", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      const [maker] = yield* ctx.sql<{ name: string }>`SELECT display_name AS name
        FROM kin_people WHERE org_id = ${ctx.orgId} AND person_id = ${ctx.personId}`;
      const flow = yield* activated(
        ctx,
        zoyaButton("Invented own task", [
          { action: "createTask", with: { title: "Invented note", assignee: maker!.name } },
        ]),
      );
      assert.strictEqual((yield* pressed(ctx, flow.id)).outcome, "Completed");
      assert.deepStrictEqual(yield* taskOwners(ctx), [ctx.personId]);
    }),
  ),
);

it.effect("an Assignee field on a team list is the entry's own value, not a person", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      const list = yield* proposalFor(ctx.orgId, {
        name: "Invented visits",
        fields: [{ label: "Assignee", type: "text" }],
        team: true,
      });
      yield* defineList(ctx.orgId, list, 0);
      const flow = yield* activated(
        ctx,
        zoyaButton("Invented visit log", [
          {
            action: "createEntry",
            with: { list: `list:${list.id}`, title: "Invented visit", assignee: "Front desk" },
          },
        ]),
      );
      assert.strictEqual((yield* pressed(ctx, flow.id)).status, "done");
      const [entry] = yield* ctx.sql<{ fields: string }>`SELECT fields_json AS fields
        FROM kin_records WHERE org_id = ${ctx.orgId} AND register_id = ${list.id}`;
      assert.deepStrictEqual(JSON.parse(entry!.fields), { assignee: "Front desk" });
    }),
  ),
);

it.effect("a workflow gives teammates at most 20 tasks a company day, then the maker", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      yield* forZoya(ctx);
      const flow = yield* activated(ctx, zoyaButton("Invented daily hand-off"));
      const own = yield* activated(
        ctx,
        zoyaButton("Invented own hand-off", [
          { action: "createTask", with: { title: "Invented own" } },
        ]),
      );
      yield* pressed(ctx, own.id);
      for (let i = 0; i < 20; i++)
        assert.strictEqual((yield* pressed(ctx, flow.id, "go-" + i)).outcome, "Completed");
      const full = `This workflow already gave 20 tasks to teammates today, so this one went to you.`;
      assert.strictEqual((yield* pressed(ctx, flow.id, "go-20")).outcome, "Completed. " + full);
      const owners = yield* taskOwners(ctx);
      assert.deepStrictEqual(owners, [
        ctx.personId,
        ...Array.from({ length: 20 }, () => "zoya"),
        ctx.personId,
      ]);
      yield* TestClock.adjust("1 day");
      assert.strictEqual((yield* pressed(ctx, flow.id, "next-day")).outcome, "Completed");
    }),
  ),
);

it.effect("a fallback note rides beside the checkpoint through a wait to the last outcome", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      yield* forZoya(ctx);
      const flow = yield* activated(
        ctx,
        zoyaButton("Invented wait", [...zoyaFollowUp.steps, { waitMinutes: 30 }]),
      );
      yield* ctx.sql`UPDATE kin_people SET removed_at = 1 WHERE person_id = 'zoya'`;
      const waiting = yield* pressed(ctx, flow.id);
      assert.strictEqual(waiting.status, "waiting");
      const saved = JSON.parse(waiting.checkpoint!);
      assert.strictEqual(saved.note, LEFT);
      assert.notInclude(JSON.stringify(saved.variables ?? {}), LEFT);
      yield* TestClock.adjust("30 minutes");
      yield* drain(ctx.orgId);
      assert.strictEqual((yield* runs(ctx, flow.id))[0]?.outcome, "Completed. " + LEFT);
    }),
  ),
);

it.effect("a workflow retitles a teammate's task only with plain words", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { river, task, records, writer } = yield* clientWork(ctx);
      yield* forZoya(ctx);
      const { row: theirs } = yield* records.create(ctx.orgId, writer, {
        list: "work",
        originKey: "theirs",
        title: "Invented tour",
        owner: { _tag: "person", personId: KinPersonId.make("zoya") },
        partyId: river.recordId,
      });
      const mine = yield* task("Invented visit", river.recordId);
      const retitle = (name: string, title: unknown) =>
        activated(ctx, {
          name,
          start: { when: "recordButton", list: "work" },
          steps: [
            {
              action: "updateRecord",
              with: { key: { field: "key" }, rev: { field: "rev" }, title },
            },
          ],
        } as Process);
      const computed = yield* retitle("Invented checked", {
        calculation: "join",
        values: ["Checked: ", { field: "title" }],
      });
      const plain = yield* retitle("Invented plain", "Invented checked");
      yield* pressRecord(ctx, computed.id, theirs);
      yield* drain(ctx.orgId);
      const [refused] = yield* runs(ctx, computed.id);
      assert.strictEqual(refused?.status, "failed");
      assert.include(
        refused?.outcome ?? "",
        `${theirs.key} is a teammate’s task, so a workflow can retitle it only with plain words`,
      );
      yield* pressRecord(ctx, computed.id, mine, "tasks", ctx.personId, "mine");
      yield* pressRecord(ctx, plain.id, theirs);
      yield* drain(ctx.orgId);
      const titles = yield* ctx.sql<{ key: string; title: string }>`SELECT key, title
        FROM kin_records WHERE org_id = ${ctx.orgId} AND key IN (${theirs.key}, ${mine.key})`;
      assert.sameDeepMembers(
        [...titles],
        [
          { key: theirs.key, title: "Invented checked" },
          { key: mine.key, title: "Checked: Invented visit" },
        ],
      );
    }),
  ),
);

it.effect("names inside if, forEach and routines are stored as ids and shown by today's name", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      yield* forZoya(ctx);
      const step = zoyaFollowUp.steps[0]!;
      const def = {
        name: "Invented nested",
        start: { when: "button" },
        steps: [
          // oxlint-disable-next-line unicorn/no-thenable -- Step contract uses 'then' for branch steps
          { if: { calculation: "equal", values: [1, 1] }, then: [step], otherwise: [step] },
          { forEach: ["A", "B"], as: "part", steps: [step] },
          { follow: "later" },
        ],
        routines: { later: [step] },
      } as unknown as Process;
      const draft = yield* propose(actor(ctx), "nested", { draft: def });
      const [stored] = yield* ctx.sql<{ body: string }>`SELECT body FROM kin_process_versions
        WHERE org_id = ${ctx.orgId} AND process_id = ${draft.workflow.id!}`;
      assert.strictEqual(stored!.body.split('"assignee":"zoya"').length - 1, 4);
      assert.notInclude(stored!.body, "Invented Zoya");
      yield* ctx.sql`UPDATE kin_people SET display_name = 'Invented Zoya Sheikh' WHERE person_id = 'zoya'`;
      const summary = (yield* cards(person(ctx)))[0]!.summary;
      assert.include(summary, 'for "Invented Zoya Sheikh"');
      assert.notInclude(summary, 'for "Invented Zoya"');
      yield* act(ctx, draft.workflow.id!, draft.rev, "activate", "on");
      yield* pressed(ctx, draft.workflow.id!);
      assert.deepStrictEqual(
        yield* taskOwners(ctx),
        Array.from({ length: 4 }, () => "zoya"),
      );
    }),
  ),
);

it.effect("preview finds the person as a draft does, and refuses a name it can't place", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      yield* forZoya(ctx);
      const preview = yield* propose(actor(ctx), "look", { preview: zoyaButton("Invented look") });
      assert.include(preview.workflow.summary ?? "", 'for "Invented Zoya"');
      assert.isEmpty(yield* cards(person(ctx)));
      const unknown = yield* Effect.flip(
        propose(actor(ctx), "look", {
          preview: zoyaButton("Invented look", [
            { action: "createTask", with: { title: "Plan", assignee: "Invented Nobody" } },
          ]),
        }),
      );
      assert.match(unknown.message, /^No one called Invented Nobody is in the company\./);
    }),
  ),
);

it.effect("a name two people answer to is refused with both, and an agent's name is no one", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      yield* forZoya(ctx);
      yield* ctx.sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
        VALUES ('zoya-k', ${ctx.orgId}, 'zoyak', 'Invented Zoya Khan', 'member', ${at})`;
      yield* ctx.sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES ('helper', ${ctx.orgId}, 'Invented Zoya Khan', 'lead', ${ctx.personId}, ${at})`;
      const both = yield* Effect.flip(
        propose(actor(ctx), "both", {
          draft: zoyaButton("Invented both", [
            { action: "createTask", with: { title: "Plan", assignee: "Invented Zo" } },
          ]),
        }),
      );
      assert.match(both.message, /^2 people answer to Invented Zo: /);
      assert.include(both.message, "is zoya; Invented Zoya Khan");
      assert.include(both.message, "is zoya-k.");
      const draft = yield* propose(actor(ctx), "khan", {
        draft: zoyaButton("Invented Khan", [
          { action: "createTask", with: { title: "Plan", assignee: "Invented Zoya Khan" } },
        ]),
      });
      const [stored] = yield* ctx.sql<{ body: string }>`SELECT body FROM kin_process_versions
        WHERE org_id = ${ctx.orgId} AND process_id = ${draft.workflow.id!}`;
      assert.include(stored!.body, '"assignee":"zoya-k"');
    }),
  ),
);

it.effect("someone removed and brought back gets the task again", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      yield* forZoya(ctx);
      const flow = yield* activated(ctx, zoyaButton("Invented return"));
      yield* ctx.sql`UPDATE kin_people SET removed_at = 1 WHERE person_id = 'zoya'`;
      assert.strictEqual((yield* pressed(ctx, flow.id, "gone")).outcome, "Completed. " + LEFT);
      yield* ctx.sql`UPDATE kin_people SET removed_at = NULL WHERE person_id = 'zoya'`;
      assert.strictEqual((yield* pressed(ctx, flow.id, "back")).outcome, "Completed");
      assert.deepStrictEqual(yield* taskOwners(ctx), [ctx.personId, "zoya"]);
    }),
  ),
);

it.effect("restoring a version that names someone who has left keeps it and says so", () =>
  run((ctx) =>
    Effect.gen(function* () {
      yield* sales(ctx);
      yield* forZoya(ctx);
      const draft = yield* propose(actor(ctx), "first", { draft: zoyaButton("Invented restore") });
      const id = draft.workflow.id!;
      yield* ctx.sql`UPDATE kin_people SET removed_at = 1 WHERE person_id = 'zoya'`;
      const back = yield* propose(actor(ctx), "again", { id, rev: draft.rev, restore: 1 });
      assert.strictEqual(back.rev, draft.rev + 1);
      assert.include(
        (yield* cards(person(ctx))).find((card) => card.id === id)!.summary,
        'for "the maker, as that person has left"',
      );
    }),
  ),
);

it.effect(
  "workflow-made tasks carry their origin by access level, Won runs store the saved key, and hand-made or legacy tasks show none",
  () =>
    run((ctx) =>
      Effect.gen(function* () {
        const { orgId, personId, sql, chat } = ctx;
        const { open, move, records, writer } = yield* sales(ctx);
        const coOwner = KinPersonId.make("co-owner");
        const leadPerson = KinPersonId.make("lead-person");
        const member = KinPersonId.make("member");
        yield* sql`INSERT INTO kin_people(person_id,org_id,handle,display_name,access,sees_clients,created_at)
          VALUES (${coOwner},${orgId},'coowner','Meera','co_owner',1,${at}),
            (${leadPerson},${orgId},'leadperson','Kabir','member',1,${at}),
            (${member},${orgId},'member','Zoya','member',0,${at})`;
        yield* records.create(orgId, writer, {
          originKey: "owner:lead-project",
          list: "projects",
          title: "Lead's project",
          owner: { _tag: "person", personId: leadPerson },
        });
        yield* scopesNamed(orgId);

        const chats = yield* KinChatService;
        const threadId = ThreadId.make("chief-thread");
        const scope: McpInvocationScope = {
          environmentId: EnvironmentId.make("fixture"),
          requestNamespace: "fixture",
          issuedAt: 0,
          capabilities: new Set(),
          client: undefined,
          thread: {
            threadId,
            providerSessionId: "fixture",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
        };
        const leadChat = (yield* chats.createDirect(
          { _tag: "person", orgId, personId: leadPerson },
          { orgId, agentId: chief },
        )).chatId;
        const memberChat = (yield* chats.createDirect(
          { _tag: "person", orgId, personId: member },
          { orgId, agentId: chief },
        )).chatId;
        const ownersGroup = KinChatId.make("owners-group");
        yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, last_seq, created_at)
          VALUES (${ownersGroup}, ${orgId}, 'team_group', 0, ${at})`;
        yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('og-owner', ${orgId}, ${ownersGroup}, 'person', ${personId}, 'owner', ${at}),
            ('og-co', ${orgId}, ${ownersGroup}, 'person', ${coOwner}, 'member', ${at})`;
        yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('og-chief', ${orgId}, ${ownersGroup}, 'agent', ${chief}, 'member', ${at})`;
        const wakeFrom = Effect.fn("test.wakeFrom")(function* (
          chatId: typeof chat,
          askerId: KinPersonId,
          tag: string,
        ) {
          const message = yield* chats.send(
            { _tag: "person", orgId, personId: askerId },
            {
              chatId,
              body: `Why did I get this task? (${tag})`,
              clientMessageId: `msg-${tag}`,
            },
          );
          yield* startAgentWakeup({ orgId, agentId: chief, threadId, message });
        });

        // 1. Deal Won workflow on shared Prospects Space: outcome records "Saved <key>".
        const wonFlow: Process = { ...followUp, name: "Deal won kickoff" };
        const wonDraft = yield* propose({ ...actor(ctx), space: "prospects" }, "wake-won", {
          draft: wonFlow,
        });
        const wonId = wonDraft.workflow.id!;
        yield* control(
          { orgId, personId, space: "prospects" },
          { id: wonId, rev: wonDraft.rev, action: "activate", requestId: "on-won" },
        );
        yield* move(yield* open(), "won");
        yield* drain(orgId);

        const [wonTaskRow] = yield* sql<{ key: string }>`SELECT key FROM kin_records
          WHERE org_id = ${orgId} AND register_id = 'work' AND title = 'Plan the kickoff call'`;
        assert.isDefined(wonTaskRow);
        const wonKey = KinRecordKey.make(wonTaskRow!.key);
        const wonRuns = yield* runs(ctx, wonId);
        assert.strictEqual(wonRuns[0]?.status, "done");
        assert.strictEqual(wonRuns[0]?.outcome, `Saved ${wonKey}`);

        // Owner sees full workflow details in record_get and kin.work.get.
        yield* wakeFrom(chat, personId, "owner-turn");
        const ownerRecord = yield* LeadWork.get(scope, { key: wonKey });
        assert.deepStrictEqual(ownerRecord.workflow, {
          name: "Deal won kickoff",
          space: "prospects",
          spaceName: "Prospects",
          status: "active",
        });
        const ownerDetail = yield* KinWork.get([{ _tag: "person", orgId, personId }], {
          orgId,
          key: wonKey,
        });
        assert.deepStrictEqual(ownerDetail.workflow, {
          name: "Deal won kickoff",
          space: "prospects",
          spaceName: "Prospects",
          status: "active",
        });

        // Co-owner also sees a shared Space's workflow card.
        const coOwnerDetail = yield* KinWork.get([{ _tag: "person", orgId, personId: coOwner }], {
          orgId,
          key: wonKey,
        });
        assert.deepStrictEqual(coOwnerDetail.workflow, {
          name: "Deal won kickoff",
          space: "prospects",
          spaceName: "Prospects",
          status: "active",
        });

        // Lead viewer and member get only the bare fact (no workflow name, Space, or status).
        yield* wakeFrom(leadChat, leadPerson, "lead-turn");
        assert.deepStrictEqual((yield* LeadWork.get(scope, { key: wonKey })).workflow, {
          madeByWorkflow: true,
        });
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId: leadPerson }], {
            orgId,
            key: wonKey,
          })).workflow,
          {},
        );
        yield* wakeFrom(memberChat, member, "member-turn");
        const memberRecord = yield* LeadWork.get(scope, { key: wonKey });
        assert.deepStrictEqual(memberRecord.workflow, { madeByWorkflow: true });
        const memberDetail = yield* KinWork.get([{ _tag: "person", orgId, personId: member }], {
          orgId,
          key: wonKey,
        });
        assert.deepStrictEqual(memberDetail.workflow, {});

        // A coding-agent key also gets only the bare fact (no workflow name, Space, or status).
        const keyedDetail = yield* KinWork.get([{ _tag: "person", orgId, personId }], {
          orgId,
          key: wonKey,
        }).pipe(Effect.provideService(CodingAgentCall, "key-laptop"));
        assert.deepStrictEqual(keyedDetail.workflow, {});

        // Pausing updates status to "paused"; renaming shows the current name; removing returns bare fact for everyone.
        yield* control(
          { orgId, personId, space: "prospects" },
          { id: wonId, rev: wonDraft.rev + 1, action: "pause", requestId: "pause-won" },
        );
        yield* wakeFrom(chat, personId, "owner-paused");
        const pausedRecord = yield* LeadWork.get(scope, { key: wonKey });
        assert.deepStrictEqual(pausedRecord.workflow, {
          name: "Deal won kickoff",
          space: "prospects",
          spaceName: "Prospects",
          status: "paused",
        });
        const renamedDraft = yield* propose({ ...actor(ctx), space: "prospects" }, "wake-rename", {
          id: wonId,
          rev: wonDraft.rev + 2,
          draft: { ...wonFlow, name: 'Ship "v2" \\ kickoff' },
        });
        yield* control(
          { orgId, personId, space: "prospects" },
          { id: wonId, rev: renamedDraft.rev, action: "activate", requestId: "on-won-v2" },
        );
        const renamed = {
          name: 'Ship "v2" \\ kickoff',
          space: "prospects",
          spaceName: "Prospects",
          status: "active" as const,
        };
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId: coOwner }], {
            orgId,
            key: wonKey,
          })).workflow,
          renamed,
        );
        assert.deepStrictEqual((yield* LeadWork.get(scope, { key: wonKey })).workflow, renamed);
        yield* control(
          { orgId, personId, space: "prospects" },
          { id: wonId, rev: renamedDraft.rev + 1, action: "pause", requestId: "pause-won-v2" },
        );
        yield* control(
          { orgId, personId, space: "prospects" },
          { id: wonId, rev: renamedDraft.rev + 2, action: "remove", requestId: "remove-won" },
        );
        yield* wakeFrom(chat, personId, "owner-removed");
        assert.deepStrictEqual((yield* LeadWork.get(scope, { key: wonKey })).workflow, {
          madeByWorkflow: true,
        });
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId }], {
            orgId,
            key: wonKey,
          })).workflow,
          {},
        );
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId: coOwner }], {
            orgId,
            key: wonKey,
          })).workflow,
          {},
        );

        // 2. Personal mine-* Space workflow: owner sees it, co-owner gets bare fact only.
        const personalSpace = "mine-desk";
        const bodyJson = JSON.stringify({
          version: 1,
          name: "My Desk",
          pages: [{ id: "home", blocks: [] }],
        });
        yield* sql`INSERT INTO kin_space_shapes
          (org_id, space_id, person_id, rev, body_json, undo_to, set_by, via, set_at, why)
          VALUES (${orgId}, ${personalSpace}, ${personId}, 1, ${bodyJson}, 0, ${"person:" + personId}, 'rpc', 1, 'Created')`;
        const mineFlow: Process = {
          name: "Private owner rule",
          start: { when: "button" },
          steps: [{ action: "createTask", with: { title: "Private workflow task" } }],
        };
        const mineDraft = yield* propose({ ...actor(ctx), space: personalSpace }, "wake-mine", {
          draft: mineFlow,
        });
        const mineId = mineDraft.workflow.id!;
        yield* control(
          { orgId, personId, space: personalSpace },
          { id: mineId, rev: mineDraft.rev, action: "activate", requestId: "on-mine" },
        );
        yield* control(
          { orgId, personId, space: personalSpace },
          { id: mineId, rev: mineDraft.rev + 1, action: "run", requestId: "go-mine" },
        );
        yield* drain(orgId);
        const [mineTaskRow] = yield* sql<{ key: string }>`SELECT key FROM kin_records
          WHERE org_id = ${orgId} AND register_id = 'work' AND title = 'Private workflow task'`;
        const mineKey = KinRecordKey.make(mineTaskRow!.key);
        const ownerMine = yield* KinWork.get([{ _tag: "person", orgId, personId }], {
          orgId,
          key: mineKey,
        });
        assert.deepStrictEqual(ownerMine.workflow, {
          name: "Private owner rule",
          space: personalSpace,
          spaceName: "My Desk",
          status: "active",
        });
        const coOwnerMine = yield* KinWork.get([{ _tag: "person", orgId, personId: coOwner }], {
          orgId,
          key: mineKey,
        });
        assert.deepStrictEqual(coOwnerMine.workflow, {});

        // Owner + co-owner chat about one owner's private-Space workflow returns bare fact only.
        yield* wakeFrom(chat, personId, "owner-dm-mine");
        assert.deepStrictEqual((yield* LeadWork.get(scope, { key: mineKey })).workflow, {
          name: "Private owner rule",
          space: personalSpace,
          spaceName: "My Desk",
          status: "active",
        });
        yield* wakeFrom(ownersGroup, personId, "owners-group-mine");
        assert.deepStrictEqual((yield* LeadWork.get(scope, { key: mineKey })).workflow, {
          madeByWorkflow: true,
        });

        // Archiving the Space falls back to bare fact (no link to an archived Space).
        const ownerCaller = KinSpaces.personCaller(
          [{ _tag: "person", orgId, personId }],
          orgId,
          "kin.spaces.shape",
        );
        if (!("person" in ownerCaller)) return yield* ownerCaller;
        yield* KinSpaces.shape(ownerCaller, {
          orgId,
          space: personalSpace,
          rev: 1,
          archive: true,
        });
        const archivedMine = yield* KinWork.get([{ _tag: "person", orgId, personId }], {
          orgId,
          key: mineKey,
        });
        assert.deepStrictEqual(archivedMine.workflow, {});

        // 3. Space openability: section off, archived list, and team-* custom register Space.
        const shell = yield* KinShell.KinShell;
        const projFlow: Process = {
          name: "Project kickoff",
          start: { when: "button" },
          steps: [{ action: "createTask", with: { title: "Project workflow task" } }],
        };
        const projDraft = yield* propose({ ...actor(ctx), space: "projects" }, "wake-proj", {
          draft: projFlow,
        });
        const projId = projDraft.workflow.id!;
        yield* control(
          { orgId, personId, space: "projects" },
          { id: projId, rev: projDraft.rev, action: "activate", requestId: "on-proj" },
        );
        yield* control(
          { orgId, personId, space: "projects" },
          { id: projId, rev: projDraft.rev + 1, action: "run", requestId: "go-proj" },
        );
        yield* drain(orgId);
        const [projTaskRow] = yield* sql<{ key: string }>`SELECT key FROM kin_records
          WHERE org_id = ${orgId} AND register_id = 'work' AND title = 'Project workflow task'`;
        const projKey = KinRecordKey.make(projTaskRow!.key);
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId }], { orgId, key: projKey }))
            .workflow,
          { name: "Project kickoff", space: "projects", spaceName: "Projects", status: "active" },
        );
        // Switching the Clients section off hides Projects Space -> bare fact only.
        const s0 = yield* shell.get(orgId);
        yield* shell.set(orgId, personId, s0.rev, [{ id: "clients", on: false }]);
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId }], { orgId, key: projKey }))
            .workflow,
          {},
        );
        const s1 = yield* shell.get(orgId);
        yield* shell.set(orgId, personId, s1.rev, []);

        // team-* custom register Space: open while team-shared, bare fact when unshared or archived.
        const customList = yield* proposalFor(orgId, {
          name: "Renewals",
          team: true,
          fields: [{ label: "Vendor", type: "text" }],
        });
        yield* defineList(orgId, customList, 0);
        const teamSpace = "team-renewals00000001";
        const createdTeam = yield* KinSpaces.shape(ownerCaller, {
          orgId,
          space: "tasks",
          team: true,
          rev: 0,
          create: { id: teamSpace, name: "Renewals", list: `list:${customList.id}` },
        });
        assert.isTrue(createdTeam.ok);
        const teamFlow: Process = {
          name: "Renewal check",
          start: { when: "button" },
          steps: [{ action: "createTask", with: { title: "Renewal workflow task" } }],
        };
        const teamDraft = yield* propose({ ...actor(ctx), space: teamSpace }, "wake-team", {
          draft: teamFlow,
        });
        const teamFlowId = teamDraft.workflow.id!;
        yield* control(
          { orgId, personId, space: teamSpace },
          { id: teamFlowId, rev: teamDraft.rev, action: "activate", requestId: "on-team" },
        );
        yield* control(
          { orgId, personId, space: teamSpace },
          { id: teamFlowId, rev: teamDraft.rev + 1, action: "run", requestId: "go-team" },
        );
        yield* drain(orgId);
        const [teamTaskRow] = yield* sql<{ key: string }>`SELECT key FROM kin_records
          WHERE org_id = ${orgId} AND register_id = 'work' AND title = 'Renewal workflow task'`;
        const teamKey = KinRecordKey.make(teamTaskRow!.key);
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId: coOwner }], {
            orgId,
            key: teamKey,
          })).workflow,
          { name: "Renewal check", space: teamSpace, spaceName: "Renewals", status: "active" },
        );
        // Unsharing the custom list (team = false) closes the team-* Space -> bare fact only.
        yield* sql`UPDATE kin_registers SET definition_json = json_set(definition_json, '$.team', json('false'))
          WHERE org_id = ${orgId} AND register_id = ${customList.id}`;
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId }], { orgId, key: teamKey }))
            .workflow,
          {},
        );
        // Re-sharing and archiving the custom list also returns bare fact only.
        yield* sql`UPDATE kin_registers SET definition_json = json_set(definition_json, '$.team', json('true')), archived_at = 1
          WHERE org_id = ${orgId} AND register_id = ${customList.id}`;
        assert.deepStrictEqual(
          (yield* KinWork.get([{ _tag: "person", orgId, personId }], { orgId, key: teamKey }))
            .workflow,
          {},
        );

        // 4. Hand-made task and pre-change workflow task ("process:<hash>") have no workflow origin.
        const { row: handMade } = yield* records.create(orgId, writer, {
          originKey: "owner:hand-made",
          list: "work",
          title: "Hand-made task",
          owner: { _tag: "person", personId },
        });
        const { row: legacyTask } = yield* records.create(orgId, writer, {
          originKey: "process:0123456789abcdef0123456789abcdef01234567",
          list: "work",
          title: "Legacy workflow task",
          owner: { _tag: "person", personId },
        });
        yield* wakeFrom(chat, personId, "owner-hand");
        assert.isUndefined(
          (yield* LeadWork.get(scope, { key: KinRecordKey.make(handMade.key) })).workflow,
        );
        assert.isUndefined(
          (yield* KinWork.get([{ _tag: "person", orgId, personId }], {
            orgId,
            key: KinRecordKey.make(handMade.key),
          })).workflow,
        );
        assert.isUndefined(
          (yield* LeadWork.get(scope, { key: KinRecordKey.make(legacyTask.key) })).workflow,
        );
        assert.isUndefined(
          (yield* KinWork.get([{ _tag: "person", orgId, personId }], {
            orgId,
            key: KinRecordKey.make(legacyTask.key),
          })).workflow,
        );
      }),
    ),
);

it.effect("a task a workflow gives a teammate still carries the workflow it came from", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId } = ctx;
      yield* sales(ctx);
      yield* forZoya(ctx);
      const flow = yield* activated(ctx, zoyaButton("Invented hand-off origin"));
      assert.strictEqual((yield* pressed(ctx, flow.id)).status, "done");
      const [row] = yield* ctx.sql<{ key: string; owner: string; origin: string }>`SELECT key,
        owner_id AS owner, origin_key AS origin FROM kin_records
        WHERE org_id = ${orgId} AND register_id = 'work'`;
      assert.strictEqual(row?.owner, "zoya");
      assert.match(row!.origin, new RegExp(`^process:wf:${flow.id}:tasks:`));
      const key = KinRecordKey.make(row!.key);
      const forOwner = yield* KinWork.get([{ _tag: "person", orgId, personId }], { orgId, key });
      assert.deepInclude(forOwner.workflow, { name: "Invented hand-off origin", space: "tasks" });
      const forZoyaDetail = yield* KinWork.get(
        [{ _tag: "person", orgId, personId: KinPersonId.make("zoya") }],
        { orgId, key },
      );
      assert.deepStrictEqual(forZoyaDetail.workflow, {});
    }),
  ),
);

it.effect("closing a list names only the workflows its owner can open, and counts the rest", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, personId, sql, chat } = ctx;
      const meera = KinPersonId.make("meera");
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, access, created_at)
        VALUES (${meera}, ${orgId}, 'meera', 'Invented Meera', 'co_owner', ${at})`;
      yield* scopesNamed(orgId);
      const list = yield* proposalFor(orgId, {
        name: "Bookings",
        team: true,
        fields: [{ label: "Room", type: "text" }],
      });
      yield* defineList(orgId, list, 0);
      const watch = (name: string): Process => ({
        name,
        start: { when: "created", list: `list:${list.id}` },
        steps: [{ action: "createTask", with: { title: "Review schedule" } }],
      });
      yield* activated(ctx, watch("Invented front desk"));
      const space = "mine-inventedrota00001";
      yield* sql`INSERT INTO kin_space_shapes (org_id,space_id,person_id,rev,body_json,set_by,via,set_at)
        VALUES (${orgId},${space},${meera},1,'{"version":1,"name":"Rota","pages":[{"id":"home","blocks":[{"type":"slot","id":"tasks","slot":"taskQueue"}]}]}','person:meera','rpc',1)`;
      yield* (yield* KinChatService).createDirect(
        { _tag: "person", orgId, personId: meera },
        { orgId, agentId: chief },
      );
      const hers = { orgId, personId: meera, space };
      const flow = yield* propose({ ...hers, agentId: chief }, "mine", {
        draft: watch("Private personal rota"),
      });
      yield* control(hers, {
        id: flow.workflow.id!,
        rev: flow.rev,
        action: "activate",
        requestId: "on",
      });
      // Owners see Projects' workflow cards, but not the Space once Clients is off.
      const project = yield* propose({ ...hers, space: "projects", agentId: chief }, "proj", {
        draft: watch("Invented project rota"),
      });
      yield* control(
        { ...hers, space: "projects" },
        { id: project.workflow.id!, rev: project.rev, action: "activate", requestId: "on" },
      );
      // A team Space on a list that is then closed opens for no one.
      const other = yield* proposalFor(orgId, {
        name: "Rooms",
        team: true,
        fields: [{ label: "Floor", type: "text" }],
      });
      yield* defineList(orgId, other, 0);
      const owner = KinSpaces.personCaller(
        [{ _tag: "person", orgId, personId }],
        orgId,
        "kin.spaces.shape",
      );
      if (!("person" in owner)) return yield* owner;
      const rooms = "team-inventedrooms0001";
      yield* KinSpaces.shape(owner, {
        orgId,
        space: "tasks",
        team: true,
        rev: 0,
        create: { id: rooms, name: "Rooms", list: `list:${other.id}` },
      });
      const roomFlow = yield* propose({ ...actor(ctx), space: rooms }, "rooms", {
        draft: watch("Invented room desk"),
      });
      yield* control(
        { ...person(ctx), space: rooms },
        { id: roomFlow.workflow.id!, rev: roomFlow.rev, action: "activate", requestId: "on" },
      );
      const { rev: shellRev } = yield* (yield* KinShell.KinShell).get(orgId);
      yield* KinShell.set(orgId, personId, shellRev, [{ id: "clients", on: false }]);
      yield* defineList(orgId, yield* proposalFor(orgId, { list: other.id, team: false }), 0);

      const threadId = ThreadId.make("chief-thread");
      const scope: McpInvocationScope = {
        environmentId: EnvironmentId.make("fixture"),
        requestNamespace: "fixture",
        issuedAt: 0,
        capabilities: new Set(),
        client: undefined,
        thread: {
          threadId,
          providerSessionId: "fixture",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
      };
      const message = yield* (yield* KinChatService).send(
        { _tag: "person", orgId, personId },
        { chatId: chat, body: "Stop sharing Bookings.", clientMessageId: "msg-close" },
      );
      const wakeupId = yield* startAgentWakeup({ orgId, agentId: chief, threadId, message });
      const sourceEventId = "event:" + wakeupId;
      const asked = yield* LeadMoney.define(scope, { sourceEventId, list: list.id, team: false });
      const [card] = yield* sql<{ id: string; state: string }>`SELECT widget_id AS id,
        state_json AS state FROM kin_widgets WHERE org_id = ${orgId} AND chat_id = ${chat}`;
      const counted = "Invented front desk, 3 other workflows";
      assert.include(card!.state, `These workflows will pause: ${counted}.`);
      yield* (yield* KinChatService).act(
        { _tag: "person", orgId, personId },
        {
          widgetId: KinWidgetId.make(card!.id),
          revision: 1,
          actionId: "choose",
          value: "option-1",
          clientActionId: "close-yes",
        },
      );
      const [tap] = yield* sql<{ id: KinMessageId; member: string }>`SELECT message_id AS id,
        author_member_id AS member FROM kin_messages
        WHERE org_id = ${orgId} AND widget_id = ${card!.id} AND kind = 'widget_action'`;
      const yes = yield* startAgentWakeup({
        orgId,
        agentId: chief,
        threadId,
        event: (base) => ({
          ...base,
          _tag: "widget.action",
          provenance: { _tag: "human", personId, memberId: KinMemberId.make(tap!.member) },
          chatId: chat,
          messageId: tap!.id,
          actionId: "choose",
        }),
      });
      const done = yield* LeadMoney.define(scope, {
        sourceEventId: "event:" + yes,
        proposal: asked.proposal!,
      });
      assert.include(done.next, `need a team list: ${counted}.`);
      for (const hidden of ["Private personal rota", "Invented project rota", "Invented room desk"])
        assert.notInclude(card!.state + done.next, hidden);
    }),
  ),
);

it.effect("settling an older version preserves the live version's Retry", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { sql, orgId } = ctx;
      const { id, rev } = yield* activated(ctx, {
        name: "Check rota",
        start: { when: "button" },
        steps: [{ action: "createTask", with: { title: "Check shift" } }],
      });
      yield* act(ctx, id, rev, "run", "old-version");
      // Claim and settlement share a transaction. Simulate a newer version at the
      // retention boundary, with its failed step older than 100 settled receipts.
      yield* sql`CREATE TRIGGER newer_version AFTER UPDATE OF status ON kin_process_runs
        WHEN NEW.version=1 AND NEW.status='done' BEGIN
        INSERT INTO kin_process_versions(org_id,process_id,version,body,created_at)
          SELECT org_id,process_id,2,body,created_at FROM kin_process_versions
          WHERE org_id=NEW.org_id AND process_id=NEW.process_id AND version=1;
        UPDATE kin_space_processes SET version=2 WHERE org_id=NEW.org_id AND process_id=NEW.process_id;
        INSERT INTO kin_process_runs(org_id,process_id,version,run_id,status,created_at,updated_at)
          VALUES (NEW.org_id,NEW.process_id,2,'current','failed',0,NEW.updated_at-1);
        END`;
      yield* sql`INSERT INTO kin_process_runs(org_id,process_id,version,run_id,status,created_at,updated_at)
        WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<99)
        SELECT ${orgId},${id},1,'done:'||i,'done',0,0 FROM n`;
      yield* tick(orgId);
      const [current] = yield* cards(person(ctx));
      assert.strictEqual(current?.retry, "current:0");
      yield* act(ctx, id, rev, "retry", "recovered", current!.retry);
      yield* tick(orgId);
      assert.strictEqual(yield* workCount(ctx), 2);
    }),
  ),
);
