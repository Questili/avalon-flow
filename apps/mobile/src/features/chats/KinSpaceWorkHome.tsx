import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { kinAccessMeAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { KIN_READ_COPY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_SEARCH } from "@t3tools/client-runtime/kin/kinDocs";

import {
  kinSectionNamed,
  kinSectionNamedWords,
  kinSectionOffNotice,
  kinSectionOn,
} from "@t3tools/client-runtime/kin/kinShell";
import { kinTasksNarrowedTo } from "@t3tools/client-runtime/kin/kinTasksList";
import {
  KIN_WORK_DEFAULT_FILTER,
  KIN_WORK_LOAD_FAILED,
  kinWorkHostClients,
  kinWorkOffline,
  kinWorkOnlyOwner,
  type KinWorkFilter,
  type KinWorkRef,
  type KinWorkViewId,
} from "@t3tools/client-runtime/kin/kinWork";
import {
  KIN_CLIENTS_OLDER_HOST,
  KIN_PROJECTS,
  kinSeesClients,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";
import { kinOwnerLevel, type KinPersonId, type KinShell } from "@t3tools/contracts";
import type { ReactNode } from "react";

import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { EmptyState } from "../../components/ui/EmptyState";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinLoading } from "./components/KinScreenState";
import { KinWorkRowSkeletons } from "./components/KinSkeletons";
import { kinBarOneAdd } from "./kinBarAdds";
import { KinSpaceInlineContent } from "./KinSpaceInline";
import { KinTasksList, useKinTasksAdd } from "./KinTasksList";
import {
  KinClientsHome,
  KinProjectsHome,
  useKinUnlistedClients,
  useKinProjectsAdd,
} from "./KinWorkLists";
import { useKinTab } from "./components/KinTab";
import { KinWorkFrame, KinWorkMessage } from "./components/KinWorkPieces";
import { kinClient, retryKinAccess } from "./state/kinClient";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { useKinShell } from "./state/useKinShell";
import {
  kinWorkLiveAtom,
  useKinWork,
  useKinWorkChoices,
  useKinWorkDirectory,
} from "./state/useKinWork";

export type KinSpaceWorkHomeKind = "tasks" | "clients" | "projects";

export interface KinSpaceWorkHomeProps {
  readonly kit: KinSpaceKit;
  readonly kind: KinSpaceWorkHomeKind;
  readonly inline?: boolean;
  /** Overrides the AppBar title (e.g. `tab?.title ?? page?.title ?? view.body.name`). */
  readonly title?: string | undefined;
  /** Space layout menu(s), merged into the single AppBar without duplicating overflow menus. */
  readonly menus?: readonly AppBarMenu[] | undefined;
  /** Rendered inside the list's scroll header (tab header, receipts, Space blocks before the home slot). */
  readonly header?: ReactNode | undefined;
  /** Rendered inside the list's scroll footer (Space blocks after the home slot). */
  readonly footer?: ReactNode | undefined;
  /** Called alongside the list's own refresh on pull-to-refresh or bar refresh. */
  readonly onRefresh?: (() => void) | undefined;
  /** Overrides Back when pushed outside `KinTabContext` (defaults to `navigation.goBack`). */
  readonly onBack?: (() => void) | undefined;
  /** Deep-link initial narrowing for Tasks (`party`, `project`, `person`, `view`) or Projects (`party`). */
  readonly party?: KinWorkRef | null | undefined;
  readonly project?: KinWorkRef | null | undefined;
  readonly person?: KinPersonId | null | undefined;
  readonly view?: KinWorkViewId | undefined;
  /** Leaves the list out: `header` and `footer` are the whole body, under the list's Add and Search. */
  readonly hideList?: boolean | undefined;
}

export function kinSpaceWorkHomeTitle(input: {
  readonly kind: KinSpaceWorkHomeKind;
  readonly shell: KinShell | null | undefined;
  readonly view: Pick<KinSpaceKit["view"], "from" | "body">;
  readonly inline?: boolean | undefined;
  readonly title?: string | undefined;
}): string {
  if (input.title !== undefined) return input.title;
  if (!input.inline && input.view.from !== "starter" && input.view.body.name.trim() !== "")
    return input.view.body.name;
  return input.kind === "projects"
    ? KIN_PROJECTS.title
    : kinSectionNamed(input.shell, KIN_WORK_HOME.places[input.kind]);
}

export function kinSpaceTasksInitial(input: {
  readonly party?: KinWorkRef | null | undefined;
  readonly project?: KinWorkRef | null | undefined;
  readonly person?: KinPersonId | null | undefined;
  readonly view?: KinWorkViewId | undefined;
}): KinWorkFilter {
  if (input.party != null || input.project != null) {
    return kinTasksNarrowedTo(
      { party: input.party ?? null, project: input.project ?? null },
      input.view,
    );
  }
  return {
    ...KIN_WORK_DEFAULT_FILTER,
    ...(input.person == null ? {} : { owner: { _tag: "person" as const, personId: input.person } }),
    ...(input.view === undefined ? {} : { view: input.view }),
    groupBy: "me",
  };
}

/**
 * Full canonical Tasks, Clients, or Projects home rendered inside a Space.
 * A legacy home owns the bar and virtualized list; a slot shares its Space’s scroll and controls.
 */
export function KinSpaceWorkHome(props: KinSpaceWorkHomeProps) {
  return props.hideList && props.kind === "tasks" ? (
    <WorkHomeUnlisted {...props} />
  ) : (
    <WorkHomeListed {...props} />
  );
}

/** The list's bar without the list: nothing of it is read, so Search opens the company's search. */
function UnlistedClients(
  props: KinSpaceWorkHomeProps & { readonly list: Parameters<typeof useKinUnlistedClients>[0] },
) {
  const clients = useKinUnlistedClients(props.list);
  return <WorkHomeUnlisted {...props} clients={clients} />;
}

function WorkHomeUnlisted(
  props: KinSpaceWorkHomeProps & { readonly clients?: ReturnType<typeof useKinUnlistedClients> },
) {
  const { kit, kind, clients } = props;
  const { target, view } = kit;
  const navigation = useNavigation();
  const tab = useKinTab();
  const shell = useKinShell(target.environmentId);
  const newTask = useKinTasksAdd(target, kinSpaceTasksInitial(props));
  const project = useKinProjectsAdd(target);
  const canSearch = useAtomValue(kinClient.search.permissionAtom(target.environmentId));
  const asAction = (
    add: {
      readonly label: string;
      readonly same?: string | undefined;
      readonly onPress: () => void;
    } | null,
  ) =>
    add && {
      accessibilityLabel: add.label,
      ...(add.same === undefined ? {} : { same: add.same }),
      icon: "plus" as const,
      primary: true,
      onPress: add.onPress,
    };
  const add = kind === "tasks" ? newTask : asAction(clients ? clients.add : project);
  const addMenu = clients?.addMenu;
  const search = {
    accessibilityLabel: KIN_SEARCH.title,
    icon: "magnifyingglass" as const,
    onPress: () =>
      navigation.dispatch(
        StackActions.push("KinSearch", {
          environmentId: String(target.environmentId),
          orgId: String(target.orgId),
        }),
      ),
  };
  const bar = kinBarOneAdd({
    actions: [
      ...(canSearch ? [search] : []),
      ...(clients?.bring ? [clients.bring] : []),
      ...(clients?.share ? [clients.share] : []),
      ...(add ? [add] : []),
    ],
    menus: [...(addMenu ? [addMenu] : []), ...(props.menus ?? [])].filter(
      (menu) => menu.items.length > 0,
    ),
  });
  return (
    <KinWorkFrame
      title={kinSpaceWorkHomeTitle({ kind, shell, view, title: props.title })}
      {...(tab ? {} : { onBack: props.onBack ?? (() => navigation.goBack()) })}
      actions={bar.actions}
      menus={bar.menus}
      pull={{ refreshing: false, onRefresh: () => props.onRefresh?.() }}
    >
      {props.header}
      {props.footer}
    </KinWorkFrame>
  );
}

function WorkHomeListed(props: KinSpaceWorkHomeProps) {
  const { kit, kind } = props;
  const { target, view } = kit;
  const { environmentId, orgId } = target;
  const state = useKinWork(target);
  const ready = state._tag === "ready";
  const hostClients = kinWorkHostClients(ready ? state.live.summary : null);
  const directory = useKinWorkDirectory(target, ready);
  const choices = useKinWorkChoices(target, ready && hostClients && kind === "tasks");
  const shell = useKinShell(environmentId);
  const clientsOn = kinSectionOn(shell, "clients");
  const me = useAtomValue(kinAccessMeAtom(connectionAtomRuntime, environmentId));
  const ownerLevel = kinOwnerLevel(me?.access);
  const opensClients = kinSeesClients(me);
  const title = kinSpaceWorkHomeTitle({
    kind,
    shell,
    view,
    title: props.title,
    inline: props.inline,
  });
  const Message = props.inline ? KinSpaceInlineContent : KinWorkMessage;
  const retry = () => {
    retryKinAccess(environmentId);
    appAtomRegistry.refresh(kinWorkLiveAtom(target));
    props.onRefresh?.();
  };
  const messageProps = {
    title,
    menus: props.menus,
    onBack: props.onBack,
    header: props.header,
    footer: props.footer,
  };

  const sectionOff = kind === "tasks" ? null : kinSectionOffNotice(shell, "clients", ownerLevel);
  if (
    props.inline &&
    (state._tag === "refused" ||
      sectionOff !== null ||
      (kind === "clients" && me !== null && !opensClients))
  )
    return null;
  if (sectionOff !== null) {
    return (
      <Message {...messageProps}>
        <EmptyState variant="plain" {...sectionOff} />
      </Message>
    );
  }
  if (ready && kind !== "tasks" && !hostClients) {
    return (
      <Message {...messageProps}>
        <EmptyState variant="plain" {...KIN_CLIENTS_OLDER_HOST} />
      </Message>
    );
  }
  if (kind === "clients" && me !== null && !opensClients) {
    return (
      <Message {...messageProps}>
        <EmptyState variant="plain" {...kinSectionNamedWords(shell, kinWorkOnlyOwner("clients"))} />
      </Message>
    );
  }

  if (state._tag === "ready") {
    const shared = { ...target, live: state.live, stale: state.stale, directory };
    if (kind === "tasks") {
      const initial = kinSpaceTasksInitial(props);
      return (
        <KinTasksList
          key={JSON.stringify([environmentId, orgId, initial])}
          {...shared}
          title={title}
          choices={hostClients && clientsOn ? choices : null}
          onBack={props.onBack}
          space={{
            inline: props.inline,
            header: props.header,
            footer: props.footer,
            menus: props.menus,
            onRefresh: props.onRefresh,
          }}
          initial={initial}
        />
      );
    }
    if (me !== null || (state.stale && !props.inline)) {
      if (props.hideList)
        return kind === "clients" ? (
          <UnlistedClients key={me?.personId ?? "pending"} {...props} list={shared} />
        ) : (
          <WorkHomeUnlisted {...props} />
        );
      if (kind === "clients") {
        return (
          <KinClientsHome
            key={me?.personId ?? "pending"}
            {...shared}
            title={title}
            inline={props.inline}
            extraMenus={props.menus}
            listHeader={props.header}
            listFooter={props.footer}
            onRefresh={props.onRefresh}
            onBack={props.onBack}
          />
        );
      }
      return (
        <KinProjectsHome
          key={opensClients ? "clients" : "member"}
          {...shared}
          title={title}
          party={opensClients ? (props.party ?? null) : null}
          projectOnly={!opensClients}
          inline={props.inline}
          extraMenus={props.menus}
          listHeader={props.header}
          listFooter={props.footer}
          onRefresh={props.onRefresh}
          onBack={props.onBack}
        />
      );
    }
  }

  const place = kind === "tasks" ? "tasks" : "clients";
  return (
    <Message {...messageProps}>
      {state._tag === "refused" ? (
        <EmptyState variant="plain" {...kinSectionNamedWords(shell, kinWorkOnlyOwner(place))} />
      ) : state._tag === "offline" ? (
        <EmptyState variant="plain" {...kinSectionNamedWords(shell, kinWorkOffline(place))} />
      ) : state._tag === "failed" ? (
        <KinLoadFailed title={KIN_WORK_LOAD_FAILED} cause={null} onRetry={retry} />
      ) : (
        <KinLoading
          label={kit.m(KIN_READ_COPY.loading)}
          onRetry={retry}
          skeleton={<KinWorkRowSkeletons />}
        />
      )}
    </Message>
  );
}
