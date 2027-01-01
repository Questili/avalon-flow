import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { spaceStore } from "../service/SpaceRecords.ts";
import type { Cmd } from "../engine.ts";

/**
 * An invented Space where jobs wait on people by their day, and asks wait at once with no day.
 * A hidden job is seen by owners only. A lead may give a job to someone else; an asker may only add one.
 */
const JOBS = `
space: jobs
name: Jobs
kinds:
  jobs:
    title: what
    words: { one: Job, many: Jobs }
    fields:
      what: { type: text, need: true }
      holder: { type: person, need: true }
      due: { type: date, time: true }
      hidden: { type: choice, of: ["yes", "no"], start: "'no'" }
    stages:
      open: {}
      done: {}
    moves:
      finish: { from: [open], to: done }
      reopen: { from: [done], to: open }
    done: "stage = 'done'"
    waits: { on: holder, by: due }
  asks:
    title: what
    words: { one: Ask, many: Asks }
    fields:
      what: { type: text, need: true }
      holder: { type: person, need: true }
    stages:
      open: {}
      done: {}
    moves:
      finish: { from: [open], to: done }
    done: "stage = 'done'"
    waits: { on: holder }
roles:
  hand:
    jobs: { see: "holder = me and hidden = 'no'", show: [what, holder, due, stage], do: [finish] }
    asks: { see: "holder = me", show: [what, holder, stage], do: [finish] }
  crew:
    jobs: { see: "hidden = 'no'", show: [what, holder, due, stage], do: [finish] }
  lead:
    jobs: { see: "hidden = 'no'", show: [what, holder, due, stage], do: [add, edit, finish] }
  asker:
    jobs: { see: "hidden = 'no'", show: [what, holder, due, stage], do: [add, finish] }
screens:
  home:
    open: { list: jobs, where: "stage = 'open'", show: [what, holder, due] }
`;

/** Puts the Jobs Space live. `roles` says who sees what: `hand` their own jobs, the others all. */
export const publishJobs = Effect.fn("test.publishJobs")(function* (
  orgId: AvalonOrgId,
  by: string,
  roles: Readonly<Record<string, "hand" | "crew" | "lead" | "asker">> = {},
) {
  const store = yield* spaceStore();
  const { definition } = yield* store.company(orgId);
  const published = yield* store.publish(orgId, {
    sources: [{ space: "jobs", version: 1, body: JOBS }],
    over: definition,
    checkId: "jobs",
    by,
  });
  if (!published.ok) return yield* Effect.die(published);
  for (const [person, role] of Object.entries(roles))
    yield* store.setRoles(orgId, { space: "jobs", person, roles: [role], by });
});

let requests = 0;
const act = Effect.fn("test.actOnJobs")(function* (
  orgId: AvalonOrgId,
  by: string,
  commands: ReadonlyArray<Cmd>,
) {
  const store = yield* spaceStore();
  const out = yield* store.act(
    orgId,
    { id: by, owner: true, roles: [] },
    { requestId: `jobs-${(requests += 1)}`, via: "test", commands },
  );
  if (!("ok" in out)) return yield* Effect.die(out);
  return out;
});

interface Job {
  readonly what: string;
  readonly holder: string;
  readonly due?: string;
  readonly hidden?: "yes" | "no";
}
const add = (job: Job): Cmd => ({ do: "add", kind: "jobs", with: { ...job } });

/** Adds one job as an owner; answers its id, such as `jobs:1`. */
export const addJob = (orgId: AvalonOrgId, by: string, job: Job) =>
  act(orgId, by, [add(job)]).pipe(Effect.map((out) => out.wrote[0]!.id));

/** Adds something that waits on `holder` from now, with no day of its own. */
export const addAsk = (orgId: AvalonOrgId, by: string, ask: Pick<Job, "what" | "holder">) =>
  act(orgId, by, [{ do: "add", kind: "asks", with: { ...ask } }]).pipe(
    Effect.map((out) => out.wrote[0]!.id),
  );

export const addJobs = Effect.fn("test.addJobs")(function* (
  orgId: AvalonOrgId,
  by: string,
  jobs: ReadonlyArray<Job>,
) {
  for (let from = 0; from < jobs.length; from += 500)
    yield* act(orgId, by, jobs.slice(from, from + 500).map(add));
});

export const finishJob = (orgId: AvalonOrgId, by: string, id: string) =>
  act(orgId, by, [{ do: "move", id, by: "finish" }]);
export const editJob = (
  orgId: AvalonOrgId,
  by: string,
  id: string,
  change: Readonly<Record<string, string | null>>,
) => act(orgId, by, [{ do: "edit", id, with: change }]);
