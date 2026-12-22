import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SEARCH } from "@t3tools/client-runtime/avalon/avalonDocs";

import {
  avalonSectionNamed,
  avalonSectionNamedWords,
  avalonSectionOffNotice,
  avalonSectionOn,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { avalonTasksNarrowedTo } from "@t3tools/client-runtime/avalon/avalonTasksList";
import {
  AVALON_WORK_DEFAULT_FILTER,
  AVALON_WORK_LOAD_FAILED,
  avalonWorkHostClients,
  avalonWorkOffline,
  avalonWorkOnlyOwner,
  type AvalonWorkFilter,
  type AvalonWorkRef,
  type AvalonWorkViewId,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_CLIENTS_OLDER_HOST,
  AVALON_PROJECTS,
  avalonSeesClients,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import { avalonOwnerLevel, type AvalonPersonId, type AvalonShell } from "@t3tools/contracts";
import type { ReactNode } from "react";

import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { EmptyState } from "../../components/ui/EmptyState";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import { avalonBarOneAdd } from "./avalonBarAdds";
import { AvalonSpaceInlineContent } from "./AvalonSpaceInline";
import { AvalonTasksList, useAvalonTasksAdd } from "./AvalonTasksList";
import {
  AvalonClientsHome,
  AvalonProjectsHome,
  useAvalonUnlistedClients,
  useAvalonProjectsAdd,
} from "./AvalonWorkLists";
import { useAvalonTab } from "./components/AvalonTab";
import { AvalonWorkFrame, AvalonWorkMessage } from "./components/AvalonWorkPieces";
import { avalonClient, retryAvalonAccess } from "./state/avalonClient";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import { useAvalonShell } from "./state/useAvalonShell";
import {
  avalonWorkLiveAtom,
  useAvalonWork,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
} from "./state/useAvalonWork";

export type AvalonSpaceWorkHomeKind = "tasks" | "clients" | "projects";

export interface AvalonSpaceWorkHomeProps {
  readonly kit: AvalonSpaceKit;
  readonly kind: AvalonSpaceWorkHomeKind;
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
  /** Overrides Back when pushed outside `AvalonTabContext` (defaults to `navigation.goBack`). */
  readonly onBack?: (() => void) | undefined;
  /** Deep-link initial narrowing for Tasks (`party`, `project`, `person`, `view`) or Projects (`party`). */
  readonly party?: AvalonWorkRef | null | undefined;
  readonly project?: AvalonWorkRef | null | undefined;
  readonly person?: AvalonPersonId | null | undefined;
  readonly view?: AvalonWorkViewId | undefined;
  /** Leaves the list out: `header` and `footer` are the whole body, under the list's Add and Search. */
  readonly hideList?: boolean | undefined;
}

export function avalonSpaceWorkHomeTitle(input: {
  readonly kind: AvalonSpaceWorkHomeKind;
  readonly shell: AvalonShell | null | undefined;
  readonly view: Pick<AvalonSpaceKit["view"], "from" | "body">;
  readonly inline?: boolean | undefined;
  readonly title?: string | undefined;
}): string {
  if (input.title !== undefined) return input.title;
  if (!input.inline && input.view.from !== "starter" && input.view.body.name.trim() !== "")
    return input.view.body.name;
  return input.kind === "projects"
    ? AVALON_PROJECTS.title
    : avalonSectionNamed(input.shell, AVALON_WORK_HOME.places[input.kind]);
}

export function avalonSpaceTasksInitial(input: {
  readonly party?: AvalonWorkRef | null | undefined;
  readonly project?: AvalonWorkRef | null | undefined;
  readonly person?: AvalonPersonId | null | undefined;
  readonly view?: AvalonWorkViewId | undefined;
}): AvalonWorkFilter {
  if (input.party != null || input.project != null) {
    return avalonTasksNarrowedTo(
      { party: input.party ?? null, project: input.project ?? null },
      input.view,
    );
  }
  return {
    ...AVALON_WORK_DEFAULT_FILTER,
    ...(input.person == null ? {} : { owner: { _tag: "person" as const, personId: input.person } }),
    ...(input.view === undefined ? {} : { view: input.view }),
    groupBy: "me",
  };
}

/**
 * Full canonical Tasks, Clients, or Projects home rendered inside a Space.
 * A legacy home owns the bar and virtualized list; a slot shares its Space’s scroll and controls.
 */
export function AvalonSpaceWorkHome(props: AvalonSpaceWorkHomeProps) {
  return props.hideList && props.kind === "tasks" ? (
    <WorkHomeUnlisted {...props} />
  ) : (
    <WorkHomeListed {...props} />
  );
}

/** The list's bar without the list: nothing of it is read, so Search opens the company's search. */
function UnlistedClients(
  props: AvalonSpaceWorkHomeProps & {
    readonly list: Parameters<typeof useAvalonUnlistedClients>[0];
  },
) {
  const clients = useAvalonUnlistedClients(props.list);
  return <WorkHomeUnlisted {...props} clients={clients} />;
}

function WorkHomeUnlisted(
  props: AvalonSpaceWorkHomeProps & {
    readonly clients?: ReturnType<typeof useAvalonUnlistedClients>;
  },
) {
  const { kit, kind, clients } = props;
  const { target, view } = kit;
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const shell = useAvalonShell(target.environmentId);
  const newTask = useAvalonTasksAdd(target, avalonSpaceTasksInitial(props));
  const project = useAvalonProjectsAdd(target);
  const canSearch = useAtomValue(avalonClient.search.permissionAtom(target.environmentId));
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
    accessibilityLabel: AVALON_SEARCH.title,
    icon: "magnifyingglass" as const,
    onPress: () =>
      navigation.dispatch(
        StackActions.push("AvalonSearch", {
          environmentId: String(target.environmentId),
          orgId: String(target.orgId),
        }),
      ),
  };
  const bar = avalonBarOneAdd({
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
    <AvalonWorkFrame
      title={avalonSpaceWorkHomeTitle({ kind, shell, view, title: props.title })}
      {...(tab ? {} : { onBack: props.onBack ?? (() => navigation.goBack()) })}
      actions={bar.actions}
      menus={bar.menus}
      pull={{ refreshing: false, onRefresh: () => props.onRefresh?.() }}
    >
      {props.header}
      {props.footer}
    </AvalonWorkFrame>
  );
}

function WorkHomeListed(props: AvalonSpaceWorkHomeProps) {
  const { kit, kind } = props;
  const { target, view } = kit;
  const { environmentId, orgId } = target;
  const state = useAvalonWork(target);
  const ready = state._tag === "ready";
  const hostClients = avalonWorkHostClients(ready ? state.live.summary : null);
  const directory = useAvalonWorkDirectory(target, ready);
  const choices = useAvalonWorkChoices(target, ready && hostClients && kind === "tasks");
  const shell = useAvalonShell(environmentId);
  const clientsOn = avalonSectionOn(shell, "clients");
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  const ownerLevel = avalonOwnerLevel(me?.access);
  const opensClients = avalonSeesClients(me);
  const title = avalonSpaceWorkHomeTitle({
    kind,
    shell,
    view,
    title: props.title,
    inline: props.inline,
  });
  const Message = props.inline ? AvalonSpaceInlineContent : AvalonWorkMessage;
  const retry = () => {
    retryAvalonAccess(environmentId);
    appAtomRegistry.refresh(avalonWorkLiveAtom(target));
    props.onRefresh?.();
  };
  const messageProps = {
    title,
    menus: props.menus,
    onBack: props.onBack,
    header: props.header,
    footer: props.footer,
  };

  const sectionOff = kind === "tasks" ? null : avalonSectionOffNotice(shell, "clients", ownerLevel);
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
        <EmptyState variant="plain" {...AVALON_CLIENTS_OLDER_HOST} />
      </Message>
    );
  }
  if (kind === "clients" && me !== null && !opensClients) {
    return (
      <Message {...messageProps}>
        <EmptyState
          variant="plain"
          {...avalonSectionNamedWords(shell, avalonWorkOnlyOwner("clients"))}
        />
      </Message>
    );
  }

  if (state._tag === "ready") {
    const shared = { ...target, live: state.live, stale: state.stale, directory };
    if (kind === "tasks") {
      const initial = avalonSpaceTasksInitial(props);
      return (
        <AvalonTasksList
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
          <AvalonClientsHome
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
        <AvalonProjectsHome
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
        <EmptyState
          variant="plain"
          {...avalonSectionNamedWords(shell, avalonWorkOnlyOwner(place))}
        />
      ) : state._tag === "offline" ? (
        <EmptyState variant="plain" {...avalonSectionNamedWords(shell, avalonWorkOffline(place))} />
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed title={AVALON_WORK_LOAD_FAILED} cause={null} onRetry={retry} />
      ) : (
        <AvalonLoading
          label={kit.m(AVALON_READ_COPY.loading)}
          onRetry={retry}
          skeleton={<AvalonWorkRowSkeletons />}
        />
      )}
    </Message>
  );
}
