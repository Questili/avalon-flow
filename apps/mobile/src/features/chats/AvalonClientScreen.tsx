import { useGT, useMessages } from "gt-react-native";
import { AVALON_RETRY, avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_PROMISES,
  type AvalonPromiseView,
} from "@t3tools/client-runtime/avalon/avalonPromises";
import { avalonWorkHostEdits } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonWorkAction } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_CLIENTS as AVALON_CLIENTS_WORDS,
  AVALON_CLIENT_FAILED,
  AVALON_CLIENT_REFUSED,
  AVALON_CLIENT_GONE,
  AVALON_PROJECTS,
  AVALON_PROJECT_SHOWN,
  AVALON_CLIENT_PAGE,
  AVALON_CLIENT_PROJECTS_SHOWN,
  avalonClientHasDetails,
  avalonClientMainContact,
  avalonClientNextList,
  avalonClientOwes,
  avalonClientPageView,
  avalonWorkTimeline,
  type AvalonContactView,
  type AvalonOwedView,
  type AvalonTouchView,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import {
  AVALON_WORK_FORM_COPY,
  avalonWorkSend,
  type AvalonWorkFormProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonPartyPage,
  type AvalonRecord,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Chip } from "../../components/ui/Chip";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { avalonHostNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonDetailSkeleton } from "./components/AvalonSkeletons";
import { avalonTaskFeedback, avalonTaskShown } from "./state/avalonTaskFeedback";
import { AvalonTasksUndoToast } from "./components/AvalonTasksUndoToast";
import {
  AvalonFoldSection,
  AvalonMissingLink,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkPrivateMark,
  AvalonWorkProblemNotice,
  AvalonWorkStaleNotice,
  AvalonWorkTaskRow,
  AvalonWorkTimelineLines,
  AvalonWorkToggleRow,
} from "./components/AvalonWorkPieces";
import { AvalonClientDeals } from "./AvalonDealsList";
import {
  useAvalonSectionNamed,
  useAvalonSectionOn,
  useAvalonSectionWords,
  useAvalonShell,
} from "./state/useAvalonShell";
import {
  avalonSectionNamed,
  avalonSectionNamedWords,
  avalonSectionOffLine,
  avalonSectionOn,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { AvalonWorkNamedRow } from "./AvalonWorkLists";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import { useAvalonIsOwnerLevel, useAvalonPlaceReach } from "./state/avalonChatOnly";
import { AvalonPlaceLists, AvalonPlaceOwedRow } from "./AvalonPlaceLists";
import { AvalonFileList } from "./components/AvalonFileList";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected } from "./state/useAvalonHost";
import { useAvalonCompanyCountry } from "./state/useAvalonMoney";
import {
  useAvalonClientPage,
  useAvalonWork,
  avalonWorkAnswersOf,
  useAvalonWorkChanges,
  useAvalonWorkDirectory,
  useAvalonWorkHistory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { AvalonAsideNote } from "./AvalonAttention";
import { useAvalonOpenPlace, useAvalonOpenPlaceList } from "./state/avalonHomeTab";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { AvalonRecordFields } from "./AvalonRecordFields";
import { avalonBarOneAdd } from "./avalonBarAdds";
import { useAvalonSpaceHeading, type AvalonSpaceKit } from "./state/avalonSpaceKit";
import { AvalonSpaceInlineMenus } from "./AvalonSpaceInline";
import { useAvalonTaskRowChat } from "./components/AvalonTaskDiscuss";
import { useAvalonProspectsShown } from "./state/useAvalonSpaces";

export type AvalonClientParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The client's short handle, such as `C-3`. */
  readonly party: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

/** One client or vendor: what is owed each way, who to reach, and how it got here. */
export function AvalonClientScreen({ route }: StaticScreenProps<AvalonClientParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.party));
  const AVALON_CLIENTS = useAvalonSectionWords(environmentId, AVALON_CLIENTS_WORDS);
  const named = useAvalonSectionNamed(environmentId);
  if (environmentId === null || orgId === null || key === null) {
    return (
      <AvalonWorkFrame title={AVALON_CLIENTS.title} onBack={() => navigation.goBack()}>
        <AvalonMissingLink
          title={named("This link doesn't name a client")}
          kind="client"
          environmentId={environmentId}
          orgId={orgId}
        />
      </AvalonWorkFrame>
    );
  }
  return <AvalonClientGate key={key} environmentId={environmentId} orgId={orgId} clientKey={key} />;
}

/** Canonical governed client panel embedded inside a Space record page. */
export function AvalonClientInline(props: ClientTarget) {
  return (
    <AvalonClientGate
      key={`${props.environmentId}:${props.orgId}:${props.clientKey}`}
      environmentId={props.environmentId}
      orgId={props.orgId}
      clientKey={props.clientKey}
      tools={props.tools}
      inline
    />
  );
}

type ClientTarget = AvalonWorkTarget & {
  readonly clientKey: AvalonRecordKey;
  readonly inline?: boolean | undefined;
  readonly tools?: AvalonSpaceKit["clientTools"];
};

function AvalonClientGate(props: ClientTarget) {
  const navigation = useNavigation();
  const AVALON_CLIENTS = useAvalonSectionWords(props.environmentId, AVALON_CLIENTS_WORDS);
  const shell = useAvalonShell(props.environmentId);
  const allowed = useAtomValue(avalonClient.workRead.permissionAtom(props.environmentId));
  // A teammate who follows a link asks the host nothing.
  if (!allowed) {
    if (props.inline) return null;
    return (
      <AvalonWorkFrame title={AVALON_CLIENTS.title} onBack={() => navigation.goBack()}>
        <EmptyState variant="plain" {...avalonSectionNamedWords(shell, AVALON_CLIENT_REFUSED)} />
      </AvalonWorkFrame>
    );
  }
  return <AvalonClientStates {...props} />;
}

function AvalonClientStates(props: ClientTarget) {
  const m = useMessages();
  const navigation = useNavigation();
  const AVALON_CLIENTS = useAvalonSectionWords(props.environmentId, AVALON_CLIENTS_WORDS);
  const shell = useAvalonShell(props.environmentId);
  const { state, refresh } = useAvalonClientPage(props, props.clientKey);
  if (state._tag === "ready") {
    return (
      <AvalonClientBody {...props} page={state.value} stale={state.stale} onRefresh={refresh} />
    );
  }
  const loadingView = (
    <AvalonLoading
      label={avalonSectionNamed(shell, "Loading client")}
      onRetry={refresh}
      skeleton={<AvalonDetailSkeleton />}
    />
  );
  const failedView = (
    <EmptyState
      variant="plain"
      {...avalonSectionNamedWords(shell, AVALON_CLIENT_FAILED)}
      action={<Button tone="secondary" label={m(AVALON_RETRY)} onPress={refresh} />}
    />
  );
  if (props.inline) {
    if (state._tag === "gone" || state._tag === "refused") return null;
    return state._tag === "loading" ? loadingView : failedView;
  }
  return (
    <AvalonWorkFrame title={AVALON_CLIENTS.title} onBack={() => navigation.goBack()}>
      {state._tag === "loading" ? (
        loadingView
      ) : state._tag === "gone" ? (
        <EmptyState variant="plain" {...avalonSectionNamedWords(shell, AVALON_CLIENT_GONE)} />
      ) : state._tag === "refused" ? (
        <EmptyState variant="plain" {...avalonSectionNamedWords(shell, AVALON_CLIENT_REFUSED)} />
      ) : (
        failedView
      )}
    </AvalonWorkFrame>
  );
}

function AvalonClientBody(
  props: ClientTarget & {
    readonly page: AvalonPartyPage;
    readonly stale: boolean;
    readonly onRefresh: () => void;
  },
) {
  const headingInBar = useAvalonSpaceHeading(props.page.party.key);
  const m = useMessages();
  const gt = useGT();
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const { environmentId, orgId, page } = props;
  const target = { environmentId, orgId };
  const rowChat = useAvalonTaskRowChat(environmentId, orgId);
  const openPlace = useAvalonOpenPlace(target);
  const openList = useAvalonOpenPlaceList(target);
  const work = useAvalonWork(target);
  const directory = useAvalonWorkDirectory(target, true);
  const { names } = directory;
  const { state: changed, changes } = useAvalonWorkChanges(target);
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const country = useAvalonCompanyCountry(target);
  const canAddTask = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const AVALON_CLIENTS = useAvalonSectionWords(environmentId, AVALON_CLIENTS_WORDS);
  const prospects = useAvalonProspectsShown(target);
  const shell = useAvalonShell(environmentId);
  // A client opened by its link while Clients is off says so; Invoices off takes its invoicing.
  const offLine = avalonSectionOffLine(shell, "clients", ownerLevel);
  const canInvoice =
    useAtomValue(avalonClient.workNewInvoice.permissionAtom(environmentId)) &&
    avalonSectionOn(shell, "invoices");
  const dealsOn = useAvalonSectionOn(environmentId, "deals");
  const reach = useAvalonPlaceReach(environmentId);
  const seesMoney = ownerLevel || reach?.money === true;
  const canChangeTasks =
    useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId)) &&
    avalonWorkHostEdits(work._tag === "ready" ? work.live.summary : null);
  const update = useAtomCommand(avalonClient.workClientUpdate, { reportFailure: false });
  const now = new Date(
    avalonHostNowMs(useNowMinuteMs(), work._tag === "ready" ? work.live.summary : null),
  );
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [closedNotice, setClosedNotice] = useState<{
    readonly id: number;
    readonly rev: number;
    readonly text: string;
  } | null>(null);
  const [unopened, setUnopened] = useState<string | null>(null);
  const history = useAvalonWorkHistory(target, props.clientKey, page.seq);
  const removeTouch = useAtomCommand(avalonClient.workTouchRemove, { reportFailure: false });
  const [refused, setRefused] = useState<string | null>(null);
  const [allContacts, setAllContacts] = useState(false);
  const grows = useAvalonTextGrows();
  // A logged contact taken back, after a plain confirm; what Avalon read from its records stays.
  const askRemoveTouch = (touch: AvalonTouchView) =>
    Dialog.confirm({
      title: AVALON_CLIENTS.touchRemoveTitle,
      message: `${touch.title}, ${touch.when}`,
      confirmText: AVALON_CLIENTS.touchRemove,
      destructive: true,
      // A teammate removes only what they logged; the host says so for anyone else's.
      onConfirm: () =>
        void removeTouch({ environmentId, input: { orgId, touchId: touch.id } }).then((result) => {
          setRefused(
            result._tag === "Success"
              ? null
              : avalonFailureText(
                  squashAtomCommandFailure(result),
                  AVALON_CLIENTS.touchFailed,
                  undefined,
                  m,
                ),
          );
          props.onRefresh();
        }),
    });

  const applied = (records: ReadonlyArray<AvalonRecord>) =>
    records.map((record) => avalonTaskShown(record, changed));
  const view = avalonClientPageView(
    {
      ...page,
      weOwe: { ...page.weOwe, records: applied(page.weOwe.records) },
      theyOwe: { ...page.theyOwe, records: applied(page.theyOwe.records) },
    },
    names,
    now,
    ownerLevel,
    shell,
    country,
    AVALON_CLIENT_PROJECTS_SHOWN.phone,
    m,
  );
  const { can } = view;
  // Clients on, or the owner level: what's owed, the contact log, notes and history show.
  const full = can.log;
  const keepsContacts = can.contacts ?? can.edit;
  const next = avalonClientNextList(
    {
      ...page,
      weOwe: { ...page.weOwe, records: applied(page.weOwe.records) },
      theyOwe: { ...page.theyOwe, records: applied(page.theyOwe.records) },
    },
    names,
    now,
  );
  const main = avalonClientMainContact(view.contacts);
  const invoicesOn = avalonSectionOn(shell, "invoices");
  const owes = full && invoicesOn ? avalonClientOwes(page.party, seesMoney) : null;
  const balance = owes?.open;
  const canAddProject = can.owner && view.adds && !view.closed;
  const hasDetails = avalonClientHasDetails(view);
  const hasHistory =
    history.state.loading || history.state.failed !== null || history.state.records.length > 0;
  const contactsTotal = page.contactsTotal ?? page.contacts.length;
  const projectsTotal = page.projectsTotal ?? page.projects.length;
  const canAdd = canAddTask && view.adds && !view.closed;
  const addTask = (side: "ours" | "theirs") =>
    navigation.navigate("AvalonWorkNew", {
      environmentId,
      orgId,
      party: view.key,
      partyName: view.name,
      side,
    });
  const addProject = () =>
    navigation.navigate("AvalonProjectForm", { ...target, party: view.key, partyName: view.name });
  const addContact = () => navigation.navigate("AvalonContactForm", { ...target, party: view.key });
  const logContact = () =>
    navigation.navigate("AvalonTouchForm", { ...target, party: view.key, zone: names.zone });
  const addItems = [
    ...(full && !view.closed
      ? [
          {
            id: "log",
            title: AVALON_CLIENTS.logContact,
            onPress: logContact,
          },
        ]
      : []),
    ...(canAdd && full
      ? [
          { id: "task", title: AVALON_CLIENTS.addWeOwe, onPress: () => addTask("ours") },
          ...(view.vendor
            ? []
            : [
                {
                  id: "waiting",
                  title: AVALON_CLIENTS.addTheyOwe,
                  onPress: () => addTask("theirs"),
                },
              ]),
        ]
      : []),
    ...(keepsContacts && view.adds
      ? [
          {
            id: "contact",
            title: AVALON_CLIENTS.addContact,
            onPress: addContact,
          },
        ]
      : []),
    ...(canAddProject
      ? [
          {
            id: "project",
            title: AVALON_PROJECTS.add,
            onPress: addProject,
          },
        ]
      : []),
  ];
  const moreItems = [
    ...(can.edit
      ? [
          {
            id: "edit",
            title: AVALON_CLIENTS.edit,
            disabled: busy,
            onPress: () =>
              navigation.navigate("AvalonClientForm", { environmentId, orgId, party: view.key }),
          },
        ]
      : []),
    ...(canInvoice && !view.vendor && !view.closed
      ? [
          {
            id: "invoice",
            title: AVALON_MONEY_FORMS.invoice.title,
            disabled: busy,
            onPress: () =>
              navigation.navigate("AvalonInvoiceNew", {
                environmentId,
                orgId,
                party: view.key,
                partyName: view.name,
              }),
          },
        ]
      : []),
    ...(can.edit && !view.vendor && (view.prospect || prospects)
      ? [
          {
            id: "kind",
            title: view.prospect ? AVALON_CLIENTS.makeClient : AVALON_CLIENTS.makeProspect,
            disabled: busy,
            onPress: () => void change({ prospect: !view.prospect }),
          },
        ]
      : []),
    ...(can.owner
      ? [
          {
            id: "close",
            title: view.closed ? AVALON_CLIENTS.reopen : AVALON_CLIENTS.close,
            disabled: busy,
            onPress: () => void change({ active: view.closed }),
          },
        ]
      : []),
    ...(props.tools?.more ?? []),
  ];
  const tasks = () => [...page.weOwe.records, ...page.theyOwe.records];
  const feedback = avalonTaskFeedback(changed, changes, names, avalonWorkAnswersOf(target), tasks);
  const act = (key: AvalonRecordKey, action: AvalonWorkAction) => {
    const record = tasks().find((held) => held.key === key);
    if (record === undefined) return;
    if (
      action.type === "state" &&
      action.state === "open" &&
      feedback?.notice.key === key &&
      feedback.undo
    ) {
      feedback.undo();
      return;
    }
    void changes.run(avalonTaskShown(record, changed), action, names);
  };
  const change = async (input: {
    readonly active?: boolean;
    readonly sensitive?: boolean;
    readonly prospect?: boolean;
  }) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        update({ environmentId, input: { orgId, key: view.key, rev: view.rev, ...input } }),
      noun: "client",
      name: view.name,
      own: view.key,
    });
    setBusy(false);
    if (outcome.ok) {
      props.onRefresh();
      if (input.active === false) {
        setClosedNotice({
          id: outcome.value.rev,
          rev: outcome.value.rev,
          text: `${AVALON_CLIENTS.close}: ${view.name}`,
        });
      }
    } else {
      setProblem(outcome.problem);
      if (outcome.problem.kind === "conflict") props.onRefresh();
    }
  };
  const undoClose = async (rev: number) => {
    if (busy) return;
    setClosedNotice(null);
    setBusy(true);
    setProblem(null);
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () => update({ environmentId, input: { orgId, key: view.key, rev, active: true } }),
      noun: "client",
      name: view.name,
      own: view.key,
    });
    setBusy(false);
    if (outcome.ok) props.onRefresh();
    else {
      setProblem(outcome.problem);
      if (outcome.problem.kind === "conflict") props.onRefresh();
    }
  };
  const open = async (href: string, what: string) => {
    setUnopened(null);
    if (!(await tryOpenExternalUrl(href, "markdown-link")))
      setUnopened(`This phone has nothing set up to ${what}.`);
  };
  const about = { party: view.key, partyName: view.name };
  const promiseRow = (promise: AvalonPromiseView | null) => {
    if (promise === null) return null;
    const { open: at } = promise;
    return {
      from: promise.from,
      onOpen:
        at === null
          ? null
          : () =>
              navigation.navigate("AvalonChat", {
                environmentId,
                orgId,
                chatId: at.chatId,
                message: at.messageId,
              }),
    };
  };
  const owed = (
    title: string,
    side: AvalonOwedView,
    empty: string,
    add: { readonly label: string; readonly side: "ours" | "theirs" },
    also?: { readonly label: string; readonly side: "ours" | "theirs" },
  ) => (
    <ListSection title={side.total === 0 ? title : `${title} · ${side.total}`}>
      {side.rows.length === 0 ? (
        <ListRowLayout label={empty} disabled />
      ) : (
        side.rows.map((row) => (
          <AvalonWorkTaskRow
            key={row.key}
            inset
            row={row}
            saving={changed.pending[row.key] !== undefined}
            discussion={rowChat(row.key)}
            onPress={() => openRecord("AvalonWorkItem", { environmentId, orgId, task: row.key })}
            onAct={canChangeTasks ? (action) => act(row.key, action) : null}
            promise={promiseRow(row.promise)}
          />
        ))
      )}
      {side.more === null ? null : (
        <ListActionRow
          label={side.more}
          onPress={() =>
            openPlace("tasks", { party: { key: view.key, title: view.name }, project: null })
          }
        />
      )}
      {canAddTask && view.adds && !view.closed ? (
        <ListActionRow
          label={add.label}
          onPress={() =>
            navigation.navigate("AvalonWorkNew", { environmentId, orgId, ...about, side: add.side })
          }
        />
      ) : null}
      {also !== undefined && canAddTask && view.adds && !view.closed ? (
        <ListActionRow
          label={also.label}
          onPress={() =>
            navigation.navigate("AvalonWorkNew", {
              environmentId,
              orgId,
              ...about,
              side: also.side,
            })
          }
        />
      ) : null}
    </ListSection>
  );
  const contactsFooter = [
    view.contacts.length === 0 || !full ? null : AVALON_WORK_FORM_COPY.contact.detailsHint,
    view.contactsWho,
  ]
    .filter((line) => line !== null)
    .join(" ");
  const insets = useSafeAreaInsets();
  const toast =
    closedNotice !== null ? (
      <AvalonTasksUndoToast
        key={closedNotice.id}
        text={closedNotice.text}
        bottom={null}
        onUndo={busy ? null : () => void undoClose(closedNotice.rev)}
        onDismiss={() => setClosedNotice(null)}
      />
    ) : feedback?.undo ? (
      <AvalonTasksUndoToast
        key={feedback.key}
        text={feedback.text}
        bottom={null}
        onUndo={canChangeTasks ? feedback.undo : null}
        onDismiss={feedback.dismiss}
      />
    ) : null;
  const closeFooter =
    toast === null
      ? undefined
      : {
          node: (
            <View>
              {toast}
              <View style={{ height: Math.max(insets.bottom, 12) }} />
            </View>
          ),
          bottomInset: Math.max(insets.bottom, 12),
        };
  const { menus } = avalonBarOneAdd({
    actions: [],
    same: { task: "newTask", project: "newProject" },
    menus: [
      ...(addItems.length === 0
        ? []
        : [{ title: "Add", icon: "plus" as const, primary: true, items: addItems }]),
      ...(moreItems.length === 0
        ? []
        : [{ title: "More", icon: "ellipsis" as const, items: moreItems }]),
      ...(props.tools?.adds ?? []),
    ],
  });
  const nameInBar = props.inline ? headingInBar === view.name : true;
  const content = (
    <>
      {props.inline ? toast : null}
      {feedback?.undo === null ? (
        <Notice message={feedback.text} tone="danger" onDismiss={feedback.dismiss} />
      ) : null}
      {offLine === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {offLine}
        </Text>
      )}
      <View className="flex-row items-center gap-2 px-2">
        <View className="min-w-0 flex-1 gap-1">
          {!nameInBar ? (
            <Text
              textRole="headline"
              accessibilityRole="header"
              className="font-t3-bold text-foreground"
            >
              {view.name}
            </Text>
          ) : null}
          <Text
            textRole="footnote"
            className={view.prospect ? "font-t3-medium text-primary-text" : "text-foreground-muted"}
          >
            {view.line}
          </Text>
          {props.tools?.showsOwner ? null : (
            <View className={cn("flex-row items-center gap-1.5", grows && "flex-wrap")}>
              <Text textRole="footnote" className="text-foreground-muted">
                {AVALON_CLIENTS.lookedAfterBy}
              </Text>
              <AvalonAvatar avatar={view.lookedAfter.avatar} size="mini" />
              <Text
                textRole="footnote"
                numberOfLines={avalonLines(1, grows)}
                className="shrink text-foreground"
              >
                {view.lookedAfter.name}
              </Text>
            </View>
          )}
          {view.contract === null ? null : (
            <Text
              textRole="footnote"
              accessibilityLabel={`${AVALON_PROMISES.contract}: ${view.contract.text}`}
              className={view.contract.soon ? "text-warning-foreground" : "text-foreground-muted"}
            >
              {view.contract.text}
            </Text>
          )}
          {view.privacy.private ? <AvalonWorkPrivateMark /> : null}
        </View>
        {props.inline ? <AvalonSpaceInlineMenus compact menus={menus} /> : null}
      </View>
      {props.stale ? (
        <AvalonWorkStaleNotice environmentId={environmentId} onRetry={props.onRefresh} />
      ) : null}
      {problem === null ? null : (
        <AvalonWorkProblemNotice problem={problem} onDismiss={() => setProblem(null)} />
      )}
      {props.inline ? (
        props.tools?.fields
      ) : (
        <AvalonRecordFields target={props} record={view.key} list="clients" />
      )}
      <AvalonAsideNote {...target} record={view.key} names={names} />
      {main === null && balance === undefined ? null : (
        <ListSection>
          {main === null ? null : (
            <View className="gap-2 bg-grouped-card px-4 py-3">
              <View className="gap-0.5">
                <Text textRole="body" className="text-foreground">
                  {main.name}
                </Text>
                {main.role === null ? null : (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {main.role}
                  </Text>
                )}
              </View>
              {main.phone?.href == null && main.email?.href == null ? null : (
                <View className="flex-row gap-2">
                  {main.phone?.href == null ? null : (
                    <Button
                      tone="secondary"
                      size="compact"
                      icon="phone"
                      label={AVALON_CLIENT_PAGE.call}
                      accessibilityLabel={`${AVALON_CLIENT_PAGE.call} ${main.name}`}
                      onPress={() => void open(main.phone?.href ?? "", "make calls")}
                    />
                  )}
                  {main.email?.href == null ? null : (
                    <Button
                      tone="secondary"
                      size="compact"
                      icon="envelope"
                      label={AVALON_CLIENT_PAGE.email}
                      accessibilityLabel={`${AVALON_CLIENT_PAGE.email} ${main.name}`}
                      onPress={() => void open(main.email?.href ?? "", "send email")}
                    />
                  )}
                </View>
              )}
            </View>
          )}
          {owes === null || balance === undefined ? null : (
            <ListRow
              label={owes.line}
              {...(owes.overdue === null ? {} : { description: owes.overdue })}
              onPress={() =>
                typeof balance === "string"
                  ? openRecord("AvalonWorkItem", { ...target, task: balance })
                  : openList(balance)
              }
            />
          )}
        </ListSection>
      )}
      {!full || view.vendor || (next.rows.length === 0 && !canAdd) ? null : (
        <ListSection title={AVALON_CLIENT_PAGE.next}>
          {next.rows.length === 0 ? (
            <>
              <ListRowLayout label={AVALON_CLIENTS.noNextStep} disabled />
              {canAdd ? (
                <ListActionRow
                  label={AVALON_CLIENT_PAGE.addFirst}
                  onPress={() => addTask("ours")}
                />
              ) : null}
            </>
          ) : (
            next.rows.map((row) => (
              <AvalonWorkTaskRow
                key={row.key}
                inset
                row={row}
                saving={changed.pending[row.key] !== undefined}
                discussion={rowChat(row.key)}
                onPress={() =>
                  openRecord("AvalonWorkItem", { environmentId, orgId, task: row.key })
                }
                onAct={canChangeTasks ? (action) => act(row.key, action) : null}
                promise={promiseRow(row.promise)}
              />
            ))
          )}
          {next.more === null ? null : (
            <ListActionRow
              label={next.more}
              onPress={() =>
                openPlace("tasks", { party: { key: view.key, title: view.name }, project: null })
              }
            />
          )}
        </ListSection>
      )}
      {/* A vendor has what we owe them only, as before. */}
      {full && view.vendor && (view.weOwe.total > 0 || canAdd)
        ? owed(AVALON_CLIENTS.weOwe, view.weOwe, AVALON_CLIENTS.nothingOwed, {
            label: AVALON_CLIENTS.addWeOwe,
            side: "ours",
          })
        : null}
      {!canAddProject && view.projects.length === 0 ? null : (
        <ListSection
          title={
            projectsTotal === 0
              ? AVALON_CLIENTS.projects
              : `${AVALON_CLIENTS.projects} · ${projectsTotal}`
          }
        >
          {view.projects.length === 0 ? (
            <ListActionRow label={AVALON_PROJECTS.add} onPress={addProject} />
          ) : (
            view.projects.map((row) => (
              <AvalonWorkNamedRow
                key={row.key}
                inset
                row={row}
                onPress={() =>
                  openRecord("AvalonProject", { environmentId, orgId, project: row.key })
                }
                onOpenRisk={(risk) =>
                  risk.opensClient
                    ? openRecord("AvalonClient", { environmentId, orgId, party: risk.key })
                    : openRecord("AvalonWorkItem", { environmentId, orgId, task: risk.key })
                }
              />
            ))
          )}
          {view.projectsMore === null ? null : (
            <ListActionRow
              label={view.projectsMore}
              onPress={() =>
                navigation.dispatch(
                  StackActions.push("AvalonWork", {
                    environmentId,
                    orgId,
                    show: "projects",
                    party: view.key,
                    partyName: view.name,
                  }),
                )
              }
            />
          )}
        </ListSection>
      )}
      {unopened === null ? null : <Notice message={unopened} onDismiss={() => setUnopened(null)} />}
      {refused === null ? null : <Notice message={refused} onDismiss={() => setRefused(null)} />}
      <View className="gap-2">
        {contactsTotal > 0 || (keepsContacts && view.adds) ? (
          <AvalonFoldSection
            title={AVALON_CLIENTS.contacts}
            {...(contactsTotal === 0 ? { onOpen: addContact } : {})}
            summary={
              contactsTotal === 0
                ? AVALON_CLIENTS.addContact
                : AVALON_CLIENT_PAGE.contactsSummary(
                    view.contacts.map((contact) => contact.name),
                    contactsTotal,
                  )
            }
          >
            {(view.contactsMore === null || allContacts
              ? view.contacts
              : view.contacts.slice(0, view.contactsMore.shown)
            ).map((contact) => (
              <AvalonContactRows
                key={contact.key}
                contact={contact}
                onOpen={(href, what) => void open(href, what)}
                onEdit={
                  keepsContacts
                    ? () =>
                        navigation.navigate("AvalonContactForm", {
                          environmentId,
                          orgId,
                          party: view.key,
                          contact: contact.key,
                        })
                    : null
                }
              />
            ))}
            {view.contactsMore === null || allContacts ? null : (
              <ListActionRow label={view.contactsMore.label} onPress={() => setAllContacts(true)} />
            )}
            {contactsFooter === "" ? null : (
              <Text textRole="footnote" className="bg-grouped-card px-4 py-3 text-foreground-muted">
                {contactsFooter}
              </Text>
            )}
          </AvalonFoldSection>
        ) : null}
        {view.vendor || !dealsOn ? null : (
          <AvalonClientDeals
            {...target}
            fold
            party={{ key: view.key, title: view.name }}
            closed={view.closed}
            names={names}
          />
        )}
        {view.vendor || !invoicesOn || !full || !seesMoney ? null : (
          <AvalonPlaceOwedRow
            {...target}
            place={{ party: view.ref }}
            party={view.ref}
            seq={props.stale ? null : page.seq}
            directory={directory}
          />
        )}
        <AvalonFileList
          {...target}
          names={names}
          filedUnder={view.key}
          fold
          shown={AVALON_PROJECT_SHOWN.phone.docs}
        />
        {view.activity.length === 0 || !full ? null : (
          <AvalonFoldSection title={m(AVALON_CLIENTS.activity)} summary={view.activity[0]!.title}>
            {view.activity.map((item) => (
              <ListRow
                key={item.id}
                label={item.title}
                detail={item.when}
                onPress={() =>
                  openRecord("AvalonWorkItem", { environmentId, orgId, task: item.key })
                }
              />
            ))}
          </AvalonFoldSection>
        )}
        {view.touches === null || !full || (view.closed && view.touches.length === 0) ? null : (
          <AvalonFoldSection
            title={AVALON_CLIENT_PAGE.lastContact}
            summary={
              view.touches.length === 0
                ? AVALON_CLIENTS.logContact
                : AVALON_CLIENT_PAGE.lastContactSummary(view.lastContact, page.touchesTotal)
            }
            {...(view.touches.length === 0 ? { onOpen: logContact } : {})}
          >
            {view.touches.map((touch) => (
              <ListRowLayout
                key={touch.id}
                label={touch.title}
                {...(touch.note === null ? {} : { description: touch.note })}
                detail={touch.when}
                // Taking a contact back is its own small control, so reading the log never asks.
                {...(full && !view.closed && touch.removable
                  ? {
                      accessory: (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${AVALON_CLIENTS.touchRemove}: ${touch.title}, ${touch.when}`}
                          hitSlop={10}
                          onPress={() => askRemoveTouch(touch)}
                          className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60"
                        >
                          <SymbolView
                            name="xmark.circle"
                            size={20}
                            tintColorClassName="accent-icon-muted"
                            type="monochrome"
                          />
                        </Pressable>
                      ),
                    }
                  : {})}
              />
            ))}
            {page.touchesTotal === undefined ? null : (
              <ListRowLayout
                label={AVALON_CLIENT_PAGE.newestOf(view.touches.length, page.touchesTotal)}
                disabled
              />
            )}
            {view.touches.length === 0 || view.closed ? null : (
              <ListActionRow
                icon="square.and.pencil"
                tone="accent"
                label={AVALON_CLIENTS.logContact}
                onPress={logContact}
              />
            )}
          </AvalonFoldSection>
        )}
      </View>
      {view.credit.length === 0 ? null : (
        <ListSection title={AVALON_CLIENTS_WORDS.credit}>
          {view.credit.map((one) => (
            <ListRow
              key={one.key}
              label={one.line}
              onPress={() => openRecord("AvalonWorkItem", { environmentId, orgId, task: one.key })}
            />
          ))}
        </ListSection>
      )}
      <AvalonPlaceLists
        environmentId={environmentId}
        orgId={orgId}
        place={{ party: { key: view.key, title: view.name } }}
        seq={props.stale ? null : page.seq}
        directory={directory}
        owed={false}
      />
      <View className="gap-2">
        {!can.owner && !hasDetails ? null : (
          <AvalonFoldSection
            title={AVALON_CLIENTS.details}
            summary={can.owner && hasDetails ? AVALON_CLIENTS.detailsSummary : null}
          >
            <View className="gap-3 bg-grouped-card px-4 py-3">
              {!full || view.source === null ? null : (
                <View className="gap-1">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {AVALON_CLIENTS.cameFrom}
                  </Text>
                  <Text textRole="body" selectable className="text-foreground">
                    {view.source}
                  </Text>
                </View>
              )}
              {!full || view.tags.length === 0 ? null : (
                <View className="gap-1">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {AVALON_CLIENTS.tags}
                  </Text>
                  <Text textRole="body" selectable className="text-foreground">
                    {view.tags.join(", ")}
                  </Text>
                </View>
              )}
              {view.address === null ? null : (
                <View className="gap-1">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {AVALON_WORK_FORM_COPY.party.address}
                  </Text>
                  <Text textRole="body" selectable className="text-foreground">
                    {view.address}
                  </Text>
                </View>
              )}
              {!can.owner ? null : (
                <>
                  {view.tax === null && view.accountsForTax === null ? null : (
                    <View className="gap-1">
                      <Text textRole="footnote" className="text-foreground-muted">
                        {AVALON_CLIENTS.tax}
                      </Text>
                      {view.tax === null ? null : (
                        <Text textRole="body" selectable className="text-foreground">
                          {view.tax}
                        </Text>
                      )}
                      {view.accountsForTax === null ? null : (
                        <Text textRole="body" selectable className="text-foreground">
                          {view.accountsForTax}
                        </Text>
                      )}
                    </View>
                  )}
                  {view.terms === null ? null : (
                    <View className="gap-1">
                      <View className="flex-row items-center justify-between">
                        <Text textRole="footnote" className="text-foreground-muted">
                          {AVALON_CLIENTS.terms}
                        </Text>
                        <AvalonWorkPrivateMark />
                      </View>
                      <Text textRole="body" selectable className="text-foreground">
                        {view.terms}
                      </Text>
                      <Text textRole="footnote" className="text-foreground-muted">
                        {AVALON_CLIENTS.termsPrivate}
                      </Text>
                    </View>
                  )}
                </>
              )}
              {!full || view.notes === null ? null : (
                <View className="gap-1">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {AVALON_CLIENTS.notes}
                  </Text>
                  <Text textRole="body" selectable className="text-foreground">
                    {view.notes}
                  </Text>
                </View>
              )}
            </View>
            {can.owner ? (
              <AvalonWorkToggleRow
                icon="lock"
                label={AVALON_CLIENTS.visibleLabel}
                description={view.privacy.note}
                value={!view.privacy.private}
                disabled={busy || view.privacy.inherited}
                onValueChange={(visible) => void change({ sensitive: !visible })}
              />
            ) : null}
          </AvalonFoldSection>
        )}
        {!full || !hasHistory ? null : (
          <AvalonFoldSection title={AVALON_CLIENTS.history} summary={null}>
            <View className="gap-2 bg-grouped-card px-4 py-3">
              {history.state.loading ? (
                <AvalonWorkLoading label={gt`Loading history`} />
              ) : history.state.failed !== null ? (
                <View className="items-start gap-2">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`Couldn't load the history.`}
                  </Text>
                  <Button
                    tone="secondary"
                    size="compact"
                    label={m(AVALON_RETRY)}
                    onPress={history.list.refresh}
                  />
                </View>
              ) : (
                <AvalonWorkTimelineLines
                  lines={avalonWorkTimeline(history.state.records, names, now, view.key)}
                  onOpenTask={(task) =>
                    openRecord("AvalonWorkItem", { environmentId, orgId, task })
                  }
                />
              )}
              {history.state.more ? (
                <View className="items-start">
                  <Button
                    tone="secondary"
                    size="compact"
                    label={history.state.moreFailed ? m(AVALON_RETRY) : AVALON_CLIENTS.earlier}
                    loading={history.state.loadingMore}
                    disabled={history.state.loadingMore}
                    onPress={() => void history.list.loadMore()}
                  />
                </View>
              ) : null}
            </View>
          </AvalonFoldSection>
        )}
      </View>
    </>
  );
  if (props.inline) return <View className="gap-4">{content}</View>;
  return (
    <AvalonWorkFrame
      title={view.name}
      onBack={() => navigation.goBack()}
      refresh={{ accessibilityLabel: "Refresh", onPress: props.onRefresh }}
      footer={closeFooter}
      menus={menus}
    >
      {content}
    </AvalonWorkFrame>
  );
}

/** Someone to reach: a tap on the address or number hands it to the phone's own apps. */
function AvalonContactRows(props: {
  readonly contact: AvalonContactView;
  readonly onOpen: (href: string, what: string) => void;
  readonly onEdit: (() => void) | null;
}) {
  const { contact, onEdit } = props;
  const m = useMessages();
  const reach = (
    icon: "envelope" | "phone",
    one: AvalonContactView["emails"][number],
    at: number,
    what: string,
  ) =>
    one.href === null ? (
      <ListRowLayout key={`${icon}-${at}`} icon={icon} label={one.text} />
    ) : (
      <ListActionRow
        key={`${icon}-${at}`}
        icon={icon}
        label={one.text}
        onPress={() => props.onOpen(one.href ?? "", what)}
      />
    );
  const who = {
    icon: "person.crop.circle" as const,
    label: contact.name,
    ...(contact.role === null && !contact.billing && !contact.closed
      ? {}
      : {
          description: [
            contact.role,
            contact.billing ? m(AVALON_CLIENTS_WORDS.billingMark) : null,
            contact.closed ? "No longer a contact" : null,
          ]
            .filter((part) => part !== null)
            .join(" · "),
        }),
    ...(contact.notes === null ? {} : { detail: contact.notes }),
  };
  return (
    <>
      {onEdit === null ? <ListRowLayout {...who} /> : <ListRow {...who} onPress={onEdit} />}
      {contact.emails.map((one, at) => reach("envelope", one, at, "send email"))}
      {contact.phones.map((one, at) => reach("phone", one, at, "make calls"))}
      {contact.tags.length === 0 ? null : (
        <View
          className="flex-row flex-wrap gap-x-2 gap-y-5.5 px-4 py-2"
          accessibilityLabel={AVALON_WORK_FORM_COPY.party.tags}
        >
          {contact.tags.map((tag) => (
            <Chip key={tag} label={tag} size="small" icon="tag" />
          ))}
        </View>
      )}
    </>
  );
}
