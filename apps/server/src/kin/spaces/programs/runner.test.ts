import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { run, person, actor, at, chief, drain, reasonOf, type Ctx } from "./workflow.testkit.ts";
import { KinChatError, KinPersonId, KinRecordKey } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { KinRecords, type Writer } from "../../work/KinRecords.ts";
import * as Deals from "../../work/deals.ts";
import { defineList, proposalFor } from "../../work/registers.ts";
import * as KinShell from "../../shell/KinShell.ts";
import * as KinSpaces from "../KinSpaces.ts";
import { control, propose } from "./lifecycle.ts";
import type { Process } from "./model.ts";
import { tick } from "./runner.ts";
import { cards } from "./store.ts";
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
        requestId: "tap",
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
