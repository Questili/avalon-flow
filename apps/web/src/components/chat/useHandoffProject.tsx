import {
  resolveHandoffCloneRequest,
  resolveHandoffProjectSelection,
} from "@t3tools/client-runtime/handoff";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadHandoffProjectChoice,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { useLogicalProjectEnvironments } from "~/hooks/useLogicalProjectEnvironments";
import { useProject, useProjects, useThreadShell } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { openAddProjectToMachine } from "../AddProjectToMachineDialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function useHandoffProject(
  threadRef: ScopedThreadRef,
  targetId: EnvironmentId | undefined,
  needsProject: boolean,
  disabled: boolean,
  projectChoices?: ReadonlyArray<ThreadHandoffProjectChoice>,
) {
  const gt = useGT();
  const thread = useThreadShell(threadRef);
  const source = useProject(
    thread ? { environmentId: threadRef.environmentId, projectId: thread.projectId } : null,
  );
  const projects = useProjects();
  const targetEnvironment = useEnvironment(targetId ?? null);
  const logicalProjectEnvironments = useLogicalProjectEnvironments(source, false);
  const mayClone = useEnvironmentScope(targetId ?? null, AuthSourceControlWriteScope);
  const mayCreate = useEnvironmentScope(targetId ?? null, AuthOrchestrationOperateScope);
  const [picked, setPicked] = useState<{ environmentId: EnvironmentId; projectId: ProjectId }>();

  const { candidates, project, projectId } = resolveHandoffProjectSelection({
    needsProject,
    targetId,
    projects,
    source,
    projectChoices,
    picked,
  });

  const cloneRequest = resolveHandoffCloneRequest({
    needsProject,
    resolvedProject: project,
    targetId,
    source,
    targetConnectionPhase: targetEnvironment?.connection.phase,
    targetServerConfig: targetEnvironment?.serverConfig,
    logicalProjectEnvironmentIds: logicalProjectEnvironments.map((env) => env.environmentId),
    hasTargetScope: (scope) =>
      scope === AuthSourceControlWriteScope
        ? mayClone
        : scope === AuthOrchestrationOperateScope
          ? mayCreate
          : false,
  });

  const clone =
    cloneRequest !== null
      ? (onReady: (projectId: ProjectId) => void) =>
          openAddProjectToMachine({
            projectRef: {
              projectId: cloneRequest.sourceProjectId,
              environmentId: cloneRequest.sourceEnvironmentId,
            },
            targetEnvironmentId: cloneRequest.environmentId,
            onReady: (target) => onReady(target.projectId),
          })
      : undefined;

  return {
    projectId,
    clone,
    picker:
      needsProject && candidates.length > 0 ? (
        <Select
          value={project?.id ?? null}
          disabled={disabled}
          onValueChange={(nextProjectId) => {
            if (nextProjectId && targetId)
              setPicked({ environmentId: targetId, projectId: nextProjectId });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Choose a project`}>
            <SelectValue>{project?.title ?? gt`Choose a project`}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {candidates.map((candidate) => (
              <SelectItem key={candidate.id} value={candidate.id}>
                {candidate.title} · {candidate.workspaceRoot}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null,
  };
}
