import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentPresentation } from "@t3tools/client-runtime/connection";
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
import { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useState } from "react";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import {
  environmentProjects,
  environmentThreadShells,
  projectAtomOrNone,
} from "../../state/threads.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

const EMPTY_ENVIRONMENT_PRESENTATION_ATOM = Atom.make<EnvironmentPresentation | null>(null).pipe(
  Atom.withLabel("nitro:handoff-environment-presentation:empty"),
);

function ProjectChoiceRow(props: {
  readonly label: string;
  readonly description: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      layout={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 52,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 10,
        paddingBottom: 10,
      }}
      style={{ opacity: props.disabled ? 0.5 : 1 }}
    >
      <View layout={{ flex: 1, gap: 2 }}>
        <Text fontSize={15} fontWeight="medium" color={theme.foreground} numberOfLines={1}>
          {props.label}
        </Text>
        <Text fontSize={12} color={theme.muted} numberOfLines={1}>
          {props.description}
        </Text>
      </View>
      {props.selected ? <Icon name="checkmark" size={16} color={theme.primary} /> : null}
    </Pressable>
  );
}

/**
 * Resolves the destination project for a thread handoff, offering a picker when several projects
 * exist on the target or a clone action when the source repo is not yet on the target.
 */
export function useHandoffProject(
  threadRef: ScopedThreadRef,
  targetId: EnvironmentId | undefined,
  needsProject: boolean,
  disabled: boolean,
  projectChoices?: ReadonlyArray<ThreadHandoffProjectChoice>,
  turnItemId?: TurnItemId,
) {
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  const source = useAtomValue(projectAtomOrNone(threadRef.environmentId, thread?.projectId));
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const targetPresentation = useAtomValue(
    targetId === undefined
      ? EMPTY_ENVIRONMENT_PRESENTATION_ATOM
      : environmentPresentations.presentationAtom(targetId),
  );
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
            navigation.push("AddProjectDestination", {
              environmentId: cloneRequest.environmentId,
              remoteUrl: cloneRequest.remoteUrl,
              repositoryTitle: cloneRequest.repositoryTitle,
              repositoryName: cloneRequest.repositoryName,
              handoff: {
                environmentId: threadRef.environmentId,
                threadId: threadRef.threadId,
                ...(turnItemId === undefined ? {} : { turnItemId }),
              },
            })
        : undefined,
    picker:
      needsProject && candidates.length > 0 ? (
        <GroupedSection title={m(msg("Choose a project"))}>
          {candidates.map((candidate) => (
            <ProjectChoiceRow
              key={candidate.id}
              label={candidate.title}
              description={candidate.workspaceRoot}
              selected={project?.id === candidate.id}
              disabled={disabled}
              onPress={() => {
                if (targetId) setPicked({ environmentId: targetId, projectId: candidate.id });
              }}
            />
          ))}
        </GroupedSection>
      ) : null,
  };
}
