import { useKinSpaceHeading } from "./state/kinSpaceKit";
import { KIN_CHAT_AGREEMENT } from "@t3tools/client-runtime/kin/react/kinAgreementHooks";
import { msg } from "gt-react-native";
import { kinPromiseOf } from "@t3tools/client-runtime/kin/kinPromises";
import { KIN_DOCS } from "@t3tools/client-runtime/kin/kinDocs";
import { KIN_FILES } from "@t3tools/client-runtime/kin/kinFiles";
import { useGT, useMessages } from "gt-react-native";
import { useKinIsOwnerLevel, useKinOpensClients } from "./state/kinChatOnly";
import { KIN_RETRY, kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_LINKED,
  kinLinked,
  kinLinkedRest,
  type KinLinkedGroupName,
} from "@t3tools/client-runtime/kin/kinLinked";
import type { KinNotificationDestination } from "@t3tools/client-runtime/kin/kinNotificationDestination";
import { useAtomValue } from "@effect/atom-react";
import { kinAccessMeAtom } from "@t3tools/client-runtime/kin/kinAccess";
import {
  kinSectionNamed,
  kinSectionNamedWords,
  kinListSectionOf,
  kinSectionOffLine,
} from "@t3tools/client-runtime/kin/kinShell";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_TASK_LINK,
  KIN_TASK_RECORD,
  kinProjectNoteLine,
  kinTaskLinkProblem,
  kinBriefBy,
  kinNextStep,
  kinRecordChip,
  kinTaskBrief,
  kinTaskControls,
  kinTaskActivity,
  kinTaskActivityFold,
  kinTaskDue,
  kinTaskEarlier,
  type KinTaskEarlier,
  kinTaskOrigin,
  kinTaskPeopleRows,
  kinTaskSetLine,
  kinTaskStepsFold,
  KIN_TASK_STEPS_SHOWN,
  kinTaskWith,
  kinTaskWithout,
  type KinActivityLine,
  type KinNextStepAct,
  type KinRecordChipTone,
  kinActivityTail,
} from "@t3tools/client-runtime/kin/kinTaskRecord";
import {
  KIN_WORK_HAND_BACK,
  KIN_WORK_MILESTONE,
  KIN_WORK_NEW_COPY,
  KIN_WORK_NOTES_MAX,
  kinWorkEntryKind,
  kinWorkBackTo,
  kinWorkGone,
  kinWorkItemFailed,
  kinWorkOnlyOwner,
  KIN_WORK_REPEAT,
  KIN_WORK_STEPS,
  KIN_WORK_URGENT,
  kinSameRepeat,
  kinWorkStepProblem,
  kinWorkAssignees,
  kinWorkClientStays,
  kinWorkHostClients,
  kinWorkItemState,
  kinWorkItemView,
  kinWorkTitleCount,
  kinWorkTitleTooLong,
  kinWorkActorName,
  type KinWorkItemView,
  type KinWorkLinkView,
  type KinWorkStepsView,
} from "@t3tools/client-runtime/kin/kinWork";
import {
  KIN_WORK_COPY,
  kinWorkEditMoved,
  kinWorkStatusOffer,
  kinWorkItemNotice,
  kinWorkTakeLabel,
  kinWorkUndoInToast,
  type KinWorkAction,
  type KinWorkEdit,
  type KinWorkNotice,
} from "@t3tools/client-runtime/kin/kinWorkChanges";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  KIN_RECORD_CHANGES_CAP,
  KinOrgId,
  KinRecordKey,
  type KinChatId,
  type KinRecordDetail,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { Pressable, TextInput, View } from "react-native";

import { useState, type ReactNode, useRef, type ComponentRef } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { kinHostNowMs } from "@t3tools/client-runtime/kin/kinNow";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KIN_ONLY } from "../../lib/kinOnly";
import { useOpenWorkspaceDetail } from "../layout/useOpenWorkspaceDetail";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { KinNotesVersions } from "./KinNotesVersions";
import { KIN_PINS_COPY } from "@t3tools/client-runtime/kin/kinPins";
import { kinTaskDiscussCard } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { kinNotesVersions } from "@t3tools/client-runtime/kin/kinTemplates";
import { KinAvatar } from "./components/KinAvatar";
import {
  KinTaskDiscussPicker,
  KinTaskDiscussRow,
  useKinTaskDiscuss,
  useKinTaskRowChat,
} from "./components/KinTaskDiscuss";
import { KinNextStep } from "./components/KinNextStep";
import { useKinTaskChatsLive } from "./state/kinTaskChatLive";
import { connectionAtomRuntime } from "../../connection/runtime";
import { KinDayField } from "./components/KinDayField";
import { KinWorkStatusRow } from "./components/KinWorkTaskMenus";
import { KinWorkPlacePicker } from "./components/KinWorkPlacePicker";
import { kinInvoiceNumber } from "@t3tools/client-runtime/kin/kinInvoices";
import { KinListEntryBody } from "./KinListEntry";
import { kinListsOf, useKinLists } from "./state/useKinMoney";
import { KinMakeDocumentStep } from "./KinInvoice";
import type { KinMakeStep } from "./kinMakeStep";
import { kinTaskPageFields, kinTaskPageTyped } from "./kinTaskPageTyped";
import { KinLoading } from "./components/KinScreenState";
import { KinDetailSkeleton } from "./components/KinSkeletons";
import {
  KIN_URGENT_SYMBOL,
  KinWorkFieldBox,
  useKinAskBeforeDiscard,
  KinWorkFrame,
  KinWorkTaskRow,
  KinWorkToggleRow,
} from "./components/KinWorkPieces";
import { KinWorkAudienceRow } from "./KinWorkShareRow";
import { kinClient } from "./state/kinClient";
import { KinPinToChatSheet } from "./components/KinPinToChatSheet";
import { useKinAskRecord } from "./state/useKinAskRecord";
import { useKinPinActions } from "./state/useKinPins";
import {
  useKinPinnedEntryLook,
  useKinRecordLooked,
  useKinWork,
  useKinWorkAnswer,
  useKinWorkChanges,
  useKinWorkChoices,
  useKinWorkDirectory,
  useKinMilestoneLinks,
  useKinWorkItemWatch,
  useKinWorkPlace,
  type KinWorkTarget,
} from "./state/useKinWork";
import { useKinWorkLink } from "./state/kinWorkLink";
import { useKinGate, useKinHostAt } from "./state/useKinHost";
import { KinGateView } from "./components/KinWorkPieces";
import { kinLines, useKinTextGrows, useKinTimeStacks } from "./components/kinTextGrows";
import {
  kinEntryLookedUpTo,
  kinEntrySinceLooked,
} from "@t3tools/client-runtime/kin/kinSinceLooked";
import { KinScrollView } from "./components/KinScrollView";
import { KinSpaceInlineMenus } from "./KinSpaceInline";
import { KinRecordFields } from "./KinRecordFields";
import { KinSinceLookedLine, useKinScreenVisible } from "./components/KinSinceLookedLine";
import { KinTaskWithRow } from "./components/KinTaskWithRow";
import { KinTasksUndoToast } from "./components/KinTasksUndoToast";
import { kinTaskShown } from "./state/kinTaskFeedback";
import { kinTaskLeftAtom } from "./state/kinTaskLeft";
import { useKinSectionOn, useKinShell } from "./state/useKinShell";

export type KinWorkItemParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The task's short handle, such as `W-12`. */
  readonly task: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeKey = Schema.decodeUnknownOption(KinRecordKey);

const LINK_SYMBOL: Record<KinWorkLinkView["kind"], AppSymbolName> = {
  pull_request: PullRequestGlyph.pullRequest,
  worker: "play",
  message: "bubble.left",
  task: "checkmark.circle",
  note: "doc.text",
  link: "link",
};

const ACTIVITY_SYMBOL: Record<KinActivityLine["icon"], AppSymbolName> = {
  comment: "bubble.left",
  made: "plus",
  gave: "person.crop.circle",
  due: "clock",
  brief: "pencil",
  title: "pencil",
  state: "checkmark.circle",
  link: "link",
  change: "circle",
};

const CHIP: Record<
  KinRecordChipTone,
  {
    readonly box: string;
    readonly text: string;
    readonly tint: string;
    readonly icon: AppSymbolName;
  }
> = {
  wait: {
    box: "bg-warning",
    text: "text-warning-foreground",
    tint: "accent-warning-foreground",
    icon: "clock",
  },
  doing: {
    box: "bg-update",
    text: "text-update-foreground",
    tint: "accent-update-foreground",
    icon: "ellipsis.circle",
  },
  late: {
    box: "bg-danger",
    text: "text-danger-foreground",
    tint: "accent-danger-foreground",
    icon: "exclamationmark.circle",
  },
  done: {
    box: "bg-grouped-card",
    text: "text-foreground",
    tint: "accent-icon-muted",
    icon: "checkmark.circle.fill",
  },
  plain: {
    box: "bg-grouped-card",
    text: "text-foreground-muted",
    tint: "accent-icon-muted",
    icon: "circle",
  },
};

/** One task as a full page: where it stands, the next step, details, brief, activity, links. */
export function KinWorkItemScreen({ route }: StaticScreenProps<KinWorkItemParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.task));
  if (environmentId === null || orgId === null || key === null) {
    return (
      <KinWorkFrame title={kinWorkEntryKind(null).title} onBack={() => navigation.goBack()}>
        <EmptyState variant="plain" {...kinWorkGone(null)} />
      </KinWorkFrame>
    );
  }
  // A fresh screen per task, so one task's changes never show on the next one opened from it.
  return <KinWorkItemGate key={key} environmentId={environmentId} orgId={orgId} itemKey={key} />;
}

export type KinWorkItemExpect =
  | { readonly _tag: "task" }
  | { readonly _tag: "invoice" }
  | { readonly _tag: "entry"; readonly list: string };

/** Canonical governed task, invoice or list-entry panel embedded inside a Space record page. */
export function KinWorkItemInline(
  props: KinWorkTarget & {
    readonly itemKey: KinRecordKey;
    readonly expect: KinWorkItemExpect;
  },
) {
  return (
    <KinWorkItemGate
      key={`${props.environmentId}:${props.orgId}:${props.itemKey}:${props.expect._tag}`}
      environmentId={props.environmentId}
      orgId={props.orgId}
      itemKey={props.itemKey}
      expect={props.expect}
      inline
    />
  );
}

type ItemTarget = KinWorkTarget & {
  readonly itemKey: KinRecordKey;
  readonly inline?: boolean | undefined;
  readonly expect?: KinWorkItemExpect | undefined;
};

function KinWorkItemGate(props: ItemTarget) {
  const navigation = useNavigation();
  const shell = useKinShell(props.environmentId);
  const title = kinSectionNamed(shell, kinWorkEntryKind(props.itemKey).title);
  const gate = useKinGate(
    kinClient.workRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  // A teammate who follows a link asks the host nothing.
  if (gate !== null) {
    if (props.inline) {
      return gate === "refused" ? null : (
        <KinGateView gate={gate} refused={kinWorkOnlyOwner("tasks")} label={title} />
      );
    }
    return (
      <KinWorkFrame title={title} onBack={() => navigation.goBack()}>
        <KinGateView gate={gate} refused={kinWorkOnlyOwner("tasks")} label={title} />
      </KinWorkFrame>
    );
  }
  return <KinWorkItemBody {...props} />;
}

function KinWorkItemBody(props: ItemTarget) {
  const headingInBar = useKinSpaceHeading(props.itemKey);
  const m = useMessages();
  const gt = useGT();
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const briefField = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();
  const openRecord = useKinWorkLink();
  const openDetail = useOpenWorkspaceDetail();
  const { environmentId, orgId, itemKey } = props;
  const openLinked = useKinOpenLinked(props);
  const itemAtom = kinClient.workItem({ environmentId, input: { orgId, key: itemKey } });
  const { state: changed, changes } = useKinWorkChanges(props);
  const [stepDraft, setStepDraft] = useState("");
  const state = kinWorkItemState(useAtomValue(itemAtom), useKinWorkAnswer(props, itemKey));
  useKinWorkItemWatch(
    props,
    itemKey,
    state._tag === "ready" ? state.item.seq : null,
    state._tag === "ready"
      ? [
          ...(state.item.tasks ?? []).map((task) => task.key),
          ...(state.item.milestoneChoices ?? []).map((choice) => choice.key),
          ...(state.item.milestone === undefined ? [] : [state.item.milestone.key]),
        ]
      : undefined,
  );
  const directory = useKinWorkDirectory(props, true);
  const entryOf = state._tag === "ready" ? (state.item.list ?? null) : null;
  const lists = useKinLists(props, { enabled: entryOf !== null, archived: true });
  // An entry's bar names its list, as a task's names its kind: the page's own title says which.
  const listName = kinListsOf(lists).find((def) => def.list === entryOf)?.name ?? "";
  const canGive = useAtomValue(kinClient.workAssign.permissionAtom(environmentId));
  const canChange = useAtomValue(kinClient.workUpdate.permissionAtom(environmentId));
  // Leaving with a title, brief or step typed and not saved asks first, as the app's forms do.
  // Native Back and the iOS swipe stay: the stack holds them while this guard is on.
  const leaveUnasked = useKinAskBeforeDiscard(
    kinTaskPageTyped(
      changed.edit,
      stepDraft,
      kinTaskPageFields(state._tag === "ready" ? state.item : null, canChange),
    ),
  );
  const canDiscuss = useAtomValue(kinClient.workDiscuss.permissionAtom(environmentId));
  const chatsLive = useKinTaskChatsLive(environmentId);
  const rowChat = useKinTaskRowChat(environmentId, orgId);
  const discuss = useKinTaskDiscuss({
    environmentId,
    orgId,
    itemKey,
    onOpened: () => appAtomRegistry.refresh(itemAtom),
  });
  const host = useKinHostAt(environmentId);
  const insets = useSafeAreaInsets();
  // Pages of changes older than the sheet's, read on asking; a newer sheet keeps them.
  const [older, setOlder] = useState<KinTaskEarlier | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [showMilestone, setShowMilestone] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const readOlder = useAtomCommand(kinClient.workGet, { reportFailure: false });
  const addLink = useAtomCommand(kinClient.workLinkAdd, { reportFailure: false });
  const removeLink = useAtomCommand(kinClient.workLinkRemove, { reportFailure: false });
  const confirmEntry = useAtomCommand(kinClient.workConfirm, { reportFailure: false });
  const [keeping, setKeeping] = useState(false);
  const canLink = useAtomValue(kinClient.workLinkAdd.permissionAtom(environmentId));
  const place = useKinWorkPlace(environmentId);
  const work = useKinWork(props);
  // Make invoice and Make its PDF are a step of this page, never a sheet over it.
  const [making, setMaking] = useState<KinMakeStep | null>(null);
  // An older server has no clients or projects: the task shows as it always did.
  const opensClients = useKinOpensClients(environmentId);
  // With Clients off its pickers leave the task; it reads as it always did otherwise.
  const clientsOn = useKinSectionOn(environmentId, "clients");
  const shell = useKinShell(environmentId);
  const ownerLevel = useKinIsOwnerLevel(environmentId);
  const hostClients =
    kinWorkHostClients(work._tag === "ready" ? work.live.summary : null) && clientsOn;
  // A task's pickers offer what it may move to: someone on a project with Clients off still gets it.
  const choices = useKinWorkChoices(props, hostClients && canChange, true);
  const now = new Date(
    kinHostNowMs(useNowMinuteMs(), work._tag === "ready" ? work.live.summary : null),
  );
  const visible = useKinScreenVisible();
  const readyItem = state._tag === "ready" ? state.item : null;
  const pinnedLookedAt = useKinPinnedEntryLook(readyItem);
  const lookedUpTo = readyItem === null ? null : kinEntryLookedUpTo(readyItem);
  useKinRecordLooked(
    props,
    readyItem === null || lookedUpTo === null
      ? null
      : { recordId: readyItem.recordId, upTo: lookedUpTo },
    visible && making === null,
  );
  const sinceLooked =
    readyItem === null
      ? null
      : kinEntrySinceLooked(readyItem, pinnedLookedAt, directory.names, now);
  const scrollRef = useRef<ComponentRef<typeof KinScrollView>>(null);
  const historyY = useRef<number | null>(null);
  const jumpToHistory = () => {
    if (historyY.current !== null) {
      scrollRef.current?.scrollTo({ y: Math.max(0, historyY.current - 12), animated: true });
    }
  };
  const back = () => navigation.goBack();
  const task = state._tag === "ready" && state.item.list === undefined ? state.item : null;
  const asker = useKinAskRecord(
    props,
    task === null ? null : { key: task.key, title: task.title, task: true },
  );
  const pinActions = useKinPinActions(props);
  const [pinning, setPinning] = useState(false);

  if (state._tag !== "ready") {
    const kind = kinWorkEntryKind(itemKey);
    const barTitle = kinSectionNamed(shell, kind.title);
    const gone = kinSectionNamedWords(shell, kinWorkGone(itemKey));
    const failed = kinSectionNamedWords(shell, kinWorkItemFailed(itemKey));
    const loadingView = (
      <KinLoading
        label={`Loading ${kinSectionNamed(shell, kind.noun)}`}
        onRetry={() => appAtomRegistry.refresh(itemAtom)}
        skeleton={<KinDetailSkeleton />}
      />
    );
    const failedView = (
      <EmptyState
        variant="plain"
        {...failed}
        action={
          <Button
            tone="secondary"
            label={m(KIN_RETRY)}
            onPress={() => appAtomRegistry.refresh(itemAtom)}
          />
        }
      />
    );
    if (props.inline) {
      if (state._tag === "gone") return null;
      return state._tag === "loading" ? loadingView : failedView;
    }
    return (
      <KinWorkFrame title={barTitle} onBack={back}>
        {state._tag === "loading" ? (
          loadingView
        ) : state._tag === "gone" ? (
          <EmptyState
            variant="plain"
            {...gone}
            action={
              <Button
                tone="secondary"
                label={kinWorkBackTo(kinSectionNamed(shell, kind.place))}
                onPress={back}
              />
            }
          />
        ) : (
          failedView
        )}
      </KinWorkFrame>
    );
  }
  const { item } = state;
  if (props.expect !== undefined) {
    const matches =
      props.expect._tag === "task"
        ? item.list === undefined
        : props.expect._tag === "invoice"
          ? item.list === "invoices"
          : item.list === props.expect.list;
    if (!matches) return null;
  }
  const { orgs, people, joined, invited, names } = directory;
  const openChat = (chatId: KinChatId) =>
    navigation.navigate("KinChat", { environmentId, orgId, chatId });
  const openLink = (link: KinWorkLinkView) => {
    const { open } = link;
    if (open === null) return;
    if (open.type === "chat") return openChat(open.chatId);
    if (open.type === "task")
      return openRecord("KinWorkItem", { environmentId, orgId, task: open.key });
    void tryOpenExternalUrl(open.href, "markdown-link");
  };
  const openThread = (thread: NonNullable<KinWorkLinkView["thread"]>) =>
    openDetail({ name: "Thread", params: thread });
  const linkFailed = (outcome: AsyncResult.AsyncResult<unknown, unknown>, what: string) => {
    if (!AsyncResult.isFailure(outcome)) return false;
    Dialog.alert(kinFailureText(squashAtomCommandFailure(outcome), what, undefined, m));
    return true;
  };
  const askLink = () =>
    Dialog.prompt({
      title: KIN_TASK_LINK.add,
      message: KIN_TASK_LINK.url,
      placeholder: KIN_TASK_LINK.urlPlaceholder,
      initialValue: "",
      confirmText: KIN_TASK_LINK.next,
      onConfirm: (typed) => {
        const url = typed.trim();
        if (url === "") return;
        const problem = kinTaskLinkProblem(url);
        if (problem !== null) return Dialog.alert(problem);
        Dialog.prompt({
          title: KIN_TASK_LINK.add,
          message: KIN_TASK_LINK.name,
          initialValue: "",
          confirmText: KIN_TASK_LINK.save,
          onConfirm: (named) => {
            const name = named.trim();
            void addLink({
              environmentId,
              input: { orgId, key: itemKey, url, ...(name === "" ? {} : { name }) },
            }).then((outcome) => {
              if (!linkFailed(outcome, KIN_TASK_LINK.notAdded)) appAtomRegistry.refresh(itemAtom);
            });
          },
        });
      },
    });
  const askUnlink = (link: KinWorkLinkView) => {
    const { removeUrl } = link;
    if (removeUrl === undefined) return;
    Dialog.confirm({
      title: KIN_TASK_LINK.removeTitle,
      message: link.label,
      confirmText: KIN_TASK_LINK.removeConfirm,
      destructive: true,
      onConfirm: () =>
        void removeLink({ environmentId, input: { orgId, key: itemKey, url: removeUrl } }).then(
          (outcome) => {
            if (!linkFailed(outcome, KIN_TASK_LINK.notRemoved)) appAtomRegistry.refresh(itemAtom);
          },
        ),
    });
  };
  const linkedSection = (
    detail: KinRecordDetail,
    links: ReadonlyArray<KinWorkLinkView>,
    editsLinks = false,
  ) => (
    <KinWorkLinked
      detail={detail}
      links={links}
      onOpen={openLinked}
      onOpenLink={openLink}
      onOpenThread={openThread}
      named={(text) => kinSectionNamed(shell, text)}
      {...(editsLinks ? { onAddLink: askLink, onRemoveLink: askUnlink } : {})}
    />
  );
  if (item.list !== undefined && making !== null)
    return (
      <KinMakeDocumentStep
        environmentId={environmentId}
        orgId={orgId}
        {...making}
        itemKey={item.key}
        inline={props.inline}
        onBack={() => setMaking(null)}
      />
    );
  if (item.list !== undefined) {
    const read = kinWorkItemView(item, names, now, KIN_RECORD_CHANGES_CAP, place);
    // An agent's unkept entry: the host says whether this viewer keeps it (`can.confirm`).
    const keepEntry =
      item.can?.confirm === true
        ? () => {
            setKeeping(true);
            void confirmEntry({
              environmentId,
              input: { orgId, key: item.key, rev: item.rev },
            }).then((outcome) => {
              setKeeping(false);
              if (!linkFailed(outcome, gt`Couldn't keep it.`)) appAtomRegistry.refresh(itemAtom);
            });
          }
        : null;
    // A record of a section that is off, opened by its link, says so.
    const section = kinListSectionOf(item.list, kinListsOf(lists));
    const offLine = section === null ? null : kinSectionOffLine(shell, section, ownerLevel);
    const entryContent = (
      <>
        {offLine === null ? null : (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {offLine}
          </Text>
        )}
        {keepEntry === null ? null : (
          <View className="flex-row items-center gap-3 px-2">
            <Text textRole="footnote" className="flex-1 text-foreground-muted">
              {gt`Suggested, not kept yet.`}
            </Text>
            <Button
              tone="primary"
              size="compact"
              label={gt({ context: "verb, keeps a suggested entry" })`Keep`}
              accessibilityLabel={gt`Keep ${{ title: item.title }}`}
              disabled={keeping}
              onPress={keepEntry}
            />
          </View>
        )}
        <KinListEntryBody
          environmentId={environmentId}
          orgId={orgId}
          inline={props.inline}
          onMake={setMaking}
          item={item}
          view={read}
          directory={directory}
          now={now}
          sinceLooked={sinceLooked}
          onOpenSinceLooked={jumpToHistory}
          links={linkedSection(item, read.links)}
          history={
            <View
              onLayout={(event) => {
                historyY.current = event.nativeEvent.layout.y;
              }}
            >
              <KinWorkHistory view={read} />
            </View>
          }
        />
      </>
    );
    if (props.inline) return <View className="gap-4">{entryContent}</View>;
    return (
      <KinWorkFrame title={kinInvoiceNumber(item) ?? listName} onBack={back} scrollRef={scrollRef}>
        {entryContent}
      </KinWorkFrame>
    );
  }
  const shown = kinTaskShown(item, changed);
  const promise = kinPromiseOf(item);
  const source = promise?.open;
  const view = kinWorkItemView(shown, names, now, KIN_RECORD_CHANGES_CAP, place, m);
  const clientStays = hostClients ? kinWorkClientStays(shown, choices.projectClients) : null;
  const saving = changed.pending[itemKey] !== undefined;
  const notice = kinWorkItemNotice(changed, item);
  // Each control shows only where the host said it takes it (`view.can`).
  const act = canChange ? (action: KinWorkAction) => void changes.run(item, action, names) : null;
  const reword = view.can.edit ? act : null;
  const offer = kinWorkStatusOffer(view);
  const waitingOn = kinWorkAssignees({
    orgs,
    orgId,
    people,
    joined,
    invited,
    names,
    current: view.waitingOn,
  });
  const giveTo = () =>
    navigation.navigate("KinWorkAssign", { environmentId, orgId, task: itemKey });
  const handBack = () =>
    navigation.navigate("KinWorkHandBack", {
      environmentId,
      orgId,
      task: itemKey,
      to: view.handBackTo ?? "",
    });
  const step = kinNextStep({ item: shown, view, names, now, change: act !== null, give: canGive });
  const brief = kinTaskBrief({
    view,
    step,
    edit: reword !== null,
    versions: kinNotesVersions(item, names, now).length,
  });
  const onStep = (id: KinNextStepAct) => {
    if (id === "openWaiting" && step.waiting !== null)
      return navigation.navigate("KinChat", {
        environmentId,
        orgId,
        chatId: step.waiting.chatId,
        message: step.waiting.messageId,
      });
    if (id === "give") return giveTo();
    if (id === "handBack") return handBack();
    if (act === null) return;
    if (id === "keep") return act({ type: "confirm" });
    if (id === "decline") return act({ type: "decline" });
    act({ type: "state", state: id === "done" ? "done" : "open" });
  };
  const openParty = () =>
    openRecord("KinClient", { environmentId, orgId, party: view.party?.key ?? "" });
  const openProject = () =>
    openRecord("KinProject", { environmentId, orgId, project: view.project?.key ?? "" });
  const { edit } = changed;
  const moved = edit === null ? null : kinWorkEditMoved(edit, item);
  // Rename retypes the title at the top; the brief's Edit keeps the reader where the brief is.
  const retitling = edit !== null && edit.part !== "brief";
  const briefBox = (typing: KinWorkEdit) => (
    <KinWorkFieldBox label={KIN_TASK_RECORD.brief} input={briefField}>
      <TextInput
        ref={briefField}
        accessibilityLabel={KIN_TASK_RECORD.brief}
        value={typing.notes}
        editable={!saving}
        // Opened from the brief's own Edit: the words go there, not into the title.
        autoFocus={typing.part !== "title"}
        multiline
        maxLength={KIN_WORK_NOTES_MAX}
        onChangeText={(notes) => changes.setEdit({ notes })}
        textAlignVertical="top"
        placeholder={KIN_WORK_NEW_COPY.notesPlaceholder}
        placeholderTextColorClassName="accent-placeholder"
        className="min-h-24 font-sans text-base text-foreground"
      />
    </KinWorkFieldBox>
  );
  const editFoot = (typing: KinWorkEdit) => (
    <>
      {[
        moved?.title == null || typing.part === "brief" ? null : KIN_WORK_COPY.nowSays(moved.title),
        moved?.notes == null || typing.part === "title"
          ? null
          : `${KIN_TASK_RECORD.briefMoved} ${moved.notes}`,
      ].map((line) =>
        line === null ? null : (
          <Text key={line} textRole="footnote" className="px-2 text-foreground-muted">
            {line}
          </Text>
        ),
      )}
      <View className="flex-row gap-2 px-2">
        <Button
          tone="primary"
          size="compact"
          label={KIN_WORK_COPY.save}
          loading={saving}
          disabled={saving || typing.title.trim() === ""}
          onPress={() => void saveEdit()}
        />
        <Button
          tone="secondary"
          size="compact"
          label={KIN_WORK_COPY.cancel}
          disabled={saving}
          onPress={changes.cancelEdit}
        />
      </View>
    </>
  );
  const saveEdit = async () => {
    if (saving || edit === null || edit.title.trim() === "") return;
    if (await changes.saveEdit(item, names)) appAtomRegistry.refresh(itemAtom);
  };
  const briefBy = kinBriefBy(shown, names, now);
  const chip = kinRecordChip(shown, view, names, now);
  const withView = kinTaskWith({
    item: shown,
    names,
    edit: view.can.edit,
    change: act !== null,
    joined,
    invited,
  });
  const peopleRows = kinTaskPeopleRows({
    item: shown,
    view,
    names,
    give: canGive,
    with: withView,
  });
  const origin = kinTaskOrigin(shown, names, now);
  const putOn = () =>
    navigation.navigate("KinWorkAssign", { environmentId, orgId, task: itemKey, with: "yes" });
  const leave = async (action: KinWorkAction) => {
    const viewer = names.me;
    const me = kinAccessMeAtom(connectionAtomRuntime, environmentId);
    if (!canChange || viewer === null || appAtomRegistry.get(me)?.personId !== viewer) return;
    if (!(await changes.run(item, action, names))) return;
    if (appAtomRegistry.get(me)?.personId !== viewer) return;
    const { notice, answers } = changes.getState();
    const answer = answers[item.key];
    if (notice?.kind === "saved" && notice.key === item.key && answer !== undefined)
      appAtomRegistry.set(kinTaskLeftAtom, {
        environmentId,
        orgId,
        viewer,
        recordId: answer.recordId,
        key: answer.key,
        rev: answer.rev,
        undo: notice.undo,
        text: notice.text,
      });
    // They may no longer see it: Tasks says so, with its Undo. Nothing typed here is theirs to keep.
    leaveUnasked();
    back();
  };
  const setWith = (said: "removed" | "left", key: string) => {
    const who = withView.people.find((one) => one.key === key)?.principal;
    if (who === undefined) return;
    const action = { type: "alsoOn" as const, alsoOn: kinTaskWithout(shown, who), who, said };
    if (said === "left") void leave(action);
    else act?.(action);
  };
  const controls = kinTaskControls({
    view,
    change: act !== null,
    give: canGive,
    step: step.acts,
  });
  // Who has it and when it is due sit on the card, one tap each, wherever it names its holder.
  const holderOnCard =
    step.kind === "yours" || step.kind === "held" || step.kind === "late" || step.kind === "agent";
  const due = kinTaskDue({ view, edit: reword !== null });
  const setLine = kinTaskSetLine({ view, with: withView.people });
  const dated = view.due !== null;
  const repeats = act !== null && view.can.repeat === true && !view.closed;
  const milestoneChoices = item.milestoneChoices ?? [];
  const hasSteps = view.steps !== null && (view.steps.items.length > 0 || stepDraft.trim() !== "");
  const stepsVisible = view.steps !== null && (hasSteps || showSteps);
  const canAddStep = view.steps !== null && !stepsVisible && act !== null && view.steps.editable;
  // Unlinked milestones stay in the overflow menu until linked or explicitly revealed.
  const milestonePlace =
    item.milestone === undefined && !(canChange && milestoneChoices.length > 0)
      ? null
      : item.tasks !== undefined
        ? "work"
        : item.milestone !== undefined || item.automaticMilestone === true || showMilestone
          ? "page"
          : "menu";
  const milestoneLinks = (
    <MilestoneLinks
      key={item.key}
      target={props}
      item={item}
      editable={canChange}
      disabled={saving}
      onOpen={(key) => openRecord("KinWorkItem", { environmentId, orgId, task: key })}
    />
  );
  const discussChat = item.discussion?.chatId;
  const discussCard = kinTaskDiscussCard({
    discussion: item.discussion,
    owner: item.owner,
    state: view.state,
    me: names.me,
    canDiscuss,
    now,
    // The inbox is live; the page is as of its last read.
    live: discussChat == null ? null : (chatsLive.get(String(discussChat)) ?? null),
    nameOf: (who) => kinWorkActorName(who, names),
  });
  // The less-used moves; each is here only where the host takes it from this viewer.
  // On a solo task, Discuss already offers direct chats alongside the teammate picker.
  const moreItems: ReadonlyArray<AppBarMenuItem> = [
    ...(reword === null
      ? []
      : [
          {
            id: "rename",
            title: KIN_TASK_RECORD.rename,
            onPress: () => changes.startEdit(item, "title"),
          },
          {
            id: "brief",
            title: view.notes === null ? KIN_TASK_RECORD.addBrief : KIN_TASK_RECORD.editBrief,
            onPress: () => changes.startEdit(item, "brief"),
          },
        ]),
    ...(canAddStep
      ? [
          {
            id: "add-step",
            title: KIN_WORK_STEPS.add,
            onPress: () => setShowSteps(true),
          },
        ]
      : []),
    ...(milestonePlace === "menu"
      ? [
          {
            id: "milestone",
            title: m(KIN_WORK_MILESTONE.label),
            onPress: () => setShowMilestone(true),
          },
        ]
      : []),
    ...(canLink && view.can.links === true
      ? [
          {
            id: "add-link",
            title: KIN_TASK_LINK.add,
            onPress: askLink,
          },
        ]
      : []),
    {
      id: "details",
      title: showMore ? KIN_TASK_RECORD.hideDetails : KIN_TASK_RECORD.moreDetails,
      onPress: () => setShowMore((open) => !open),
    },
    ...(discussCard?.kind === "solo" ? [] : asker.menu),
    ...(pinActions.canPin
      ? [{ id: "pin-to-chat", title: KIN_PINS_COPY.pinToChat, onPress: () => setPinning(true) }]
      : []),
    ...(controls.menu.handBack
      ? [{ id: "hand-back", title: KIN_WORK_HAND_BACK.button, onPress: handBack }]
      : []),
    ...(controls.menu.takeBack
      ? [
          {
            id: "take-back",
            title: kinWorkTakeLabel(item, names),
            onPress: () => void changes.run(item, { type: "takeBack" }, names),
          },
        ]
      : []),
    ...(controls.menu.drop && act !== null
      ? [
          {
            id: "dropped",
            title: KIN_TASK_RECORD.drop,
            subtitle: KIN_TASK_RECORD.dropNote,
            destructive: true,
            onPress: () => act({ type: "state", state: "dropped" }),
          },
          ...(!item.can?.undoPromise
            ? []
            : [
                {
                  id: "mistake",
                  title: m(KIN_CHAT_AGREEMENT.mistake),
                  onPress: () => act({ type: "state", state: "dropped", mistaken: true }),
                },
              ]),
        ]
      : []),
  ];
  const menus: ReadonlyArray<AppBarMenu> =
    moreItems.length === 0 || saving
      ? []
      : [{ title: KIN_TASK_RECORD.more, icon: "ellipsis", items: moreItems }];
  const pages = kinTaskEarlier(item, older);
  const activity = kinTaskActivity(
    { changes: pages.changes },
    names,
    now,
    // The card on top quotes it already when it is all there is to say.
    step.words === view.reason ? null : view.reason,
  );
  const notesFold = kinTaskActivityFold(activity, { open: notesOpen, older: pages.older });
  // A task's notes live in its chat now: an earlier page is its changes alone.
  const loadOlder = async () => {
    const { changesBeforeSeq } = pages.read();
    const outcome = await readOlder({
      environmentId,
      input: {
        orgId,
        key: itemKey,
        ...(changesBeforeSeq === undefined ? {} : { changesBeforeSeq }),
      },
    });
    if (AsyncResult.isFailure(outcome)) return;
    setOlder(pages.next(outcome.value));
  };
  const showEarlier = () => {
    if (notesFold.earlier?.loads === true) void loadOlder();
    setNotesOpen(true);
  };
  const connected = host._tag === "host" && host.connected;
  // Acknowledgements like “Reopened” never push the page down. Step and people undos stay inline.
  const undoToast =
    !props.inline &&
    notice !== null &&
    notice.kind === "saved" &&
    (notice.undo === null || kinWorkUndoInToast(notice)) ? (
      <KinTasksUndoToast
        key={`${notice.key}:${shown.rev}`}
        text={notice.text}
        bottom={null}
        onUndo={
          saving || !canChange || notice.undo === null
            ? null
            : () => {
                if (changes.getState().notice === notice) void changes.undo(names, item);
              }
        }
        onDismiss={() => {
          if (changes.getState().notice === notice) changes.dismiss();
        }}
      />
    ) : null;
  const footer =
    undoToast === null
      ? undefined
      : {
          node: (
            <View>
              {undoToast}
              <View style={{ height: Math.max(insets.bottom, 12) }} />
            </View>
          ),
          bottomInset: Math.max(insets.bottom, 12),
        };
  const taskContent = (
    <>
      {props.inline && menus.length > 0 ? (
        <View className="flex-row flex-wrap items-center gap-2">
          <KinSpaceInlineMenus menus={menus} />
        </View>
      ) : null}
      <View className="gap-2.5 px-1">
        <View className="flex-row flex-wrap items-center gap-2">
          {act !== null && controls.page.status !== null ? (
            <KinWorkStatusRow
              view={view}
              offer={offer}
              status={controls.page.status}
              people={[...waitingOn.people, ...waitingOn.leads]}
              disabled={saving}
              onAct={act}
            >
              <KinRecordChip tone={chip.tone} label={chip.label} />
            </KinWorkStatusRow>
          ) : (
            <KinRecordChip tone={chip.tone} label={chip.label} />
          )}
          {view.urgent && !view.closed ? <KinUrgentFlag /> : null}
          {view.heading === "Task" ? null : (
            <Text textRole="footnote" className="text-foreground-muted">
              {view.heading}
            </Text>
          )}
        </View>
        {retitling || headingInBar === view.title ? null : (
          <Text
            textRole="title"
            accessibilityRole="header"
            selectable
            className="font-t3-medium text-foreground"
          >
            {view.title}
          </Text>
        )}
        {promise?.from == null ? null : source == null ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {promise.from}
          </Text>
        ) : (
          <ListActionRow
            label={promise.from}
            onPress={() =>
              navigation.navigate("KinChat", {
                environmentId,
                orgId,
                chatId: source.chatId,
                message: source.messageId,
              })
            }
          />
        )}
        {view.milestoneSummary === null ? null : (
          <Text textRole="body" className="text-foreground">
            {view.milestoneSummary}
          </Text>
        )}
        {retitling || setLine === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {setLine}
          </Text>
        )}
        {view.remarks.map((line) => (
          <Text key={line} textRole="footnote" className="text-foreground-muted">
            {line}
          </Text>
        ))}
      </View>
      <KinSinceLookedLine view={sinceLooked} onPress={jumpToHistory} className="px-1" />
      {edit === null || !retitling ? null : (
        <View className="gap-3">
          <ListSection>
            <KinWorkFieldBox label={"Title"} input={titleField}>
              <TextInput
                ref={titleField}
                accessibilityLabel="Title"
                value={edit.title}
                editable={!saving}
                autoFocus={edit.part === "title"}
                autoCapitalize="sentences"
                returnKeyType="done"
                onChangeText={(title) => changes.setEdit({ title })}
                textAlignVertical="center"
                placeholderTextColorClassName="accent-placeholder"
                className="min-h-8 font-sans text-base text-foreground"
              />
              {kinWorkTitleCount(edit.title) === null ? null : (
                <Text
                  textRole="footnote"
                  className={
                    kinWorkTitleTooLong(edit.title)
                      ? "text-danger-foreground tabular-nums"
                      : "text-foreground-muted tabular-nums"
                  }
                >
                  {kinWorkTitleCount(edit.title)}
                </Text>
              )}
            </KinWorkFieldBox>
            {edit.part === "title" ? null : briefBox(edit)}
          </ListSection>
          {editFoot(edit)}
        </View>
      )}
      <KinNextStep
        step={step}
        busy={saving}
        onAct={onStep}
        head={
          !holderOnCard && due === null ? undefined : (
            <ListSection>
              {!holderOnCard || step.who === null ? null : peopleRows.held.opens ? (
                <ListRow
                  leading={<KinAvatar avatar={step.who.avatar} size="mini" />}
                  label={`${step.who.name} ${step.line}`}
                  disabled={saving}
                  onPress={giveTo}
                />
              ) : (
                <ListRowLayout
                  leading={<KinAvatar avatar={step.who.avatar} size="mini" />}
                  label={`${step.who.name} ${step.line}`}
                />
              )}
              {due === null ? null : due.opens && reword !== null ? (
                <KinDayField
                  icon="clock"
                  label={KIN_TASK_RECORD.due}
                  day={view.dueDay}
                  // A timed date has no one day to mark, so the row says it as it is.
                  {...(view.due !== null && view.dueDay === null
                    ? { detail: capital(view.due) }
                    : {})}
                  none={KIN_WORK_COPY.noDate}
                  zone={names.zone}
                  now={now}
                  disabled={saving}
                  onPick={(day) => reword({ type: "due", day })}
                />
              ) : (
                <ListRowLayout
                  icon="clock"
                  label={due.label}
                  {...(due.late ? { tone: "danger" as const } : {})}
                />
              )}
            </ListSection>
          )
        }
        footnote={
          step.acts.some((one) => one.id === "done" || one.id === "reopen") ? view.leadNote : null
        }
      />
      {notice === null || undoToast !== null ? null : (
        <KinWorkNoticeLine
          notice={notice}
          saving={saving}
          onUndo={() => void changes.undo(names, item)}
          onDismiss={changes.dismiss}
        />
      )}
      {edit !== null && edit.part === "brief" ? (
        <View className="gap-3">
          <ListSection title={KIN_TASK_RECORD.brief}>{briefBox(edit)}</ListSection>
          {editFoot(edit)}
        </View>
      ) : edit !== null || brief === null ? null : (
        <View className="gap-2">
          <ListSection
            title={KIN_TASK_RECORD.brief}
            {...(reword === null
              ? {}
              : {
                  trailing: (
                    <Button
                      tone="text"
                      size="compact"
                      label={KIN_TASK_RECORD.edit}
                      accessibilityLabel={KIN_TASK_RECORD.editBrief}
                      onPress={() => changes.startEdit(item, "brief")}
                    />
                  ),
                })}
          >
            <View className="gap-2.5 px-4 py-3.5">
              {brief.words && view.notes !== null ? (
                <Text textRole="body" selectable className="text-foreground">
                  {view.notes}
                </Text>
              ) : null}
              {briefBy === null ? null : (
                <View className="flex-row items-center gap-1.5">
                  {briefBy.avatar === null ? null : (
                    <KinAvatar avatar={briefBy.avatar} size="mini" />
                  )}
                  <Text textRole="footnote" className="text-foreground-muted">
                    {briefBy.name}, {briefBy.when}
                  </Text>
                </View>
              )}
            </View>
          </ListSection>
          <KinNotesVersions
            item={item}
            names={names}
            now={now}
            busy={saving}
            onRestore={act === null ? null : (notes) => act({ type: "edit", notes })}
          />
        </View>
      )}
      {discussCard === null || edit !== null ? null : (
        <KinTaskDiscussRow
          card={discussCard}
          busy={discuss.busy}
          onOpen={() => discuss.open(discussCard)}
        />
      )}
      {props.inline ? null : <KinRecordFields target={props} record={itemKey} list="work" />}
      {view.tasks === null ? null : (
        <ListSection title={m(KIN_WORK_MILESTONE.tasks)}>
          {view.tasks.length === 0 ? (
            <ListRowLayout label={m(KIN_WORK_MILESTONE.noTasks)} disabled />
          ) : (
            view.tasks.map((row) => (
              <KinWorkTaskRow
                key={row.key}
                row={row}
                saving={false}
                inset
                discussion={rowChat(row.key)}
                onAct={null}
                onPress={() => openRecord("KinWorkItem", { environmentId, orgId, task: row.key })}
              />
            ))
          )}
        </ListSection>
      )}
      {milestonePlace === "work" ? milestoneLinks : null}
      {stepsVisible && view.steps !== null ? (
        <KinTaskSteps
          steps={view.steps}
          draft={stepDraft}
          onDraft={setStepDraft}
          disabled={saving}
          autoFocus={showSteps && view.steps.items.length === 0}
          onTick={
            act === null || !view.steps.editable
              ? null
              : (index, title, done) => act({ type: "tick", index, title, done })
          }
          onChange={
            act === null || !view.steps.editable
              ? null
              : (steps, said) => act({ type: "steps", steps, said })
          }
        />
      ) : null}
      {milestonePlace === "page" ? milestoneLinks : null}
      {!showMore ? null : (
        <ListSection
          title={KIN_TASK_RECORD.details}
          trailing={
            <Button
              tone="text"
              size="compact"
              label={KIN_TASK_RECORD.hideDetails}
              onPress={() => setShowMore(false)}
            />
          }
          {...(origin === null ? {} : { footer: origin })}
        >
          {peopleRows.with === null ? null : (
            <KinTaskWithRow
              value={peopleRows.with.value}
              opens={peopleRows.with.opens}
              with={withView}
              saving={saving}
              onAdd={putOn}
              onRemove={(key) => setWith("removed", key)}
              onLeave={() => {
                const me = withView.people.find((one) => one.act === "leave");
                if (me !== undefined) setWith("left", me.key);
              }}
            />
          )}
          {act === null || view.steps?.editable !== true || view.closed ? null : (
            <KinWorkToggleRow
              icon={KIN_URGENT_SYMBOL}
              label={KIN_WORK_URGENT.label}
              value={view.urgent}
              disabled={saving}
              onValueChange={(urgent) => act({ type: "urgent", urgent })}
            />
          )}
          {view.repeat === null && !(repeats && dated) ? null : repeats &&
            (dated || view.repeat !== null) ? (
            saving ? (
              <ListRowLayout
                icon="arrow.clockwise"
                label={KIN_WORK_REPEAT.label}
                detail={view.repeat?.text ?? KIN_WORK_REPEAT.never}
                disabled
                accessory={
                  <SymbolView
                    name="chevron.right"
                    size={16}
                    tintColorClassName="accent-chevron"
                    type="monochrome"
                    weight="semibold"
                  />
                }
              />
            ) : (
              <Menu
                title={KIN_WORK_REPEAT.label}
                accessibilityRole="button"
                accessibilityLabel={KIN_WORK_REPEAT.menu(view.repeat?.text ?? null)}
                actions={[
                  ...(dated
                    ? KIN_WORK_REPEAT.choices.map((choice, index) => ({
                        id: `repeat:${index}`,
                        title: choice.label,
                        state: kinSameRepeat(choice.rule, view.repeat?.rule ?? null)
                          ? ("on" as const)
                          : ("off" as const),
                      }))
                    : []),
                  ...(view.repeat === null
                    ? []
                    : [{ id: "repeat:stop", title: KIN_WORK_REPEAT.stop }]),
                ]}
                onPressAction={({ nativeEvent: { event } }) => {
                  if (saving) return;
                  if (event === "repeat:stop") return act({ type: "repeat", rule: null });
                  const index = Number(event.replace("repeat:", ""));
                  const choice = KIN_WORK_REPEAT.choices[index];
                  if (choice !== undefined) act({ type: "repeat", rule: choice.rule });
                }}
              >
                <View pointerEvents="none">
                  <ListRowLayout
                    icon="arrow.clockwise"
                    label={KIN_WORK_REPEAT.label}
                    detail={view.repeat?.text ?? KIN_WORK_REPEAT.never}
                    disabled={saving}
                    accessory={
                      <SymbolView
                        name="chevron.right"
                        size={16}
                        tintColorClassName="accent-chevron"
                        type="monochrome"
                        weight="semibold"
                      />
                    }
                  />
                </View>
              </Menu>
            )
          ) : (
            <ListRowLayout
              icon="arrow.clockwise"
              label={KIN_WORK_REPEAT.label}
              detail={view.repeat?.text ?? KIN_WORK_REPEAT.never}
            />
          )}
          {!hostClients ? null : act === null || !view.can.project ? (
            view.project === null ? null : (
              <ListRow
                icon="folder"
                label={KIN_WORK_NEW_COPY.projectLabel}
                description={view.project.title}
                onPress={openProject}
              />
            )
          ) : (
            <KinWorkPlacePicker
              target={props}
              noun="project"
              icon="folder"
              label={KIN_WORK_NEW_COPY.projectLabel}
              held={view.project}
              wrapHeld
              choices={choices.projects}
              done={choices.doneProjects}
              forTask
              clearable={view.can.clearProject}
              disabled={saving}
              onPick={(project) => act({ type: "place", project })}
              onOpen={openProject}
            />
          )}
          {!hostClients ? null : act === null || !view.can.party ? (
            view.party === null ? null : opensClients ? (
              <ListRow
                icon="person.crop.circle"
                label={KIN_WORK_NEW_COPY.clientLabel}
                description={
                  view.side === "theirs"
                    ? `${view.party.title}\n${KIN_WORK_NEW_COPY.sideTheirs}`
                    : view.party.title
                }
                onPress={openParty}
              />
            ) : (
              <ListRowLayout
                icon="person.crop.circle"
                label={KIN_WORK_NEW_COPY.clientLabel}
                description={
                  view.side === "theirs"
                    ? `${view.party.title}\n${KIN_WORK_NEW_COPY.sideTheirs}`
                    : view.party.title
                }
              />
            )
          ) : (
            <KinWorkPlacePicker
              target={props}
              noun="client"
              icon="person.crop.circle"
              label={KIN_WORK_NEW_COPY.clientLabel}
              held={view.party}
              wrapHeld
              choices={choices.clients}
              forTask
              disabled={saving}
              onPick={(party) => act({ type: "place", party })}
              onOpen={openParty}
              side={{ value: view.side, onPick: (side) => act({ type: "place", side }) }}
            />
          )}
          {clientStays === null ? null : (
            <Text textRole="footnote" className="px-4 pb-3 text-foreground-muted">
              {clientStays}
            </Text>
          )}
          {repeats || view.repeat === null ? null : (
            <ListRowLayout
              icon="arrow.clockwise"
              label={KIN_WORK_REPEAT.label}
              detail={view.repeat.text}
            />
          )}
          {!hostClients ? null : (
            <KinWorkAudienceRow
              environmentId={environmentId}
              orgId={orgId}
              itemKey={item.key}
              view={view}
              names={names}
              disabled={saving}
              onMark={act === null ? null : (on) => act({ type: "private", private: on })}
            />
          )}
        </ListSection>
      )}
      <View
        onLayout={(event) => {
          historyY.current = event.nativeEvent.layout.y;
        }}
      >
        <KinActivity
          lines={notesFold.lines}
          note={view.historyNote}
          earlier={
            notesFold.earlier === null
              ? null
              : {
                  label: notesFold.earlier.label,
                  disabled: notesFold.earlier.loads && !connected,
                  onPress: showEarlier,
                }
          }
          {...(notesFold.hide === null
            ? {}
            : { hide: { label: notesFold.hide, onPress: () => setNotesOpen(false) } })}
          {...(item.projectNote === undefined
            ? {}
            : { projectNote: kinProjectNoteLine(item.projectNote, names, now) })}
          onOpenProject={(project) => openRecord("KinProject", { environmentId, orgId, project })}
        />
      </View>
      {linkedSection(
        shown,
        view.links,
        canLink && view.can.links === true && view.links.length > 0,
      )}
      {discuss.solo === null ? null : (
        <KinTaskDiscussPicker
          solo={discuss.solo}
          people={people}
          names={names}
          busy={discuss.busy}
          agents={asker.agents}
          onAgent={asker.open}
          onTeammate={discuss.withTeammate}
          onClose={discuss.closePicker}
        />
      )}
      {pinning ? (
        <KinPinToChatSheet
          environmentId={environmentId}
          orgId={orgId}
          recordKey={item.key}
          recordTitle={view.title}
          onClose={() => setPinning(false)}
        />
      ) : null}
    </>
  );
  if (props.inline) return <View className="gap-4">{taskContent}</View>;
  return (
    <KinWorkFrame
      // The page's own title says which task; the bar names the kind, as Client and Project do.
      title={view.heading}
      onBack={back}
      menus={menus}
      form={edit !== null}
      // Rename opens at the top, wherever the page was scrolled to; the brief edits in place.
      showTop={edit !== null && edit.part !== "brief" ? edit.key : null}
      scrollRef={scrollRef}
      {...(footer === undefined ? {} : { footer })}
    >
      {taskContent}
    </KinWorkFrame>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A task someone marked urgent, beside where it stands. */
function KinUrgentFlag() {
  return (
    <View className="flex-row items-center gap-1">
      <SymbolView
        name={KIN_URGENT_SYMBOL}
        size={12}
        tintColorClassName="accent-warning-foreground"
        type="monochrome"
      />
      <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
        {KIN_WORK_URGENT.label}
      </Text>
    </View>
  );
}

/**
 * A task's checklist: a tap on a box ticks it; a step is added at the foot and removed with its
 * cross. Ticking every step leaves the task open: done is still the top card's to say.
 */
function KinTaskSteps(props: {
  readonly steps: KinWorkStepsView;
  /** Held by the page, so leaving with a step typed asks first. */
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  readonly disabled: boolean;
  readonly autoFocus?: boolean;
  readonly onTick: ((index: number, title: string, done: boolean) => void) | null;
  readonly onChange:
    | ((
        steps: ReadonlyArray<{ readonly title: string; readonly done: boolean }>,
        said: "added" | "removed",
      ) => void)
    | null;
}) {
  const { steps, onTick, onChange, draft, onDraft: setDraft } = props;
  const m = useMessages();
  const [allOpen, setAllOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const held = steps.items.map((item) => ({ title: item.title, done: item.done }));
  const problem = draft.trim() === "" ? null : kinWorkStepProblem(draft, held.length);
  const fold = kinTaskStepsFold(steps.items, {
    cap: KIN_TASK_STEPS_SHOWN.phone,
    allOpen,
    doneOpen,
  });
  const add = () => {
    const title = draft.trim();
    if (onChange === null || props.disabled || title === "" || problem !== null) return;
    onChange([...held, { title, done: false }], "added");
    setDraft("");
  };
  const row = (item: KinWorkStepsView["items"][number]) => (
    <View key={`${item.index}:${item.title}`} className="min-h-12 flex-row items-center">
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: item.done, disabled: onTick === null }}
        accessibilityLabel={onTick === null ? item.title : item.label}
        disabled={onTick === null || props.disabled}
        onPress={() => onTick?.(item.index, item.title, !item.done)}
        className="min-w-0 flex-1 flex-row items-center gap-3 py-3 pl-4 active:opacity-60"
      >
        <SymbolView
          name={item.done ? "checkmark.circle.fill" : "circle"}
          size={20}
          tintColorClassName={item.done ? "accent-icon" : "accent-icon-muted"}
          type="monochrome"
        />
        <Text
          textRole="body"
          className={cn(
            "min-w-0 flex-1",
            item.done ? "text-foreground-muted line-through" : "text-foreground",
          )}
        >
          {item.title}
        </Text>
      </Pressable>
      {onChange === null ? (
        <View className="w-4" />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${KIN_WORK_STEPS.remove}: ${item.title}`}
          disabled={props.disabled}
          hitSlop={8}
          onPress={() =>
            onChange(
              held.filter((_, index) => index !== item.index),
              "removed",
            )
          }
          className="px-4 py-3 active:opacity-60"
        >
          <SymbolView
            name="xmark"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      )}
    </View>
  );
  return (
    <View className="gap-2">
      <ListSection
        // No steps yet: "Add a step" is enough, without a heading over nothing.
        {...(steps.count === null ? {} : { title: `${KIN_WORK_STEPS.title} · ${steps.count}` })}
      >
        {fold.open.map(row)}
        {fold.more === null ? null : (
          <ListRow
            icon={allOpen ? "chevron.up" : "chevron.down"}
            label={fold.more}
            onPress={() => setAllOpen(!allOpen)}
          />
        )}
        {onChange === null ? null : (
          <View className="min-h-12 flex-row flex-wrap items-center gap-2 px-4 py-2">
            <TextInput
              accessibilityLabel={KIN_WORK_STEPS.add}
              value={draft}
              editable={!props.disabled}
              autoFocus={props.autoFocus === true}
              autoCapitalize="sentences"
              returnKeyType="done"
              submitBehavior="submit"
              onChangeText={setDraft}
              onSubmitEditing={add}
              placeholder={KIN_WORK_STEPS.placeholder}
              placeholderTextColorClassName="accent-placeholder"
              className="min-h-11 min-w-28 flex-1 font-sans text-base text-foreground"
            />
            <Button
              tone="text"
              size="compact"
              label={m(msg("Add step"))}
              disabled={props.disabled || draft.trim() === "" || problem !== null}
              onPress={add}
            />
          </View>
        )}
      </ListSection>
      {problem === null ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="px-2 text-danger-foreground">
          {problem}
        </Text>
      )}
      {fold.done === null ? null : (
        <ListSection>
          <RowPressable
            accessibilityRole="button"
            accessibilityLabel={fold.done.label}
            accessibilityState={{ expanded: fold.done.open }}
            onPress={() => setDoneOpen(!doneOpen)}
            className="bg-grouped-card"
          >
            <ListRowLayout
              icon="checkmark.circle"
              label={fold.done.label}
              accessory={
                <SymbolView
                  name={fold.done.open ? "chevron.up" : "chevron.down"}
                  size={13}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              }
            />
          </RowPressable>
          {fold.done.items.map(row)}
        </ListSection>
      )}
      {steps.allDone === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {steps.allDone}
        </Text>
      )}
    </View>
  );
}

/** Where the task stands for this viewer, in one word or two, above its title. */
function KinRecordChip(props: { readonly tone: KinRecordChipTone; readonly label: string }) {
  const look = CHIP[props.tone];
  return (
    <View className={cn("flex-row items-center gap-1.5 rounded-full px-2.5 py-1", look.box)}>
      <SymbolView name={look.icon} size={13} tintColorClassName={look.tint} />
      <Text textRole="footnote" className={cn("font-t3-medium", look.text)}>
        {props.label}
      </Text>
    </View>
  );
}

/** Who did what to the task and when, oldest first. */
function KinActivity(props: {
  readonly lines: ReadonlyArray<KinActivityLine>;
  readonly note: string | null;
  /** The fold over earlier Activity: opens the rest in place, reading a page once all held show. */
  readonly earlier: {
    readonly label: string;
    readonly disabled: boolean;
    readonly onPress: () => void;
  } | null;
  readonly hide?: { readonly label: string; readonly onPress: () => void };
  readonly projectNote?: ReturnType<typeof kinProjectNoteLine>;
  readonly onOpenProject: (key: KinRecordKey) => void;
}) {
  const m = useMessages();
  const pinned = props.projectNote;
  return (
    <View className="gap-3">
      <Text
        textRole="footnote"
        accessibilityRole="header"
        className="px-2 font-t3-medium text-foreground-muted"
      >
        {KIN_TASK_RECORD.activity}
      </Text>
      {props.note === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.note}
        </Text>
      )}
      {pinned === undefined ? null : (
        <View
          accessible
          accessibilityLabel={`${KIN_TASK_RECORD.fromProject}, ${pinned.project.title}. ${pinned.body}`}
          className="flex-row gap-2.5 px-1"
        >
          <View className="w-7 items-center pt-0.5">
            <SymbolView name="folder" size={15} tintColorClassName="accent-icon-muted" />
          </View>
          <View className="min-w-0 flex-1">
            <Text textRole="footnote" className="text-foreground-muted">
              <Text className="font-t3-medium text-foreground">{KIN_TASK_RECORD.fromProject} </Text>
              <Text
                accessibilityRole="link"
                className="text-foreground underline"
                onPress={() => props.onOpenProject(pinned.project.key)}
              >
                {pinned.project.title}
              </Text>
              {` · ${pinned.who}, ${pinned.when}`}
            </Text>
            <Text textRole="body" selectable className="mt-1 text-foreground">
              {pinned.body}
            </Text>
            {pinned.afterReading === null ? null : (
              <Text textRole="footnote" className="mt-1 text-foreground-muted">
                {m(KIN_FILES.savedAfterReading(pinned.afterReading))}
              </Text>
            )}
          </View>
        </View>
      )}
      {props.earlier === null && props.hide === undefined ? null : (
        <View className="flex-row flex-wrap px-1">
          {props.hide === undefined ? null : (
            <Button
              tone="text"
              size="compact"
              icon="chevron.up"
              label={props.hide.label}
              onPress={props.hide.onPress}
            />
          )}
          {props.earlier === null ? null : (
            <Button
              tone="text"
              size="compact"
              icon="chevron.down"
              label={props.earlier.label}
              disabled={props.earlier.disabled}
              onPress={props.earlier.onPress}
            />
          )}
        </View>
      )}
      {props.lines.length === 0 ? (
        pinned !== undefined ? null : (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {KIN_TASK_RECORD.noActivity}
          </Text>
        )
      ) : (
        props.lines.map((line) => (
          <View key={line.key} className="flex-row gap-2.5 px-1">
            <View className="w-7 items-center pt-0.5">
              <SymbolView
                name={ACTIVITY_SYMBOL[line.icon]}
                size={15}
                tintColorClassName="accent-icon-muted"
              />
            </View>
            <View className="min-w-0 flex-1">
              <Text textRole="footnote" className="text-foreground-muted">
                {line.who === null ? null : (
                  <Text className="font-t3-medium text-foreground">{line.who} </Text>
                )}
                {kinActivityTail(line)}
              </Text>
              {line.quote === null ? null : (
                <Text textRole="footnote" selectable className="mt-1 text-foreground">
                  “{line.quote}”
                </Text>
              )}
              {line.before === null && line.after === null ? null : (
                <KinBeforeAfter before={line.before} after={line.after} />
              )}
            </View>
          </View>
        ))
      )}
    </View>
  );
}

/** What a change replaced, struck through, over what it became; two lines each until tapped. */
function KinBeforeAfter(props: { readonly before: string | null; readonly after: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Before: ${props.before ?? "nothing"}. After: ${props.after ?? "nothing"}`}
      accessibilityHint={open ? "Shows two lines of each" : "Shows all of it"}
      onPress={() => setOpen(!open)}
      className="mt-1.5 gap-1 rounded-xl bg-grouped-card px-2.5 py-2"
    >
      {props.before === null ? null : (
        <Text
          textRole="footnote"
          numberOfLines={open ? undefined : 2}
          className="text-foreground-muted line-through"
        >
          {props.before}
        </Text>
      )}
      {props.after === null ? null : (
        <Text textRole="footnote" numberOfLines={open ? undefined : 2} className="text-foreground">
          {props.after}
        </Text>
      )}
    </Pressable>
  );
}

/** What just happened to the task: said quietly when it worked, plainly when it didn't. */
function KinWorkNoticeLine(props: {
  readonly notice: KinWorkNotice;
  readonly saving: boolean;
  readonly onUndo: () => void;
  readonly onDismiss: () => void;
}) {
  const { notice } = props;
  return (
    <Notice
      message={notice.text}
      tone={notice.kind === "failed" ? "danger" : "default"}
      {...(notice.kind === "saved" ? { icon: "checkmark.circle" as const } : {})}
      {...(notice.undo === null
        ? { onDismiss: props.onDismiss }
        : {
            action: { label: KIN_WORK_COPY.undo, onPress: props.onUndo, pending: props.saving },
          })}
    />
  );
}

/** Everything linked to an entry, both ways, by kind; then its pull requests, workers and pages. */
function KinWorkLinked(props: {
  readonly detail: KinRecordDetail;
  readonly links: ReadonlyArray<KinWorkLinkView>;
  readonly onOpen: (to: KinNotificationDestination) => void;
  readonly onOpenLink: (link: KinWorkLinkView) => void;
  readonly onOpenThread: (thread: NonNullable<KinWorkLinkView["thread"]>) => void;
  readonly named: (text: string) => string;
  /** Only where this viewer may change the entry's web links. */
  readonly onAddLink?: () => void;
  readonly onRemoveLink?: (link: KinWorkLinkView) => void;
}) {
  const rest = kinLinkedRest(props.links);
  const { onAddLink, onRemoveLink } = props;
  return (
    <KinLinkedSection
      item={props.detail}
      // Both pages show the entry's client, project and milestone in their rows already.
      parentsShown
      named={props.named}
      onOpen={props.onOpen}
    >
      {rest.length === 0 && onAddLink === undefined ? null : (
        <>
          {rest.map((link) => (
            <KinWorkLink
              key={link.key}
              link={link}
              onOpen={() => props.onOpenLink(link)}
              onOpenThread={props.onOpenThread}
              {...(onRemoveLink === undefined || link.removeUrl === undefined
                ? {}
                : { onRemove: () => onRemoveLink(link) })}
            />
          ))}
          {onAddLink === undefined ? null : (
            <ListActionRow label={KIN_TASK_LINK.add} onPress={onAddLink} />
          )}
        </>
      )}
    </KinLinkedSection>
  );
}

/** Opens a Linked row: a chat at its message, a record as a record link, a doc as a doc. */
export function useKinOpenLinked(target: KinWorkTarget) {
  const navigation = useNavigation();
  const openRecord = useKinWorkLink();
  const { environmentId, orgId } = target;
  return (to: KinNotificationDestination) =>
    to._tag === "chat"
      ? navigation.navigate("KinChat", {
          environmentId,
          orgId,
          chatId: to.chatId,
          ...(to.messageId === null ? {} : { message: to.messageId }),
        })
      : to._tag !== "record"
        ? undefined
        : to.kind === "client"
          ? openRecord("KinClient", { environmentId, orgId, party: to.key })
          : to.kind === "project"
            ? openRecord("KinProject", { environmentId, orgId, project: to.key })
            : to.kind === "doc"
              ? openRecord("KinDoc", { environmentId, orgId, doc: to.key })
              : openRecord("KinWorkItem", { environmentId, orgId, task: to.key });
}

/** What links to an entry or doc and what it links to, by kind; `children` follow the groups. */
export function KinLinkedSection(props: {
  readonly item: Parameters<typeof kinLinked>[0];
  readonly parentsShown: boolean;
  /** Kin's words about clients in the company's own name for them. */
  readonly named?: (text: string) => string;
  readonly onOpen: (to: KinNotificationDestination) => void;
  readonly children?: ReactNode;
}) {
  const grows = useKinTextGrows();
  const [expanded, setExpanded] = useState<ReadonlySet<KinLinkedGroupName>>(new Set());
  const linked = kinLinked(props.item, undefined, { expanded, parentsShown: props.parentsShown });
  const children = props.children ?? null;
  if (linked.groups.length === 0 && children === null && linked.unlisted === 0) return null;
  return (
    <ListSection
      title={KIN_TASK_RECORD.linked}
      {...(linked.unlisted === 0 ? {} : { footer: KIN_LINKED.unlisted(linked.unlisted) })}
    >
      {linked.groups.map((group) => (
        <View key={group.group}>
          <Text textRole="footnote" className="px-4 pt-3 text-foreground-muted">
            {(props.named ?? String)(KIN_LINKED.group[group.group])}
          </Text>
          {group.items.map((item) => {
            const title = item.title ?? KIN_LINKED.message;
            const { open } = item;
            const row = (
              <View className="min-w-0 flex-row gap-2 px-4 py-3">
                {item.number === null ? null : (
                  <Text textRole="body" className="text-foreground-muted">
                    {item.number}
                  </Text>
                )}
                <Text
                  textRole="body"
                  numberOfLines={kinLines(1, grows)}
                  className="min-w-0 flex-1 text-foreground"
                >
                  {title}
                </Text>
                {item.deleted === true ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {KIN_DOCS.archived}
                  </Text>
                ) : null}
              </View>
            );
            return open === null ? (
              <View key={item.key} accessibilityLabel={title} className="bg-grouped-card">
                {row}
              </View>
            ) : (
              <RowPressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={[
                  item.number,
                  title,
                  item.deleted === true ? KIN_DOCS.archived : null,
                ]
                  .filter((part) => part !== null)
                  .join(", ")}
                onPress={() => props.onOpen(open)}
                className="bg-grouped-card"
              >
                {row}
              </RowPressable>
            );
          })}
          {group.more === 0 ? null : (
            <ListActionRow
              label={KIN_LINKED.more(group.more)}
              onPress={() => setExpanded(new Set([...expanded, group.group]))}
            />
          )}
        </View>
      ))}
      {children}
    </ListSection>
  );
}

function KinWorkLink(props: {
  readonly link: KinWorkLinkView;
  readonly onOpen: () => void;
  readonly onOpenThread: (thread: NonNullable<KinWorkLinkView["thread"]>) => void;
  readonly onRemove?: () => void;
}) {
  const { link } = props;
  const { thread } = link;
  const content = {
    icon: LINK_SYMBOL[link.kind],
    label: link.label,
    ...(link.detail === null ? {} : { description: link.detail }),
  };
  return (
    <>
      {link.open === null ? (
        <ListRowLayout {...content} />
      ) : (
        <ListRow {...content} onPress={props.onOpen} />
      )}
      {/* A lead's work opens its thread the way its task card does; a Kin-only app has no threads. */}
      {thread === null || KIN_ONLY ? null : (
        <ListActionRow
          label={KIN_WORK_COPY.openThread}
          onPress={() => props.onOpenThread(thread)}
        />
      )}
      {props.onRemove === undefined ? null : (
        <ListActionRow
          tone="danger"
          label={KIN_TASK_LINK.remove(link.label)}
          onPress={props.onRemove}
        />
      )}
    </>
  );
}

/** A list entry's history, as it read before tasks had Activity. */
function KinWorkHistory({ view }: { readonly view: KinWorkItemView }) {
  const stacked = useKinTimeStacks();
  if (view.history.length === 0) return null;
  return (
    <View className="gap-2 px-2">
      <Text textRole="footnote" className="text-foreground-muted">
        History
      </Text>
      {view.history.map((line) => (
        <View key={line.key} className={stacked ? "gap-0.5" : "flex-row gap-3"}>
          {/* A time keeps its width: "12:30 AM" never breaks before its M. */}
          <Text
            textRole="footnote"
            className={cn("text-foreground-muted", !stacked && "max-w-[50%] min-w-16")}
          >
            {line.when}
          </Text>
          <Text textRole="footnote" className={cn("text-foreground", !stacked && "min-w-0 flex-1")}>
            {line.text}
          </Text>
        </View>
      ))}
      {view.historyNote === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {view.historyNote}
        </Text>
      )}
    </View>
  );
}

function MilestoneLinks(props: {
  target: KinWorkTarget;
  item: KinRecordDetail;
  editable: boolean;
  disabled: boolean;
  onOpen: (key: string) => void;
}) {
  const m = useMessages();
  const links = useKinMilestoneLinks(props.target, props.item, m);
  const current = props.item.milestone;
  return (
    <ListSection
      {...(props.item.tasks === undefined ? { title: m(KIN_WORK_MILESTONE.label) } : {})}
    >
      {current === undefined ? null : (
        <ListRow label={current.title} onPress={() => props.onOpen(current.key)} />
      )}
      {links.note === null ? null : (
        <Text textRole="footnote" className="px-4 py-2 text-foreground-muted">
          {links.note}
        </Text>
      )}
      {!props.editable
        ? null
        : links.actions.map((action) => (
            <ListActionRow
              key={action.key ?? action.label}
              label={action.label}
              tone="accent"
              disabled={links.busy || props.disabled}
              onPress={action.run}
            />
          ))}
      {links.problem === null ? null : (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className="px-4 py-2 text-danger-foreground"
        >
          {links.problem}
        </Text>
      )}
    </ListSection>
  );
}
