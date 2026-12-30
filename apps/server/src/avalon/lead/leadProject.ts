import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { CommandId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import type { Memory } from "../memory/Memory.ts";
import { savedCompanyName } from "../work/companyProfile.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import { AVALON_LEAD_PROJECT_PREFIX } from "./avalonProjects.ts";

/** A project per lead, rooted at its own memory checkout: its wake-ups and scheduled runs use it. */
export const leadProjectId = (orgId: string, agentId: string) =>
  ProjectId.make(`${AVALON_LEAD_PROJECT_PREFIX}${orgId}:${agentId}`);

/**
 * Avalon's own projects stay archived, out of people's pickers. The command id is fixed per project,
 * so its receipt archives each one once and a person's unarchive sticks.
 */
const archive = (projects: ProjectService.ProjectService["Service"], projectId: ProjectId) =>
  projects.update({
    commandId: CommandId.make(`${STORED_ID.projectArchive}${projectId}`),
    projectId,
    archived: true,
  });

export const bootstrapAvalonProject = Effect.fn("Avalon.bootstrapProject")(function* (
  projects: ProjectService.ProjectService["Service"],
  input: ProjectService.ProjectBootstrapInput,
) {
  const result = yield* projects.bootstrap(input);
  return result.created
    ? { ...result, project: yield* archive(projects, result.project.id) }
    : result;
});

export const bootstrapLeadProject = Effect.fn("Avalon.bootstrapLeadProject")(function* (
  projects: ProjectService.ProjectService["Service"],
  input: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly workspaceRoot: string;
    readonly orgName: string;
    readonly name: string;
  },
) {
  const company = yield* savedCompanyName(input.orgId);
  return yield* bootstrapAvalonProject(projects, {
    commandId: CommandId.make(`${STORED_ID.project}${input.orgId}:${input.agentId}`),
    projectId: leadProjectId(input.orgId, input.agentId),
    workspaceRoot: input.workspaceRoot,
    title: `Avalon Flow · ${company ?? input.orgName} · ${input.name}`,
  });
});

export const ensureLeadProject = Effect.fn("Avalon.ensureLeadProject")(function* (
  projects: ProjectService.ProjectService["Service"],
  memory: Memory["Service"],
  input: Omit<Parameters<typeof bootstrapLeadProject>[1], "workspaceRoot">,
) {
  const { orgId, agentId } = input;
  if (Option.isSome(yield* projects.getById(leadProjectId(orgId, agentId)))) return;
  const { read } = yield* memory.prepareWakeup(orgId, undefined, { lead: agentId });
  yield* bootstrapLeadProject(projects, { ...input, workspaceRoot: read });
});

/** Archives, once, the projects Avalon made before it archived new ones: only ids its rows prove. */
export const archiveEarlierAvalonProjects = Effect.fn("Avalon.archiveEarlierProjects")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    const projects = yield* ProjectService.ProjectService;
    const proven = yield* sql<{ readonly projectId: string }>`
    SELECT ${STORED_ID.prefix} || org_id || ':' || agent_id AS "projectId" FROM avalon_leads
    UNION SELECT ${STORED_ID.dream} || org_id FROM avalon_dream_runs
    UNION SELECT ${STORED_ID.dream} || org_id || ':' || dream_id FROM avalon_dream_runs`;
    if (proven.length === 0) return;
    const shells = yield* projects.listShells({
      projectIds: proven.map((row) => ProjectId.make(row.projectId)),
    });
    yield* Effect.forEach(
      shells.filter((shell) => shell.archivedAt == null),
      (shell) => archive(projects, shell.id),
      { discard: true },
    );
  },
);
