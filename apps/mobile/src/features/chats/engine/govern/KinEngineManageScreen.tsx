import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../../../components/ui/AppText";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { KinSegmentedControl } from "../../components/KinSegmentedControl";
import { KinWorkFrame } from "../../components/KinWorkPieces";
import { useKinListPull } from "../../components/useKinListPull";
import { targetOf } from "../../KinWorkFormScreens";
import { useKinHostAt } from "../../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../../state/useKinWork";
import { useKinEngineSpaces } from "../useKinEngine";
import { EngineArchivedBody } from "./EngineArchived";
import { EngineGovernAutomations } from "./EngineGovernAutomations";
import { EngineGovernPeople } from "./EngineGovernPeople";
import { EngineGovernStatus } from "./EngineGovernStatus";
import { EngineGovernVersions } from "./EngineGovernVersions";
import { governManageSurface, parseGovernPart, type GovernPart } from "./governState";
import {
  useKinEngineArchive,
  useKinEngineAutomations,
  useKinEngineNotes,
  useKinEngineOwner,
  useKinEnginePeople,
  useKinEngineVersions,
} from "./useKinEngineGovern";

export type KinEngineManageParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly name?: string;
  readonly paused?: boolean;
  readonly part?: GovernPart;
};

/** Native governance screen for a Space: roles, versions, pause, archive and audit log. Owners only. */
export function KinEngineManageScreen({ route }: StaticScreenProps<KinEngineManageParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <KinWorkFrame title={m(KIN_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(KIN_SPACE_COPY.gone)}
          detail={m(KIN_SPACE_COPY.goneDetail)}
        />
      </KinWorkFrame>
    );
  return (
    <OwnerGate
      target={target}
      space={route.params.space}
      initialName={route.params.name}
      initialPaused={route.params.paused === true}
      initialPart={parseGovernPart(route.params.part)}
      onNoAccess={() => navigation.goBack()}
    />
  );
}

function OwnerGate(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly initialName: string | undefined;
  readonly initialPaused: boolean;
  readonly initialPart: GovernPart;
  readonly onNoAccess: () => void;
}) {
  const gt = useGT();
  if (!useKinEngineOwner(props.target.environmentId))
    return (
      <KinWorkFrame title={props.initialName ?? ""} onBack={props.onNoAccess}>
        <EmptyState
          variant="plain"
          title={gt`This isn't here any more`}
          detail={gt`Only an owner can see this.`}
        />
      </KinWorkFrame>
    );
  return <ManageBody {...props} />;
}

function ManageBody(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly initialName: string | undefined;
  readonly initialPaused: boolean;
  readonly initialPart: GovernPart;
}) {
  const { target, space } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const [part, setPart] = useState<GovernPart>(props.initialPart);
  const [topTick, setTopTick] = useState(0);
  const scrollToTop = () => setTopTick((n) => n + 1);

  const spaces = useKinEngineSpaces(target);
  const peopleState = useKinEnginePeople(target, space);
  const automationsState = useKinEngineAutomations(target, space);
  const versionsState = useKinEngineVersions(target, space);
  const archiveState = useKinEngineArchive(target);
  const notesState = useKinEngineNotes(target, space);
  const { zone } = useKinWorkZone(target);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";

  const liveCard =
    spaces._tag === "ready" ? spaces.value.spaces.find((one) => one.space === space) : undefined;
  const archivedCard =
    archiveState.archived._tag === "ready"
      ? archiveState.archived.value.spaces.find((one) => one.space === space)
      : undefined;

  const spaceName =
    liveCard?.name ??
    archivedCard?.name ??
    (peopleState.people._tag === "ready" ? peopleState.people.value.name : undefined) ??
    (versionsState.versions._tag === "ready" ? versionsState.versions.value.name : undefined) ??
    props.initialName ??
    space;

  const refreshAll = () => {
    if (part === "people") peopleState.refresh();
    else if (part === "automations") automationsState.refresh();
    else if (part === "versions") versionsState.refresh();
    else {
      peopleState.refresh();
      notesState.refresh();
    }
    archiveState.refresh();
  };
  const pull = useKinListPull(false, refreshAll);

  const leaveAfterArchive = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.dispatch(StackActions.replace("KinEngine", { ...target, space }));
  };

  // If another owner archived this Space while we had Manage open, surface Bring it back directly.
  const surface = governManageSurface({
    owner: true,
    spacesReady: spaces._tag === "ready",
    liveCard,
    archivedCard,
  });
  if (surface._tag === "archived") {
    return (
      <KinWorkFrame
        title={surface.away.name}
        onBack={() => navigation.goBack()}
        pull={pull}
        showTop={topTick === 0 ? null : String(topTick)}
      >
        <EngineArchivedBody
          target={target}
          away={surface.away}
          zone={zone}
          online={online}
          archiveState={archiveState}
          onRestored={() => {
            peopleState.refresh();
            versionsState.refresh();
            notesState.refresh();
          }}
          onProblem={scrollToTop}
        />
      </KinWorkFrame>
    );
  }

  const options = [
    { value: "people" as const, label: gt({ context: "tab, who can open a Space" })`People` },
    {
      value: "automations" as const,
      label: gt({ context: "tab, what a Space does by itself" })`Automations`,
    },
    {
      value: "versions" as const,
      label: gt({ context: "tab, a Space's published versions" })`Versions`,
    },
    {
      value: "status" as const,
      label: gt({ context: "tab, whether a Space is on, paused or archived" })`Status`,
    },
  ];

  return (
    <KinWorkFrame
      title={gt`Manage ${{ name: spaceName }}`}
      onBack={() => navigation.goBack()}
      pull={pull}
      showTop={topTick === 0 ? null : String(topTick)}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {gt`Only owners see this.`}
      </Text>
      <KinSegmentedControl<GovernPart>
        role="tab"
        options={options}
        selected={part}
        onSelect={setPart}
      />
      {part === "people" ? (
        <EngineGovernPeople
          target={target}
          spaceName={spaceName}
          zone={zone}
          online={online}
          state={peopleState}
          parts={
            spaces._tag === "ready"
              ? spaces.value.spaces.filter((one) => one.inside?.space === space)
              : []
          }
          onPart={(one) =>
            navigation.dispatch(
              StackActions.push("KinEngineManage", { ...target, space: one.space, name: one.name }),
            )
          }
          onProblem={scrollToTop}
        />
      ) : part === "automations" ? (
        <EngineGovernAutomations
          target={target}
          zone={zone}
          online={online}
          state={automationsState}
          onProblem={scrollToTop}
        />
      ) : part === "versions" ? (
        <EngineGovernVersions
          target={target}
          space={space}
          zone={zone}
          online={online}
          state={versionsState}
          onProblem={scrollToTop}
        />
      ) : (
        <EngineGovernStatus
          target={target}
          space={space}
          spaceName={spaceName}
          paused={liveCard?.paused ?? props.initialPaused}
          zone={zone}
          online={online}
          peopleState={peopleState}
          archiveState={archiveState}
          notesState={notesState}
          onArchived={leaveAfterArchive}
          onProblem={scrollToTop}
        />
      )}
    </KinWorkFrame>
  );
}
