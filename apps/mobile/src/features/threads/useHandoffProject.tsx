import { StackActions, useNavigation } from "@react-navigation/native";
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
  type TurnItemId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { useProject, useProjects, useThreadShell } from "../../state/entities";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { SettingsSection } from "../settings/components/SettingsSection";

export function useHandoffProject(
  threadRef: ScopedThreadRef,
  targetId: EnvironmentId | undefined,
  needsProject: boolean,
  disabled: boolean,
  projectChoices?: ReadonlyArray<ThreadHandoffProjectChoice>,
  turnItemId?: TurnItemId,
) {
  const gt = useGT();
  const navigation = useNavigation();
  const thread = useThreadShell(threadRef);
  const source = useProject(
    thread ? { environmentId: threadRef.environmentId, projectId: thread.projectId } : null,
  );
  const projects = useProjects();
  const { presentation: targetPresentation } = useEnvironmentPresentation(targetId ?? null);
  const mayClone = useEnvironmentScope(targetId ?? null, AuthSourceControlWriteScope);
  const mayCreate = useEnvironmentScope(targetId ?? null, AuthOrchestrationOperateScope);
  const [picked, setPicked] = useState<{ environmentId: EnvironmentId; projectId: ProjectId }>();

  const { synced, candidates, project, projectId } = resolveHandoffProjectSelection({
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
    targetConnectionPhase: targetPresentation?.connection.phase,
    targetServerConfig: targetPresentation?.serverConfig,
    targetProjects: synced,
    hasTargetScope: (scope) =>
      scope === AuthSourceControlWriteScope
        ? mayClone
        : scope === AuthOrchestrationOperateScope
          ? mayCreate
          : false,
  });

  return {
    projectId,
    clone:
      cloneRequest !== null
        ? () =>
            navigation.dispatch(
              StackActions.push("AddProjectDestination", {
                environmentId: cloneRequest.environmentId,
                remoteUrl: cloneRequest.remoteUrl,
                repositoryTitle: cloneRequest.repositoryTitle,
                repositoryName: cloneRequest.repositoryName,
                handoff: { ...threadRef, turnItemId },
              }),
            )
        : undefined,
    picker:
      needsProject && candidates.length > 0 ? (
        <SettingsSection title={gt`Choose a project`}>
          {candidates.map((candidate, index) => (
            <ListChoiceRow
              key={candidate.id}
              label={candidate.title}
              description={candidate.workspaceRoot}
              selected={project?.id === candidate.id}
              separated={index > 0}
              disabled={disabled}
              onPress={() => {
                if (targetId) setPicked({ environmentId: targetId, projectId: candidate.id });
              }}
            />
          ))}
        </SettingsSection>
      ) : null,
  };
}
