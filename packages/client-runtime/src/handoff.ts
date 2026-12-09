import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  type AuthEnvironmentScope,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationV2ModelSwitch,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
  type ThreadHandoffProjectChoice,
} from "@t3tools/contracts";
import { withoutRemoteUrlCredentials } from "@t3tools/shared/cloneUrl";
import {
  getModelSelectionStringOptionValue,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";

import type {
  EnvironmentConnectionPhase,
  EnvironmentServerConfig,
} from "./connection/presentation.ts";
import { isReasoningSelect } from "./modelTraits.ts";
import { canCreateProjectInEnvironment, getCloneDirectoryName } from "./operations/projects.ts";
import type { EnvironmentProject, ThreadStructure } from "./state/models.ts";
import { REASONING_EFFORT_OPTION_IDS } from "./state/threadExecution.ts";

export type HandoffTimelineRun = Pick<
  OrchestrationV2Run,
  "id" | "ordinal" | "providerInstanceId" | "modelSelection"
>;

export type HandoffEndpoints = ReturnType<typeof resolveHandoffEndpoints>;

export function resolvePendingHandoff(
  projection: Pick<ThreadStructure, "runs" | "visibleTurnItems"> | null | undefined,
  selection: ModelSelection | null | undefined,
  providers: ReadonlyArray<ServerProvider>,
): HandoffEndpoints | null {
  // A thread with an empty timeline has nothing to hand off. Any loaded row
  // counts: paging can leave a window of only tool rows.
  if (!projection?.visibleTurnItems.length) return null;
  // The handoff row is committed before the provider starts. Use its destination
  // during startup so the footer does not duplicate the committed handoff.
  const from = projection.runs.findLast(
    (run) =>
      run.status !== "rolled_back" &&
      (run.startedAt !== null || (run.status === "starting" && run.contextHandoffId !== null)),
  )?.modelSelection;
  if (from === undefined || selection == null) return null;
  const source = providers.find((provider) => provider.instanceId === from.instanceId);
  const target = providers.find((provider) => provider.instanceId === selection.instanceId);
  const needsHandoff =
    from.instanceId !== selection.instanceId &&
    (source?.continuation?.groupKey === undefined ||
      source.driver !== target?.driver ||
      source.continuation.groupKey !== target.continuation?.groupKey);
  return needsHandoff ? { from: [from], to: selection } : null;
}

export function resolveHandoffEndpoints(
  item: Pick<
    Extract<OrchestrationV2TurnItem, { type: "handoff" }>,
    "runId" | "fromModelSelections" | "fromProviderInstanceIds" | "toModel" | "toProviderInstanceId"
  >,
  runs: ReadonlyArray<HandoffTimelineRun>,
) {
  const handoffRun = item.runId === null ? undefined : runs.find((run) => run.id === item.runId);
  const toModel =
    item.toModel ??
    (handoffRun !== undefined && handoffRun.providerInstanceId === item.toProviderInstanceId
      ? handoffRun.modelSelection.model
      : undefined);
  const fromEndpoints: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly model?: string | undefined;
  }> =
    item.fromModelSelections !== undefined && item.fromModelSelections.length > 0
      ? item.fromModelSelections
      : item.fromProviderInstanceIds.map((instanceId) => ({
          instanceId,
          model: latestRunModelBefore(runs, instanceId, handoffRun?.ordinal),
        }));
  return { from: fromEndpoints, to: { instanceId: item.toProviderInstanceId, model: toModel } };
}

function latestRunModelBefore(
  runs: ReadonlyArray<HandoffTimelineRun>,
  instanceId: ProviderInstanceId,
  beforeOrdinal: number | undefined,
): string | undefined {
  let latest: HandoffTimelineRun | undefined;
  for (const run of runs) {
    if (run.providerInstanceId !== instanceId) continue;
    if (beforeOrdinal !== undefined && run.ordinal >= beforeOrdinal) continue;
    if (latest === undefined || run.ordinal > latest.ordinal) latest = run;
  }
  return latest?.modelSelection.model;
}

export interface ModelSwitchChange {
  readonly modelChanged: boolean;
  /** Effort labels, set only when the effort changed. */
  readonly effort: { readonly from: string; readonly to: string } | null;
}

/**
 * What a recorded model switch visibly changed, or null when it changed neither the model nor the
 * effort. The composer omits an untouched effort, so an unset effort reads as the model's default.
 */
export function resolveModelSwitchChange(
  { from, to }: OrchestrationV2ModelSwitch,
  providers: ReadonlyArray<ServerProvider>,
): ModelSwitchChange | null {
  const modelsOf = (selection: ModelSelection) =>
    providers.find((provider) => provider.instanceId === selection.instanceId)?.models;
  const fromEffort = resolveEffort(from, modelsOf(from));
  const toEffort = resolveEffort(to, modelsOf(to));
  const modelChanged = from.model !== to.model;
  const effort =
    fromEffort && toEffort && fromEffort.value !== toEffort.value
      ? { from: fromEffort.label, to: toEffort.label }
      : null;
  return modelChanged || effort ? { modelChanged, effort } : null;
}

/** The composer's reasoning control for the model; stated values only when the catalog lacks it. */
function resolveEffort(
  selection: ModelSelection,
  models: ReadonlyArray<ServerProviderModel> | undefined,
): { readonly value: string; readonly label: string } | undefined {
  const model = models?.find((candidate) => candidate.slug === selection.model);
  if (model === undefined) {
    // Pi states its effort as `thinking`; the catalog would otherwise mark it a reasoning control.
    const value = [...REASONING_EFFORT_OPTION_IDS, "thinking"]
      .map((id) => getModelSelectionStringOptionValue(selection, id))
      .find((candidate) => candidate !== undefined);
    return value === undefined ? undefined : { value, label: value };
  }
  const descriptor = model.capabilities?.optionDescriptors?.find(isReasoningSelect);
  if (descriptor === undefined) return undefined;
  const value =
    getModelSelectionStringOptionValue(selection, descriptor.id) ??
    getProviderOptionCurrentValue(descriptor, selection);
  if (typeof value !== "string") return undefined;
  return { value, label: descriptor.options.find((option) => option.id === value)?.label ?? value };
}

export type HandoffProjectLike = Pick<
  EnvironmentProject,
  "id" | "environmentId" | "title" | "workspaceRoot" | "repositoryIdentity"
>;

export type HandoffProjectCandidate = Pick<
  ThreadHandoffProjectChoice,
  "id" | "title" | "workspaceRoot"
>;

export interface HandoffPickedProject {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

export interface ResolveHandoffProjectSelectionInput<
  TProject extends HandoffProjectLike = HandoffProjectLike,
> {
  readonly needsProject: boolean;
  readonly targetId: EnvironmentId | undefined;
  readonly projects: ReadonlyArray<TProject>;
  readonly source: Pick<EnvironmentProject, "repositoryIdentity"> | null | undefined;
  readonly projectChoices?: ReadonlyArray<ThreadHandoffProjectChoice> | undefined;
  readonly picked?: HandoffPickedProject | undefined;
}

export interface HandoffProjectSelection<TProject extends HandoffProjectLike = HandoffProjectLike> {
  readonly synced: ReadonlyArray<TProject>;
  readonly candidates: ReadonlyArray<HandoffProjectCandidate>;
  readonly matches: ReadonlyArray<TProject>;
  readonly project: HandoffProjectCandidate | undefined;
  readonly projectId: ProjectId | undefined;
}

/**
 * Resolves the destination project candidates and active selection for a thread handoff.
 */
export function resolveHandoffProjectSelection<
  TProject extends HandoffProjectLike = HandoffProjectLike,
>(input: ResolveHandoffProjectSelectionInput<TProject>): HandoffProjectSelection<TProject> {
  const { needsProject, targetId, projects, source, projectChoices, picked } = input;
  const synced =
    needsProject && targetId !== undefined
      ? projects.filter((project) => project.environmentId === targetId)
      : [];

  let candidates: ReadonlyArray<HandoffProjectCandidate>;
  if (needsProject && projectChoices !== undefined) {
    const seen = new Set<ProjectId>();
    const merged: HandoffProjectCandidate[] = [];
    for (const choice of projectChoices) {
      if (seen.has(choice.id)) continue;
      seen.add(choice.id);
      merged.push(choice);
    }
    for (const project of synced) {
      if (seen.has(project.id)) continue;
      seen.add(project.id);
      merged.push(project);
    }
    candidates = merged;
  } else {
    candidates = synced;
  }

  const key = source?.repositoryIdentity?.canonicalKey;
  const matches =
    key && projectChoices === undefined
      ? synced.filter((project) => project.repositoryIdentity?.canonicalKey === key)
      : [];

  const project =
    candidates.find(
      (candidate) =>
        targetId !== undefined &&
        picked?.environmentId === targetId &&
        picked.projectId === candidate.id,
    ) ?? (matches.length === 1 ? matches[0] : undefined);

  return {
    synced,
    candidates,
    matches,
    project,
    projectId: project?.id,
  };
}

export type HandoffCloneSourceProject = Pick<
  EnvironmentProject,
  "id" | "environmentId" | "repositoryIdentity"
> & {
  readonly title?: string | null | undefined;
};

export interface ResolveHandoffCloneRequestInput {
  readonly needsProject: boolean;
  readonly resolvedProject: Pick<HandoffProjectCandidate, "id"> | undefined;
  readonly targetId: EnvironmentId | undefined;
  readonly source: HandoffCloneSourceProject | null | undefined;
  readonly targetConnectionPhase: EnvironmentConnectionPhase | null | undefined;
  readonly targetServerConfig: EnvironmentServerConfig | null | undefined;
  readonly logicalProjectEnvironmentIds?: Iterable<EnvironmentId> | undefined;
  readonly targetProjects?:
    | ReadonlyArray<Pick<EnvironmentProject, "repositoryIdentity">>
    | undefined;
  readonly hasTargetScope: (scope: AuthEnvironmentScope) => boolean;
}

export interface HandoffCloneRequest {
  readonly environmentId: EnvironmentId;
  readonly sourceProjectId: ProjectId;
  readonly sourceEnvironmentId: EnvironmentId;
  readonly remoteUrl: string;
  readonly repositoryName: string;
  readonly repositoryTitle: string;
}

/**
 * Resolves a sanitized clone request for a thread handoff when the target machine is eligible
 * to clone the source repository.
 */
export function resolveHandoffCloneRequest(
  input: ResolveHandoffCloneRequestInput,
): HandoffCloneRequest | null {
  const {
    needsProject,
    resolvedProject,
    targetId,
    source,
    targetConnectionPhase,
    targetServerConfig,
    logicalProjectEnvironmentIds,
    targetProjects,
    hasTargetScope,
  } = input;

  if (!needsProject || resolvedProject !== undefined || targetId === undefined || !source) {
    return null;
  }

  if (!canCreateProjectInEnvironment(targetConnectionPhase) || targetServerConfig == null) {
    return null;
  }

  if (source.environmentId === targetId) {
    return null;
  }

  if (logicalProjectEnvironmentIds !== undefined) {
    for (const environmentId of logicalProjectEnvironmentIds) {
      if (environmentId === targetId) return null;
    }
  } else if (targetProjects !== undefined) {
    const sourceKey = source.repositoryIdentity?.canonicalKey;
    if (
      sourceKey &&
      targetProjects.some((project) => project.repositoryIdentity?.canonicalKey === sourceKey)
    ) {
      return null;
    }
  }

  if (
    !hasTargetScope(AuthSourceControlWriteScope) ||
    !hasTargetScope(AuthOrchestrationOperateScope)
  ) {
    return null;
  }

  const rawRemoteUrl =
    source.repositoryIdentity?.origin?.remoteUrl ??
    source.repositoryIdentity?.locator.remoteUrl ??
    "";
  const remoteUrl = withoutRemoteUrlCredentials(rawRemoteUrl).trim();
  if (!remoteUrl) {
    return null;
  }

  const repositoryName = getCloneDirectoryName(remoteUrl);
  const sourceTitle = source.title?.trim();
  const repositoryTitle = sourceTitle && sourceTitle.length > 0 ? sourceTitle : repositoryName;

  return {
    environmentId: targetId,
    sourceProjectId: source.id,
    sourceEnvironmentId: source.environmentId,
    remoteUrl,
    repositoryName,
    repositoryTitle,
  };
}
