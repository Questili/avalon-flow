import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProjectService from "../../project/ProjectService.ts";
import { provideDeterministicTestRuntime } from "../../../testkit/DeterministicRuntime.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as Memory from "../memory/Memory.ts";
import { MemoryConfig } from "../memory/MemoryConfig.ts";
import * as CheckIns from "../pulse/checkIns.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { nativeScheduler } from "../triggers/avalonSchedules.testkit.ts";
import {
  archiveEarlierAvalonProjects,
  bootstrapLeadProject,
  leadProjectId,
} from "./leadProject.ts";
import {
  agentId,
  harnessWith,
  orchestrationHarness,
  orgId,
  seed,
  wake,
} from "./WakeupRunner.testkit.ts";

const withProjects = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const cwds = yield* Queue.unbounded<string | null>();
    return yield* effect.pipe(
      Effect.provide(
        Layer.mergeAll(orchestrationHarness({ realProjects: cwds }), NodeServices.layer),
      ),
    );
  }).pipe(provideDeterministicTestRuntime);

const archivedAt = Effect.fn(function* (projectId: ProjectId) {
  const projects = yield* ProjectService.ProjectService;
  return Option.getOrThrow(yield* projects.getById(projectId)).archivedAt;
});

it.effect("a new lead project starts archived", () =>
  withProjects(
    Effect.gen(function* () {
      yield* seed;
      const projects = yield* ProjectService.ProjectService;
      const fs = yield* FileSystem.FileSystem;
      const workspaceRoot = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-lead-project-" });
      const { project, created } = yield* bootstrapLeadProject(projects, {
        orgId,
        agentId,
        workspaceRoot,
        orgName: "Org",
        name: "Lead",
      });
      assert.isTrue(created);
      assert.isNotNull(project.archivedAt);
      assert.isNotNull(yield* archivedAt(leadProjectId(orgId, agentId)));
    }),
  ),
);

it.effect.each(["before", "after"] as const)(
  "saves one check-in twice %s the agent's first turn",
  (when) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDirectory = yield* fs.makeTempDirectoryScoped();
      const memory = Memory.layer.pipe(
        Layer.provide(Layer.succeed(MemoryConfig, { baseDirectory, repositories: [] })),
      );
      const runtime = harnessWith(
        { realProjects: yield* Queue.unbounded<string | null>() },
        memory,
      );
      const tasks = Layer.effect(
        ScheduledTaskService.ScheduledTaskService,
        ScheduledTaskService.ScheduledTaskService,
      ).pipe(
        Layer.provide(nativeScheduler(orgId, agentId, { launches: [], sends: [] }, new Map())),
      );
      const owner = { _tag: "person", orgId, personId: AvalonPersonId.make("owner") } as const;
      yield* Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const projects = yield* ProjectService.ProjectService;
        const projectId = leadProjectId(orgId, agentId);
        if (when === "after") {
          yield* wake("first", "owner-chat");
          assert.lengthOf(yield* sql`SELECT 1 FROM avalon_wakeups WHERE status = 'completed'`, 1);
          const existing = Option.getOrThrow(yield* projects.getById(projectId));
          yield* fs.writeFileString(`${existing.workspaceRoot}/keep`, "existing");
        }
        const input = {
          orgId,
          agentId,
          title: "Morning",
          what: "Check the day.",
          at: "09:30",
          days: [1],
        };
        const [saved] = (yield* CheckIns.save([owner], input)).checkIns;
        assert.include(saved, { agentId, title: input.title });
        const project = Option.getOrThrow(yield* projects.getById(projectId));
        assert.isNotNull(project.archivedAt);
        const files = when === "before" ? [] : ["keep"];
        assert.deepStrictEqual(yield* fs.readDirectory(project.workspaceRoot), files);
        yield* CheckIns.save([owner], { ...input, scheduleId: saved!.scheduleId, at: "10:00" });
        const listed = (yield* CheckIns.list([owner], orgId)).checkIns;
        assert.lengthOf(listed, 1);
        assert.include(listed[0], { scheduleId: saved!.scheduleId, agentId, at: "10:00" });
        assert.lengthOf(
          yield* sql`SELECT 1 FROM scheduled_tasks WHERE project_id = ${projectId}`,
          1,
        );
        assert.lengthOf(
          yield* sql`SELECT 1 FROM projection_projects WHERE workspace_root = ${project.workspaceRoot}`,
          1,
        );
        assert.lengthOf(
          yield* sql`SELECT 1 FROM orchestration_v2_projection_threads
          WHERE project_id = ${projectId} AND title = 'Avalon Flow · Scheduled runs'`,
          1,
        );
        assert.deepStrictEqual(yield* fs.readDirectory(project.workspaceRoot), files);
      }).pipe(
        Effect.updateService(AvalonIdentity, (identity) => ({ ...identity, owner })),
        Effect.provide(
          AvalonSchedules.layer.pipe(Layer.provide(tasks), Layer.provideMerge(runtime)),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), provideDeterministicTestRuntime),
);

it.effect("archives once the earlier projects Avalon's rows prove it made", () =>
  withProjects(
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const projects = yield* ProjectService.ProjectService;
      const fs = yield* FileSystem.FileSystem;
      yield* sql`INSERT INTO avalon_dream_runs (org_id, owner_date, dream_id, full, status, branch, material_from, material_until, started_at, ended_at)
        VALUES (${orgId}, '2026-11-08', 'dream-1', 0, 'failed', 'dream/2026-11-08', 0, 0, 0, 1)`;
      const lead = leadProjectId(orgId, agentId);
      const dream = ProjectId.make(`${STORED_ID.dream}${orgId}`);
      const unproven = leadProjectId(orgId, "no-such-lead");
      const repo = ProjectId.make("repo");
      for (const projectId of [lead, dream, unproven, repo])
        yield* projects.create({
          commandId: CommandId.make(`create:${projectId}`),
          projectId,
          title: projectId,
          workspaceRoot: yield* fs.makeTempDirectoryScoped({ prefix: "avalon-earlier-project-" }),
        });

      yield* archiveEarlierAvalonProjects();
      assert.isNotNull(yield* archivedAt(lead));
      assert.isNotNull(yield* archivedAt(dream));
      assert.isNull(yield* archivedAt(unproven));
      assert.isNull(yield* archivedAt(repo));

      // A person brings the lead's project back; later starts leave it there.
      yield* projects.update({
        commandId: CommandId.make("person-unarchive"),
        projectId: lead,
        archived: false,
      });
      yield* archiveEarlierAvalonProjects();
      assert.isNull(yield* archivedAt(lead));
      assert.isNotNull(yield* archivedAt(dream));
    }),
  ),
);
