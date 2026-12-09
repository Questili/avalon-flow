import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  type AuthEnvironmentScope,
  type OrchestrationV2ThreadProjection,
  type ServerConfig,
  type ServerProvider,
  type ThreadHandoffProjectChoice,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  resolveHandoffCloneRequest,
  resolveHandoffProjectSelection,
  resolveModelSwitchChange,
  resolvePendingHandoff,
  type HandoffCloneSourceProject,
  type HandoffProjectLike,
  type HandoffTimelineRun,
} from "./handoff.ts";

const from = ProviderInstanceId.make("codex_personal");
const to = ProviderInstanceId.make("claudeAgent");
const run = (
  id: string,
  ordinal: number,
  instanceId: ProviderInstanceId,
  model: string,
): HandoffTimelineRun => ({
  id: RunId.make(id),
  ordinal,
  providerInstanceId: instanceId,
  modelSelection: { instanceId, model },
});

const projection = {
  runs: [
    {
      ...run("source", 1, from, "source"),
      status: "completed",
      contextHandoffId: null,
      startedAt: "2026-10-11T00:00:00Z",
    },
  ],
  visibleTurnItems: [{ item: { type: "user_message" } }],
} as unknown as OrchestrationV2ThreadProjection;

describe("pending context handoff", () => {
  it("appears on selection, updates the destination, and disappears on returning", () => {
    expect(resolvePendingHandoff(projection, { instanceId: to, model: "first" }, [])).toEqual({
      from: [{ instanceId: from, model: "source" }],
      to: { instanceId: to, model: "first" },
    });
    expect(
      resolvePendingHandoff(projection, { instanceId: to, model: "second" }, [])?.to.model,
    ).toBe("second");
    expect(resolvePendingHandoff(projection, { instanceId: from, model: "source" }, [])).toBeNull();
    expect(resolvePendingHandoff(projection, { instanceId: from, model: "other" }, [])).toBeNull();
  });
});

describe("model switch change", () => {
  const selection = (model: string, options?: Record<string, string>) => ({
    instanceId: from,
    model,
    ...(options === undefined
      ? {}
      : { options: Object.entries(options).map(([id, value]) => ({ id, value })) }),
  });
  const providers = [
    {
      instanceId: from,
      models: ["gpt", "mini"].map((slug) => ({
        slug,
        capabilities: {
          optionDescriptors: [
            { id: "serviceTier", type: "select", options: [{ id: "fast", label: "Fast" }] },
            {
              id: "thought_level",
              type: "select",
              role: "reasoning",
              options: [
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
              ],
            },
          ],
        },
      })),
    },
  ] as unknown as ServerProvider[];

  it("shows only what changed, reading an unset effort as the default", () => {
    expect(
      resolveModelSwitchChange(
        { from: selection("gpt"), to: selection("gpt", { thought_level: "high" }) },
        providers,
      ),
    ).toEqual({ modelChanged: false, effort: { from: "Medium", to: "High" } });
    expect(
      resolveModelSwitchChange({ from: selection("gpt"), to: selection("mini") }, providers),
    ).toEqual({ modelChanged: true, effort: null });
  });
});

describe("handoff project selection", () => {
  const sourceEnv = EnvironmentId.make("env-source");
  const targetEnv = EnvironmentId.make("env-target");
  const otherEnv = EnvironmentId.make("env-other");

  const makeProject = (
    id: string,
    environmentId: EnvironmentId,
    options?: {
      readonly title?: string;
      readonly workspaceRoot?: string;
      readonly canonicalKey?: string;
    },
  ): HandoffProjectLike =>
    ({
      id: ProjectId.make(id),
      environmentId,
      title: options?.title ?? id,
      workspaceRoot: options?.workspaceRoot ?? `/repo/${id}`,
      repositoryIdentity:
        options?.canonicalKey === undefined
          ? null
          : {
              canonicalKey: options.canonicalKey,
              locator: { remoteUrl: "https://example.com/a.git" },
            },
    }) as unknown as HandoffProjectLike;

  it("returns empty selection when needsProject is false or targetId is undefined", () => {
    const projects = [makeProject("p1", targetEnv, { canonicalKey: "repo-a" })];
    const source = makeProject("src", sourceEnv, { canonicalKey: "repo-a" });

    expect(
      resolveHandoffProjectSelection({
        needsProject: false,
        targetId: targetEnv,
        projects,
        source,
      }),
    ).toEqual({
      synced: [],
      candidates: [],
      matches: [],
      project: undefined,
      projectId: undefined,
    });

    expect(
      resolveHandoffProjectSelection({
        needsProject: true,
        targetId: undefined,
        projects,
        source,
      }),
    ).toEqual({
      synced: [],
      candidates: [],
      matches: [],
      project: undefined,
      projectId: undefined,
    });
  });

  it("auto-selects a unique canonicalKey match and leaves ambiguous matches unselected", () => {
    const source = makeProject("src", sourceEnv, { canonicalKey: "repo-a" });
    const match1 = makeProject("p1", targetEnv, { canonicalKey: "repo-a" });
    const match2 = makeProject("p2", targetEnv, { canonicalKey: "repo-a" });
    const unrelated = makeProject("p3", targetEnv, { canonicalKey: "repo-b" });
    const otherMachine = makeProject("p4", otherEnv, { canonicalKey: "repo-a" });

    const unique = resolveHandoffProjectSelection({
      needsProject: true,
      targetId: targetEnv,
      projects: [match1, unrelated, otherMachine],
      source,
    });
    expect(unique.synced).toEqual([match1, unrelated]);
    expect(unique.matches).toEqual([match1]);
    expect(unique.project).toEqual(match1);
    expect(unique.projectId).toBe(match1.id);

    const ambiguous = resolveHandoffProjectSelection({
      needsProject: true,
      targetId: targetEnv,
      projects: [match1, match2, unrelated],
      source,
    });
    expect(ambiguous.matches).toEqual([match1, match2]);
    expect(ambiguous.project).toBeUndefined();
    expect(ambiguous.projectId).toBeUndefined();
  });

  it("merges projectChoices before synced projects without duplicates and disables canonicalKey auto-match", () => {
    const source = makeProject("src", sourceEnv, { canonicalKey: "repo-a" });
    const syncedA = makeProject("p1", targetEnv, { title: "Synced A", canonicalKey: "repo-a" });
    const syncedB = makeProject("p2", targetEnv, { title: "Synced B", canonicalKey: "repo-b" });
    const choices: ReadonlyArray<ThreadHandoffProjectChoice> = [
      { id: ProjectId.make("p1"), title: "Choice A", workspaceRoot: "/choice/a" },
      { id: ProjectId.make("p1"), title: "Duplicate Choice A", workspaceRoot: "/dup/a" },
      { id: ProjectId.make("p3"), title: "Choice C", workspaceRoot: "/choice/c" },
    ];

    const result = resolveHandoffProjectSelection({
      needsProject: true,
      targetId: targetEnv,
      projects: [syncedA, syncedB],
      source,
      projectChoices: choices,
    });

    expect(result.candidates.map((candidate) => candidate.id)).toEqual([
      ProjectId.make("p1"),
      ProjectId.make("p3"),
      ProjectId.make("p2"),
    ]);
    expect(result.candidates[0]?.title).toBe("Choice A");
    expect(result.matches).toEqual([]);
    expect(result.project).toBeUndefined();

    const withPicked = resolveHandoffProjectSelection({
      needsProject: true,
      targetId: targetEnv,
      projects: [syncedA, syncedB],
      source,
      projectChoices: choices,
      picked: { environmentId: targetEnv, projectId: ProjectId.make("p3") },
    });
    expect(withPicked.projectId).toBe(ProjectId.make("p3"));

    const pickedOtherEnv = resolveHandoffProjectSelection({
      needsProject: true,
      targetId: targetEnv,
      projects: [syncedA, syncedB],
      source,
      projectChoices: choices,
      picked: { environmentId: otherEnv, projectId: ProjectId.make("p3") },
    });
    expect(pickedOtherEnv.projectId).toBeUndefined();
  });
});

describe("handoff clone request", () => {
  const sourceEnv = EnvironmentId.make("env-source");
  const targetEnv = EnvironmentId.make("env-target");
  const serverConfig = {} as ServerConfig;
  const allScopes = (scope: AuthEnvironmentScope) =>
    scope === AuthSourceControlWriteScope || scope === AuthOrchestrationOperateScope;

  const makeSource = (options?: {
    readonly title?: string | null | undefined;
    readonly originRemoteUrl?: string | null | undefined;
    readonly locatorRemoteUrl?: string | null | undefined;
    readonly canonicalKey?: string | undefined;
  }): HandoffCloneSourceProject =>
    ({
      id: ProjectId.make("src-project"),
      environmentId: sourceEnv,
      title: options?.title,
      repositoryIdentity: {
        canonicalKey: options?.canonicalKey ?? "github.com/org/demo",
        ...(options?.originRemoteUrl !== undefined
          ? {
              origin:
                options.originRemoteUrl === null ? null : { remoteUrl: options.originRemoteUrl },
            }
          : {}),
        locator: {
          remoteUrl: options?.locatorRemoteUrl ?? null,
        },
      },
    }) as unknown as HandoffCloneSourceProject;

  it("strips credentials from origin remoteUrl and prefers source title over clone directory name", () => {
    const request = resolveHandoffCloneRequest({
      needsProject: true,
      resolvedProject: undefined,
      targetId: targetEnv,
      source: makeSource({
        title: "Demo App",
        originRemoteUrl: "https://user:secret@github.com/org/demo.git?token=abc",
        locatorRemoteUrl: "https://github.com/org/fallback.git",
      }),
      targetConnectionPhase: "connected",
      targetServerConfig: serverConfig,
      hasTargetScope: allScopes,
    });

    expect(request).toEqual({
      environmentId: targetEnv,
      sourceProjectId: ProjectId.make("src-project"),
      sourceEnvironmentId: sourceEnv,
      remoteUrl: "https://github.com/org/demo.git",
      repositoryName: "demo",
      repositoryTitle: "Demo App",
    });
  });

  it("falls back to locator.remoteUrl and populates repositoryTitle from getCloneDirectoryName when title is absent", () => {
    const request = resolveHandoffCloneRequest({
      needsProject: true,
      resolvedProject: undefined,
      targetId: targetEnv,
      source: makeSource({
        title: undefined,
        locatorRemoteUrl: "https://token@github.com/org/avalon-flow.git",
      }),
      targetConnectionPhase: "connected",
      targetServerConfig: serverConfig,
      hasTargetScope: allScopes,
    });

    expect(request).toEqual({
      environmentId: targetEnv,
      sourceProjectId: ProjectId.make("src-project"),
      sourceEnvironmentId: sourceEnv,
      remoteUrl: "https://github.com/org/avalon-flow.git",
      repositoryName: "avalon-flow",
      repositoryTitle: "avalon-flow",
    });
  });

  it("gates cloning on every unified eligibility condition", () => {
    const base = {
      needsProject: true,
      resolvedProject: undefined,
      targetId: targetEnv,
      source: makeSource({
        title: "Demo",
        locatorRemoteUrl: "https://github.com/org/demo.git",
      }),
      targetConnectionPhase: "connected" as const,
      targetServerConfig: serverConfig,
      hasTargetScope: allScopes,
    };

    expect(resolveHandoffCloneRequest({ ...base, needsProject: false })).toBeNull();
    expect(
      resolveHandoffCloneRequest({ ...base, resolvedProject: { id: ProjectId.make("p1") } }),
    ).toBeNull();
    expect(resolveHandoffCloneRequest({ ...base, targetId: undefined })).toBeNull();
    expect(resolveHandoffCloneRequest({ ...base, source: null })).toBeNull();
    expect(resolveHandoffCloneRequest({ ...base, targetConnectionPhase: "connecting" })).toBeNull();
    expect(resolveHandoffCloneRequest({ ...base, targetServerConfig: null })).toBeNull();
    expect(resolveHandoffCloneRequest({ ...base, targetId: sourceEnv })).toBeNull();
    expect(
      resolveHandoffCloneRequest({
        ...base,
        logicalProjectEnvironmentIds: [targetEnv],
      }),
    ).toBeNull();
    expect(
      resolveHandoffCloneRequest({
        ...base,
        targetProjects: [
          {
            repositoryIdentity: { canonicalKey: "github.com/org/demo" },
          } as unknown as HandoffProjectLike,
        ],
      }),
    ).toBeNull();
    expect(
      resolveHandoffCloneRequest({
        ...base,
        hasTargetScope: (scope) => scope === AuthSourceControlWriteScope,
      }),
    ).toBeNull();
    expect(
      resolveHandoffCloneRequest({
        ...base,
        hasTargetScope: (scope) => scope === AuthOrchestrationOperateScope,
      }),
    ).toBeNull();
    expect(
      resolveHandoffCloneRequest({
        ...base,
        source: makeSource({ title: "Local Only", locatorRemoteUrl: null }),
      }),
    ).toBeNull();
  });
});
