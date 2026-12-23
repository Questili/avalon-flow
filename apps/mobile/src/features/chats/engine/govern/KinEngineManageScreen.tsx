import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinEngineCard } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import type { ComponentProps } from "react";

import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { KinWorkFrame } from "../../components/KinWorkPieces";
import { targetOf } from "../../components/KinFormShell";
import { useKinHostAt } from "../../state/useKinHost";
import { useKinWorkZone, type KinWorkTarget } from "../../state/useKinWork";
import { engineIcon } from "../engineIcon";
import { EngineRulesByChat } from "../EngineRulesByChat";
import { useEngineAskChief } from "../useEngineBuild";
import { useKinEngineSpaces } from "../useKinEngine";
import { EngineArchivedBody } from "./EngineArchived";
import { EngineGovernAutomations } from "./EngineGovernAutomations";
import { EngineGovernMail } from "./EngineGovernMail";
import { EngineGovernMailPlan } from "./EngineGovernMailPlan";
import { GovernPage } from "./EngineGovernParts";
import { EngineGovernPeople } from "./EngineGovernPeople";
import { EngineGovernSettings } from "./EngineGovernSettings";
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
  /** The part to open. Without one, all of them are listed. */
  readonly part?: GovernPart;
  /** In `settings`: the icons are open already. */
  readonly pickIcon?: boolean;
  /** In `mail`: the sender whose mail is being set up, or `new`. */
  readonly feed?: string;
};

/** Running a Space: every part of it as a list, or one of them. Owners only. */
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
  return <OwnerGate target={target} params={route.params} onNoAccess={() => navigation.goBack()} />;
}

interface ManageProps {
  readonly target: KinWorkTarget;
  readonly params: KinEngineManageParams;
}

function OwnerGate(props: ManageProps & { readonly onNoAccess: () => void }) {
  const gt = useGT();
  if (!useKinEngineOwner(props.target.environmentId))
    return (
      <KinWorkFrame title={props.params.name ?? gt`Manage this Space`} onBack={props.onNoAccess}>
        <EmptyState
          variant="plain"
          title={gt`Only owners can do this`}
          detail={gt`Ask an owner to change it.`}
        />
      </KinWorkFrame>
    );
  return <Manage {...props} />;
}

function Manage({ target, params }: ManageProps) {
  const gt = useGT();
  const { space } = params;
  const navigation = useNavigation();
  const spaces = useKinEngineSpaces(target);
  const archiveState = useKinEngineArchive(target);
  const { zone } = useKinWorkZone(target);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const all = spaces._tag === "ready" ? spaces.value.spaces : [];
  const card = all.find((one) => one.space === space);
  const surface = governManageSurface({
    owner: true,
    spacesReady: spaces._tag === "ready",
    liveCard: card,
    archivedCard:
      archiveState.archived._tag === "ready"
        ? archiveState.archived.value.spaces.find((one) => one.space === space)
        : undefined,
  });
  // Another owner can archive it while this is open; then the way back is what is left to do.
  if (surface._tag === "archived")
    return (
      <GovernPage title={surface.away.name} refresh={archiveState.refresh}>
        {(onProblem) => (
          <EngineArchivedBody
            target={target}
            away={surface.away}
            zone={zone}
            online={online}
            archiveState={archiveState}
            onRestored={() => {}}
            onProblem={onProblem}
          />
        )}
      </GovernPage>
    );
  const shared = {
    target,
    space,
    spaceName: card?.name ?? params.name ?? space,
    zone,
    online,
  };
  const open = (next: Omit<KinEngineManageParams, keyof KinWorkTarget>) =>
    navigation.dispatch(StackActions.push("KinEngineManage", { ...target, ...next }));
  const inside = all.filter((one) => one.inside?.space === space);
  const part = parseGovernPart(params.part);
  switch (part) {
    case null:
      return (
        <Parts
          target={target}
          online={online}
          name={shared.spaceName}
          paused={card?.paused}
          inside={inside}
          refresh={archiveState.refresh}
          onPart={(next) => open({ space, name: shared.spaceName, part: next })}
          onInside={(one) => open({ space: one.space, name: one.name })}
        />
      );
    case "people":
      return (
        <People
          {...shared}
          parts={inside}
          onPart={(one) => open({ space: one.space, name: one.name, part })}
        />
      );
    case "settings":
      return (
        <EngineGovernSettings
          {...shared}
          pickIcon={params.pickIcon === true}
          onIconsClosed={() => navigation.setParams({ pickIcon: undefined })}
        />
      );
    case "automations":
      return <Automations {...shared} />;
    case "mail":
      // What mail can become is asked of the Space itself, so it has to be here first.
      if (card === undefined)
        return (
          <GovernPage
            title={gt({ context: "tab, mail that becomes records of a Space" })`From mail`}
            spaceName={shared.spaceName}
            refresh={archiveState.refresh}
          >
            {() => null}
          </GovernPage>
        );
      return params.feed === undefined ? (
        <EngineGovernMail
          {...shared}
          kinds={card.kinds}
          onEdit={(feed) => open({ space, name: shared.spaceName, part, feed })}
        />
      ) : (
        <EngineGovernMailPlan {...shared} kinds={card.kinds} feed={params.feed} />
      );
    case "versions":
      return <Versions {...shared} />;
    case "status":
      return <Status {...shared} paused={card?.paused === true} archiveState={archiveState} />;
  }
}

/** Every part of running a Space, and the Spaces inside it, each run the same way. */
function Parts(props: {
  readonly target: KinWorkTarget;
  readonly name: string;
  readonly online: boolean;
  readonly paused: boolean | undefined;
  readonly inside: ReadonlyArray<KinEngineCard>;
  readonly refresh: () => void;
  readonly onPart: (part: GovernPart) => void;
  readonly onInside: (space: KinEngineCard) => void;
}) {
  const { paused, inside, onPart } = props;
  const gt = useGT();
  const chief = useEngineAskChief(props.target);
  return (
    <GovernPage title={gt`Manage ${{ name: props.name }}`} spaceName={null} refresh={props.refresh}>
      {() => (
        <>
          <ListSection>
            <ListRow
              icon="person.2"
              label={gt({ context: "tab, who can open a Space" })`People`}
              onPress={() => onPart("people")}
            />
            <ListRow
              icon="slider.horizontal.3"
              label={gt`Settings`}
              onPress={() => onPart("settings")}
            />
            <ListRow
              icon="bolt.circle"
              label={gt({ context: "tab, what a Space does by itself" })`Automations`}
              onPress={() => onPart("automations")}
            />
            <ListRow
              icon="envelope"
              label={gt({ context: "tab, mail that becomes records of a Space" })`From mail`}
              onPress={() => onPart("mail")}
            />
            <ListRow icon="clock" label={gt`Versions`} onPress={() => onPart("versions")} />
            <ListRow
              icon={paused === true ? "play" : "pause"}
              label={gt({ context: "tab, whether a Space is on, paused or archived" })`Status`}
              {...(paused === true
                ? { detail: gt({ context: "state, a Space nobody can change now" })`Paused` }
                : {})}
              onPress={() => onPart("status")}
            />
          </ListSection>
          <EngineRulesByChat name={props.name} draft={false} chief={chief} online={props.online} />
          {inside.length === 0 ? null : (
            <ListSection title={gt`Inside it`} footer={gt`Each is managed on its own.`}>
              {inside.map((one) => (
                <ListRow
                  key={one.space}
                  icon={engineIcon(one.icon)}
                  label={one.name}
                  onPress={() => props.onInside(one)}
                />
              ))}
            </ListSection>
          )}
        </>
      )}
    </GovernPage>
  );
}

interface PartProps {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly zone: string | null;
  readonly online: boolean;
}

function People(
  props: PartProps & Pick<ComponentProps<typeof EngineGovernPeople>, "parts" | "onPart">,
) {
  const gt = useGT();
  const state = useKinEnginePeople(props.target, props.space);
  return (
    <GovernPage
      title={gt({ context: "tab, who can open a Space" })`People`}
      spaceName={props.spaceName}
      refresh={state.refresh}
    >
      {(onProblem) => <EngineGovernPeople {...props} state={state} onProblem={onProblem} />}
    </GovernPage>
  );
}

function Automations(props: PartProps) {
  const gt = useGT();
  const state = useKinEngineAutomations(props.target, props.space);
  return (
    <GovernPage
      title={gt({ context: "tab, what a Space does by itself" })`Automations`}
      spaceName={props.spaceName}
      refresh={state.refresh}
    >
      {(onProblem) => <EngineGovernAutomations {...props} state={state} onProblem={onProblem} />}
    </GovernPage>
  );
}

function Versions(props: PartProps) {
  const gt = useGT();
  const state = useKinEngineVersions(props.target, props.space);
  return (
    <GovernPage title={gt`Versions`} spaceName={props.spaceName} refresh={state.refresh}>
      {(onProblem) => <EngineGovernVersions {...props} state={state} onProblem={onProblem} />}
    </GovernPage>
  );
}

function Status(
  props: PartProps & {
    readonly paused: boolean;
    readonly archiveState: ReturnType<typeof useKinEngineArchive>;
  },
) {
  const gt = useGT();
  const navigation = useNavigation();
  const peopleState = useKinEnginePeople(props.target, props.space);
  const notesState = useKinEngineNotes(props.target, props.space);
  return (
    <GovernPage
      title={gt({ context: "tab, whether a Space is on, paused or archived" })`Status`}
      spaceName={props.spaceName}
      refresh={() => {
        peopleState.refresh();
        notesState.refresh();
        props.archiveState.refresh();
      }}
    >
      {(onProblem) => (
        <EngineGovernStatus
          {...props}
          peopleState={peopleState}
          notesState={notesState}
          onArchived={() => navigation.goBack()}
          onProblem={onProblem}
        />
      )}
    </GovernPage>
  );
}
