import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonSpaceOrigin } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonPaidMyself } from "@t3tools/client-runtime/avalon/engine/forms";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import { AVALON_ENGINE_SYNC_COPY } from "@t3tools/client-runtime/avalon/engine/syncCopy";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonManageAutomations,
  avalonManageHeld,
  avalonManagePeople,
  avalonManageVersion,
} from "@t3tools/client-runtime/avalon/engine/manageCounts";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import { part, plural, useGT, useMessages } from "gt-react-native";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListSection } from "../../../../components/ui/ListSection";
import {
  AVALON_FACES_SHOWN,
  AvalonBadgeRow,
  AvalonFaces,
} from "../../components/AvalonManageMarks";
import { AvalonBadge } from "../../components/AvalonMarks";
import { AvalonWorkFrame } from "../../components/AvalonWorkPieces";
import { targetOf } from "../../components/AvalonFormShell";
import { useAvalonHostAt } from "../../state/useAvalonHost";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineIcon } from "../engineIcon";
import { EngineRulesByChat } from "../EngineRulesByChat";
import { useEngineAskChief } from "../useEngineBuild";
import { EngineWaiting } from "../EngineWaiting";
import { useAvalonEnginePage, useAvalonEngineSpaces } from "../useAvalonEngine";
import { EngineArchivedBody } from "./EngineArchived";
import { EngineGovernApp } from "./EngineGovernApp";
import { EngineGovernAppPlan } from "./EngineGovernAppPlan";
import { EngineGovernAutomations } from "./EngineGovernAutomations";
import { EngineGovernMail } from "./EngineGovernMail";
import { EngineGovernMailPlan } from "./EngineGovernMailPlan";
import { GovernPage } from "./EngineGovernParts";
import { EngineGovernPeople } from "./EngineGovernPeople";
import { EngineGovernSettings } from "./EngineGovernSettings";
import { EngineGovernStatement } from "./EngineGovernStatement";
import { EngineGovernStatus } from "./EngineGovernStatus";
import { EngineGovernVersions } from "./EngineGovernVersions";
import { governManageSurface, parseGovernPart, type GovernPart } from "./governState";
import {
  useAvalonEngineArchive,
  useAvalonEngineAutomations,
  useAvalonEngineFeeds,
  useAvalonEngineNotes,
  useAvalonEngineOwner,
  useAvalonEnginePeople,
  useAvalonEngineVersions,
} from "./useAvalonEngineGovern";

export type AvalonEngineManageParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly name?: string;
  /** The part to open. Without one, all of them are listed. */
  readonly part?: GovernPart;
  /** In `settings`: the icons are open already. */
  readonly pickIcon?: boolean;
  /** In `mail`: the sender whose mail is being set up, or `new`. Of their own, also `statement`. */
  readonly feed?: string;
  /** In `app`: what an app fills that is being set up, or `new`. */
  readonly sync?: string;
  /** In `mail`: their own mailbox, for what they paid themselves. Not an owner's alone. */
  readonly own?: boolean;
  /** With `own`: how many lines of a statement were just added. */
  readonly added?: number | undefined;
};

/** Running a Space: every part of it as a list, or one of them. Owners only. */
export function AvalonEngineManageScreen({ route }: StaticScreenProps<AvalonEngineManageParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <AvalonWorkFrame title={m(AVALON_SPACE_COPY.gone)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(AVALON_SPACE_COPY.gone)}
          detail={m(AVALON_SPACE_COPY.goneDetail)}
        />
      </AvalonWorkFrame>
    );
  if (route.params.own === true)
    return <OwnMail target={target} params={route.params} onNoAccess={() => navigation.goBack()} />;
  return <OwnerGate target={target} params={route.params} onNoAccess={() => navigation.goBack()} />;
}

interface ManageProps {
  readonly target: AvalonWorkTarget;
  readonly params: AvalonEngineManageParams;
}

function OwnerGate(props: ManageProps & { readonly onNoAccess: () => void }) {
  const gt = useGT();
  if (!useAvalonEngineOwner(props.target.environmentId))
    return (
      <AvalonWorkFrame title={props.params.name ?? gt`Manage this Space`} onBack={props.onNoAccess}>
        <EmptyState
          variant="plain"
          title={gt`Only owners can do this`}
          detail={gt`Ask an owner to change it.`}
        />
      </AvalonWorkFrame>
    );
  return <Manage {...props} />;
}

/** What someone paid themselves, from their own mail: for anyone the Space lets add it. */
function OwnMail({
  target,
  params,
  onNoAccess,
}: ManageProps & { readonly onNoAccess: () => void }) {
  const m = useMessages();
  const { space } = params;
  const navigation = useNavigation();
  const spaces = useAvalonEngineSpaces(target);
  const page = useAvalonEnginePage(target, { space });
  const mine = page._tag === "ready" ? avalonPaidMyself(page.value, m) : null;
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  if (spaces._tag !== "ready")
    return (
      <EngineWaiting
        state={spaces}
        title={m(AVALON_ENGINE_MAIL_COPY.whatIPaid)}
        onRetry={spaces.refresh}
      />
    );
  const card = spaces.value.spaces.find((one) => one.space === space);
  if (card?.ownMail === undefined)
    return (
      <AvalonWorkFrame title={m(AVALON_ENGINE_MAIL_COPY.whatIPaid)} onBack={onNoAccess}>
        <EmptyState
          variant="plain"
          title={m(AVALON_SPACE_COPY.gone)}
          detail={m(AVALON_SPACE_COPY.goneDetail)}
        />
      </AvalonWorkFrame>
    );
  const shared = { target, space, spaceName: card.name, online, kinds: card.kinds };
  if (params.feed === "statement") return <EngineGovernStatement {...shared} />;
  return params.feed === undefined ? (
    <EngineGovernMail
      {...shared}
      own
      added={params.added}
      onAddOne={
        mine === null || page._tag !== "ready"
          ? undefined
          : () =>
              navigation.navigate("AvalonEngineForm", {
                ...target,
                space,
                doable: mine,
                row: null,
                today: page.value.today,
                says: m(AVALON_ENGINE_MAIL_COPY.owedToYou),
              })
      }
      onEdit={(feed) => {
        navigation.setParams({ added: undefined });
        navigation.dispatch(
          StackActions.push("AvalonEngineManage", {
            ...target,
            space,
            name: card.name,
            part: "mail",
            own: true,
            feed,
          }),
        );
      }}
    />
  ) : (
    <EngineGovernMailPlan {...shared} ownMail={card.ownMail} feed={params.feed} />
  );
}

function Manage({ target, params }: ManageProps) {
  const gt = useGT();
  const { space } = params;
  const navigation = useNavigation();
  const spaces = useAvalonEngineSpaces(target);
  const archiveState = useAvalonEngineArchive(target);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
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
    online,
  };
  const open = (next: Omit<AvalonEngineManageParams, keyof AvalonWorkTarget>) =>
    navigation.dispatch(StackActions.push("AvalonEngineManage", { ...target, ...next }));
  const inside = all.filter((one) => one.inside?.space === space);
  const chosen = parseGovernPart(params.part);
  switch (chosen) {
    case null:
      return (
        <Parts
          target={target}
          space={space}
          online={online}
          name={shared.spaceName}
          readyMade={card?.readyMade}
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
          onPart={(one) => open({ space: one.space, name: one.name, part: chosen })}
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
    case "app":
      return params.sync === undefined ? (
        <EngineGovernApp
          {...shared}
          gathers={card?.kinds.length === 0}
          parts={inside}
          onPart={(one) => open({ space: one.space, name: one.name, part: chosen })}
          onEdit={(sync) => open({ space, name: shared.spaceName, part: chosen, sync })}
        />
      ) : (
        <EngineGovernAppPlan {...shared} sync={params.sync} />
      );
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
          parts={inside}
          onPart={(one) => open({ space: one.space, name: one.name, part: chosen })}
          onEdit={(feed) => open({ space, name: shared.spaceName, part: chosen, feed })}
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
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly name: string;
  readonly online: boolean;
  readonly readyMade: boolean | undefined;
  readonly paused: boolean | undefined;
  readonly inside: ReadonlyArray<AvalonEngineCard>;
  readonly refresh: () => Promise<unknown>;
  readonly onPart: (part: GovernPart) => void;
  readonly onInside: (space: AvalonEngineCard) => void;
}) {
  const { paused, inside, onPart } = props;
  const gt = useGT();
  const chief = useEngineAskChief(props.target);
  const m = useMessages();
  const { people, refresh: rereadPeople } = useAvalonEnginePeople(props.target, props.space);
  const { automations, refresh: rereadAutomations } = useAvalonEngineAutomations(
    props.target,
    props.space,
  );
  const { feeds, refresh: rereadFeeds } = useAvalonEngineFeeds(props.target, props.space);
  const { versions, refresh: rereadVersions } = useAvalonEngineVersions(props.target, props.space);
  const refresh = () =>
    Promise.all([
      props.refresh(),
      rereadPeople(),
      rereadAutomations(),
      rereadFeeds(),
      rereadVersions(),
    ]);
  // A badge is extra: one that couldn't be read is left out, and its page says why.
  const who = people._tag === "ready" ? avalonManagePeople(people.value) : null;
  const does =
    automations._tag === "ready" ? avalonManageAutomations(automations.value.triggers) : null;
  const held = feeds._tag === "ready" ? avalonManageHeld(feeds.value.feeds) : 0;
  const live = versions._tag === "ready" ? avalonManageVersion(versions.value.versions) : null;
  return (
    <GovernPage title={gt`Manage ${{ name: props.name }}`} spaceName={null} refresh={refresh}>
      {() => (
        <>
          <ListSection title={avalonSpaceOrigin(m, props.readyMade)}>
            <AvalonBadgeRow
              icon="person.2"
              label={gt({ context: "tab, who can open a Space" })`People`}
              said={
                who === null
                  ? null
                  : who.everyone
                    ? gt({ context: "who can open a Space" })`Everyone`
                    : gt`${plural(
                        { count: who.people.length },
                        {
                          one: part`${{ count: who.people.length }} person`,
                          other: part`${{ count: who.people.length }} people`,
                        },
                      )}`
              }
              badge={who === null ? null : <PeopleBadge {...who} />}
              onPress={() => onPart("people")}
            />
            <ListRow
              icon="slider.horizontal.3"
              label={gt`Settings`}
              onPress={() => onPart("settings")}
            />
            <AvalonBadgeRow
              icon="bolt.circle"
              label={gt({ context: "tab, what a Space does by itself" })`Automations`}
              {...(does === null || does.on === 0
                ? {}
                : {
                    said: gt({ context: "how many automations are on" })`${{ count: does.on }} on`,
                    tone: does.stuck ? ("warning" as const) : ("ok" as const),
                  })}
              onPress={() => onPart("automations")}
            />
            <ListRow
              icon="cable.connector"
              label={m(AVALON_ENGINE_SYNC_COPY.tab)}
              onPress={() => onPart("app")}
            />
            <AvalonBadgeRow
              icon="envelope"
              label={gt({ context: "tab, mail that becomes records of a Space" })`From mail`}
              {...(held === 0
                ? {}
                : {
                    said: gt`${plural(
                      { held },
                      {
                        one: part`${{ held }} needs a look`,
                        other: part`${{ held }} need a look`,
                      },
                    )}`,
                    tone: "warning" as const,
                  })}
              onPress={() => onPart("mail")}
            />
            <AvalonBadgeRow
              icon="clock"
              label={gt`Versions`}
              {...(live === null
                ? {}
                : {
                    said: gt({
                      context: "the version of a Space that is live, short",
                    })`v${{ version: live }}`,
                  })}
              onPress={() => onPart("versions")}
            />
            <AvalonBadgeRow
              icon={paused === true ? "play" : "pause"}
              label={gt({ context: "tab, whether a Space is on, paused or archived" })`Status`}
              {...(paused === undefined
                ? {}
                : paused
                  ? {
                      said: gt({ context: "state, a Space nobody can change now" })`Paused`,
                      tone: "warning" as const,
                    }
                  : {
                      said: gt({ context: "state, a Space people can use" })`On`,
                      tone: "ok" as const,
                    })}
              onPress={() => onPart("status")}
            />
          </ListSection>
          <EngineRulesByChat
            target={props.target}
            name={props.name}
            draft={false}
            chief={chief}
            online={props.online}
          />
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

function PeopleBadge(props: ReturnType<typeof avalonManagePeople>) {
  const gt = useGT();
  const more = props.people.length - AVALON_FACES_SHOWN;
  return (
    <View className="flex-row items-center gap-1.5">
      <AvalonFaces people={props.people} />
      {props.everyone ? (
        <AvalonBadge label={gt({ context: "who can open a Space" })`Everyone`} />
      ) : more > 0 ? (
        <AvalonBadge label={`+${more}`} />
      ) : null}
    </View>
  );
}

interface PartProps {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly online: boolean;
}

function People(
  props: PartProps & Pick<ComponentProps<typeof EngineGovernPeople>, "parts" | "onPart">,
) {
  const gt = useGT();
  const state = useAvalonEnginePeople(props.target, props.space);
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
  const state = useAvalonEngineAutomations(props.target, props.space);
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
  const state = useAvalonEngineVersions(props.target, props.space);
  return (
    <GovernPage title={gt`Versions`} spaceName={props.spaceName} refresh={state.refresh}>
      {(onAnswer) => <EngineGovernVersions {...props} state={state} onAnswer={onAnswer} />}
    </GovernPage>
  );
}

function Status(
  props: PartProps & {
    readonly paused: boolean;
    readonly archiveState: ReturnType<typeof useAvalonEngineArchive>;
  },
) {
  const gt = useGT();
  const navigation = useNavigation();
  const peopleState = useAvalonEnginePeople(props.target, props.space);
  const notesState = useAvalonEngineNotes(props.target, props.space);
  return (
    <GovernPage
      title={gt({ context: "tab, whether a Space is on, paused or archived" })`Status`}
      spaceName={props.spaceName}
      refresh={() =>
        Promise.all([peopleState.refresh(), notesState.refresh(), props.archiveState.refresh()])
      }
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
