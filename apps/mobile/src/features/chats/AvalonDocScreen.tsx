import { getComposerDraftSnapshot, setComposerDraftText } from "../../state/use-composer-drafts";
import { avalonDraftKey } from "./state/avalonDraftKey";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import { useAvalonFileClosed } from "./state/useAvalonFiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AVALON_RETRY, avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { avalonDocInTrash } from "@t3tools/client-runtime/avalon/avalonFiles";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  avalonDocFileId,
  avalonDocMarkdown,
  avalonImageSource,
  avalonImageText,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonLinkToOpen } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  AVALON_DOCS,
  AVALON_DOC_HOMES,
  AVALON_DOC_KIND_LABELS,
  avalonDocKindOf,
  avalonDocUnfiled,
  avalonDocChangeItem,
  avalonDocChangeLine,
  avalonDocDeletedLine,
  avalonDocCanEdit,
  avalonDocChat,
  avalonDocCopyText,
  avalonDocSuggestStarter,
  avalonDocPdfInput,
  avalonDocPieceKey,
  avalonDocPieces,
  avalonDocPrevious,
  avalonDocPrivacy,
  avalonDocRef,
  avalonDocCanRestore,
  avalonDocIsGeneratedFile,
  avalonDocRestoreOutcome,
  avalonDocSections,
  avalonPendingRefAtom,
  avalonPendingRefKey,
  type AvalonDocAsk,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  avalonDocLookedUpTo,
  avalonDocSinceLooked,
} from "@t3tools/client-runtime/avalon/avalonSinceLooked";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { AvalonOrgId, AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Linking from "expo-linking";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Fragment, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { File, Paths } from "expo-file-system";
import { Pressable, TextInput, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AVALON_ACTION_ICONS, type AvalonBarMenu } from "./components/avalonMenus";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { ListSection } from "../../components/ui/ListSection";
import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { Menu } from "./components/AvalonMenu";
import { Chip } from "../../components/ui/Chip";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { avalonDocLabelAction } from "@t3tools/client-runtime/avalon/avalonTemplates";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { shareFileFromSource } from "../../lib/shareFileFromSource";
import {
  SelectableMarkdownText,
  type MarkdownImageRenderer,
  type MarkdownImageSourceResolver,
} from "../../native/SelectableMarkdownText";
import { assetEnvironment } from "../../state/assets";
import { appAtomRegistry } from "../../state/atom-registry";
import { usePreparedConnection } from "../../state/session";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { ThreadMarkdownImage } from "../threads/ThreadMarkdownImage";
import { AvalonDocReadersRow } from "./components/AvalonDocReadersRow";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonDetailSkeleton } from "./components/AvalonSkeletons";
import { AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { AvalonDocFileRows } from "./components/AvalonDocFileRows";
import { AvalonLinkedSection, useAvalonOpenLinked } from "./components/AvalonLinkedSection";
import { avalonClient } from "./state/avalonClient";
import { AvalonFilesDoneToast } from "./components/AvalonFilesDoneToast";
import { AvalonUndoToast } from "./components/AvalonUndoToast";
import { useAvalonDocFile } from "./state/useAvalonDocFile";
import { useAvalonDocOpening } from "./state/useAvalonDocOpening";
import { useAvalonDoc } from "./state/useAvalonDocs";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { avalonHostConnected } from "./state/useAvalonHost";
import { useAvalonRetry } from "./state/useAvalonReconnect";
import { useAvalonInboxOf } from "./state/useAvalonInbox";
import {
  useAvalonPinnedDocLook,
  useAvalonRecordLooked,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { AvalonEmbedView } from "./widgets/AvalonEmbedView";
import { AvalonSinceLookedLine, useAvalonScreenVisible } from "./components/AvalonSinceLookedLine";
import {
  AVALON_DOC_EDIT_INITIAL,
  createAvalonDocEditController,
  createAvalonDocSectionArrival,
  exportAvalonDocMarkdown,
  isAvalonDocEditDirty,
} from "./avalonDocEditGuard";

export type AvalonDocParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The doc's short handle, such as `D-3`. */
  readonly doc: string;
  /** The section to arrive at. */
  readonly section?: string;
  /** An earlier version to read; the latest otherwise. */
  readonly v?: string;
  /** The long draft card it was opened from: its reader may read that version without Docs. */
  readonly card?: string;
  /** The version that was latest before a restore, which restoring again undoes. */
  readonly undo?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

export const avalonDocVersionParam = (raw: string | undefined): number | null => {
  const version = Number(raw);
  return raw !== undefined && Number.isSafeInteger(version) && version > 0 ? version : null;
};

const renderImageAsText: MarkdownImageRenderer = (image) => (
  <Text textRole="body" className="italic text-foreground-muted">
    {avalonImageText(image)}
  </Text>
);

/**
 * Where an image in a sentence loads from: a doc's own file through a URL the host mints for its
 * reader, and nothing for any other. An image on a line of its own is drawn by `renderImage`.
 */
function useAvalonDocImageSource(environmentId: EnvironmentId): MarkdownImageSourceResolver {
  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, { reportFailure: false });
  return async (image) => {
    const attachmentId = avalonDocFileId(image.href);
    if (attachmentId === null) return avalonImageSource();
    if (httpBaseUrl === null) throw new Error("The doc's image is unavailable offline");
    const result = await createUrl({
      environmentId,
      input: { resource: { _tag: "attachment", attachmentId } },
    });
    if (result._tag !== "Success") throw new Error("Could not authorize the doc's image");
    const uri = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
    if (uri === null) throw new Error("The doc's image URL is invalid");
    return { uri };
  };
}

/** Change is by hand for whoever may; else the owner level asks an agent and a teammate suggests. */
const sectionActions = (ownerLevel: boolean, byHand: boolean) => [
  { id: "ask", title: AVALON_DOCS.ask, image: AVALON_ACTION_ICONS.askAgent },
  {
    id: "change",
    title: avalonDocChangeItem({ byHand, ownerLevel }).label,
    image: AVALON_ACTION_ICONS.edit,
  },
  { id: "link", title: AVALON_DOCS.copyLink, image: AVALON_ACTION_ICONS.link },
  { id: "copy", title: AVALON_DOCS.copyText, image: AVALON_ACTION_ICONS.copy },
];

/** A doc as a document: who last changed it and how, then everything the agent wrote. */
export function AvalonDocScreen({ route }: StaticScreenProps<AvalonDocParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.doc));
  if (environmentId === null || orgId === null || key === null) {
    return (
      <AvalonWorkFrame title={gt`Doc`} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={gt`This link doesn't name a doc`}
          detail={gt`Open Files to find it.`}
        />
      </AvalonWorkFrame>
    );
  }
  return (
    <AvalonDocStates
      // A fresh screen per doc and version, so one's sections never serve another's.
      key={`${key}:${route.params.v ?? ""}:${route.params.card ?? ""}`}
      environmentId={environmentId}
      orgId={orgId}
      docKey={key}
      version={avalonDocVersionParam(route.params.v)}
      card={route.params.card === undefined ? null : AvalonWidgetId.make(route.params.card)}
      section={route.params.section ?? null}
      arrivalToken={route.params}
      undo={avalonDocVersionParam(route.params.undo)}
    />
  );
}

type DocTarget = AvalonWorkTarget & {
  readonly docKey: AvalonRecordKey;
  readonly version: number | null;
  readonly card?: AvalonWidgetId | null;
  readonly section: string | null;
  readonly arrivalToken: unknown;
  readonly undo: number | null;
};

function AvalonDocStates(props: DocTarget) {
  const m = useMessages();
  const closed = useAvalonFileClosed(props.environmentId);
  const navigation = useNavigation();
  const { state, refresh } = useAvalonDoc(props, props.docKey, props.version, props.card ?? null);
  const { retry, reconnecting } = useAvalonRetry(props.environmentId);
  const insets = useSafeAreaInsets();
  // Beside every state: a doc moved to Trash may close to its reader, and its Undo still stands.
  const done = (
    <AvalonFilesDoneToast
      over
      environmentId={props.environmentId}
      orgId={props.orgId}
      bottom={insets.bottom + 8}
      onUndone={refresh}
    />
  );
  if (state._tag === "ready")
    return (
      <>
        <AvalonDocBody {...props} doc={state.value} stale={state.stale} onRefresh={refresh} />
        {done}
      </>
    );
  return (
    <>
      <AvalonWorkFrame title="Doc" onBack={() => navigation.goBack()}>
        {state._tag === "loading" ? (
          <AvalonLoading
            label="Loading doc"
            onRetry={() => retry(refresh)}
            skeleton={<AvalonDetailSkeleton />}
          />
        ) : state._tag === "gone" ? (
          <EmptyState variant="plain" {...closed(AVALON_DOCS.gone)} />
        ) : state._tag === "private" ? (
          <EmptyState variant="plain" {...AVALON_DOCS.privateNow(state.by)} />
        ) : state._tag === "refused" ? (
          <EmptyState
            variant="plain"
            title={m(AVALON_DOCS.unavailable.title)}
            detail={m(AVALON_DOCS.unavailable.detail)}
          />
        ) : (
          <EmptyState
            variant="plain"
            {...AVALON_DOCS.failed}
            action={
              <Button
                tone="secondary"
                label={m(AVALON_RETRY)}
                loading={reconnecting}
                disabled={reconnecting}
                onPress={() => retry(refresh)}
              />
            }
          />
        )}
      </AvalonWorkFrame>
      {done}
    </>
  );
}

/** Restores a version after asking, and says in words why it couldn't when it can't. */
export function useAvalonDocRestore(
  target: AvalonWorkTarget,
  key: AvalonRecordKey,
  doc: AvalonDocDetail | null,
) {
  const { environmentId, orgId } = target;
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const permitted = useAtomValue(avalonClient.docRestore.permissionAtom(environmentId));
  const allowed = avalonDocCanRestore(doc, ownerLevel, permitted);
  const send = useAtomCommand(avalonClient.docRestore, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (version: number, latest: number): Promise<AvalonDocDetail | null> => {
    if (!avalonHostConnected(environmentId)) {
      setProblem(AVALON_DOCS.restoreOffline);
      return null;
    }
    setBusy(true);
    setProblem(null);
    const outcome = avalonDocRestoreOutcome(
      await send({ environmentId, input: { orgId, key, version, latest } }),
    );
    setBusy(false);
    if (outcome._tag === "restored") return outcome.doc;
    setProblem(outcome.text);
    return null;
  };
  return {
    allowed,
    busy,
    problem,
    dismiss: () => setProblem(null),
    run,
    /** Restores directly; version history is append-only so nothing is lost. */
    confirm: (version: number, latest: number, then: (doc: AvalonDocDetail) => void) => {
      void run(version, latest).then((doc) => {
        if (doc !== null) then(doc);
      });
    },
  };
}

/**
 * One section changed by hand: it saves against the section as opened (`avalonDocEditOpen`), however
 * the doc refreshes meanwhile, and its typed text is kept on any refusal. All start, switch,
 * reselect, close, and leave paths go through one guarded transition.
 */
function useAvalonDocEdit(target: AvalonWorkTarget, onSaved: () => void) {
  const { environmentId, orgId } = target;
  const send = useAtomCommand(avalonClient.docEditSection, { reportFailure: false });
  const [state, setState] = useState(AVALON_DOC_EDIT_INITIAL);
  const [controller] = useState(() => createAvalonDocEditController(setState));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- invalidates in-flight save completions on unmount
  useEffect(() => {
    controller.mount();
    return () => controller.dispose();
  }, [controller]);

  const confirmDiscard = (onConfirm: () => void) => {
    void Dialog.confirm({
      title: AVALON_DOCS.discard.title,
      cancelText: AVALON_DOCS.discard.keep,
      confirmText: AVALON_DOCS.discard.confirm,
      destructive: true,
      onConfirm,
    });
  };
  const transitionDeps = { confirmDiscard, makeRequestId: uuidv4 };

  return {
    editing: state.editing,
    busy: state.busy,
    problem: state.problem,
    saved: state.saved,
    dirty: isAvalonDocEditDirty(state.editing),
    dismissSaved: controller.dismissSaved,
    start: (doc: AvalonDocDetail, section: string, onOpened?: () => void) =>
      controller.transition(
        { kind: "open", doc, section, ...(onOpened === undefined ? {} : { onOpened }) },
        transitionDeps,
      ),
    type: controller.type,
    save: () =>
      controller.save({
        orgId,
        isConnected: () => avalonHostConnected(environmentId),
        send: (input) => send({ environmentId, input }),
        onSaved,
      }),
    cancel: () => controller.transition({ kind: "close" }, transitionDeps),
    guardLeave: (onProceed: () => void) =>
      controller.transition({ kind: "leave", onProceed }, transitionDeps),
  };
}

function AvalonDocBody(
  props: DocTarget & {
    readonly doc: AvalonDocDetail;
    readonly stale: boolean;
    readonly onRefresh: () => void;
  },
) {
  const gt = useGT();
  const navigation = useNavigation();
  const m = useMessages();
  const openRecord = useAvalonWorkLink();
  const openLinked = useAvalonOpenLinked(props);
  const { environmentId, orgId, doc } = props;
  const { party, project } = doc;
  const target = { environmentId, orgId };
  const { names } = useAvalonWorkDirectory(target, true);
  const inbox = useAvalonInboxOf(environmentId);
  const now = new Date(useNowMinuteMs());
  const visible = useAvalonScreenVisible();
  const isLatestView =
    props.version === null && props.card == null && doc.version.version === doc.latest.version;
  const pinnedLook = useAvalonPinnedDocLook(target, doc, isLatestView);
  const lookedUpTo = avalonDocLookedUpTo(doc, { isLatest: isLatestView });
  useAvalonRecordLooked(
    target,
    lookedUpTo === null ? null : { recordId: doc.recordId, upTo: lookedUpTo },
    visible && isLatestView && !props.stale,
  );
  const sinceLooked = !isLatestView
    ? null
    : avalonDocSinceLooked(doc, pinnedLook?.lookedAt, pinnedLook?.sinceLooked, names, now);
  const styles = useMarkdownPreviewStyles();
  const openLink = useOpenPullRequest();
  const restore = useAvalonDocRestore(target, doc.key, doc);
  const edit = useAvalonDocEdit(target, props.onRefresh);
  const file = useAvalonDocFile(target, doc, props.onRefresh);
  const sectionChanged = edit.dirty;
  useAvalonPreventRemove(sectionChanged || edit.busy, ({ data }) =>
    edit.guardLeave(() => navigation.dispatch(data.action)),
  );
  const canRender = useAtomValue(avalonClient.docRender.permissionAtom(environmentId));
  const render = useAtomCommand(avalonClient.docRender, { reportFailure: false });
  const [making, setMaking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProblem, setExportProblem] = useState<string | null>(null);
  const scroll = useRef<ComponentRef<typeof AvalonScrollView>>(null);
  // On iOS the page scrolls under the bar, so a section's top sits that far down the screen.
  const bar = useContentTopInset();
  const insets = useSafeAreaInsets();
  const [arrival] = useState(() => createAvalonDocSectionArrival());
  const [copied, setCopied] = useState<string | null>(null);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const resolveImageSource = useAvalonDocImageSource(environmentId);
  const undo = props.undo !== null && props.undo < doc.latest.version ? props.undo : null;

  const sections = avalonDocSections(doc.body, doc.outline);
  // By hand only where the sections are cut as the host cuts them.
  const byHand = avalonDocCanEdit(doc) && sections !== null;
  const line = avalonDocChangeLine(
    {
      at: doc.version.at,
      kind: doc.version.kind,
      summary: doc.version.summary,
      by: doc.version.provenance.by,
    },
    names,
    now,
  );
  const old = doc.version.version !== doc.latest.version;
  // A generated file (an invoice PDF) has no words to compare or export as Markdown.
  const generated = avalonDocIsGeneratedFile(doc);
  const previous = generated ? null : avalonDocPrevious(doc.version);
  const privacy = doc.readers === undefined ? avalonDocPrivacy(doc) : null;
  const opening = useAvalonDocOpening(target, doc, props.onRefresh);
  const label = opening.canLabel ? avalonDocLabelAction(doc) : null;
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const kind = avalonDocKindOf(doc);
  const chats = inbox.state._tag === "ready" ? inbox.state.inbox.value.chats : [];
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const held = Option.getOrNull(AsyncResult.value(leads));
  // A teammate who doesn't chat with the doc's agent suggests through the team agent.
  const teamChat = ownerLevel
    ? null
    : (held?.contacts?.find((contact) => contact.agentId === held.teamAgentId)?.chatId ?? null);
  const chatId = avalonDocChat(chats, doc, names.me)?.chatId ?? teamChat;
  const first = doc.outline.find((section) => section.id !== "top");
  const titled =
    doc.outline[0]?.id !== "top" &&
    first?.level === 1 &&
    first.title.trim().toLowerCase() === doc.title.toLowerCase();

  const point = (section: string | null, asked: AvalonDocAsk) => {
    if (chatId === null) {
      Dialog.alert("Nobody to ask yet", AVALON_DOCS.noAgent);
      return;
    }
    const ref = avalonDocRef(doc, section);
    const intent = ownerLevel || asked === "ask" ? asked : "suggest";
    appAtomRegistry.set(avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)), {
      ref,
      intent,
    });
    if (intent === "suggest") {
      const key = avalonDraftKey(environmentId, orgId, chatId);
      if (getComposerDraftSnapshot(key).text.trim() === "")
        setComposerDraftText(key, avalonDocSuggestStarter(ref));
    }
    navigation.navigate("AvalonChat", { environmentId, orgId, chatId });
  };
  const copyLink = async (section: string | null) => {
    const url = Linking.createURL(`kin/${environmentId}/${orgId}/docs/${doc.key}`, {
      queryParams: section === null ? {} : { section },
    });
    if (await tryCopyTextWithHaptic(url, { target: "link" })) setCopied(AVALON_DOCS.copied);
  };
  const copyText = async (markdown: string) => {
    if (await tryCopyTextWithHaptic(avalonDocCopyText(markdown), { target: "text" }))
      setCopied(AVALON_DOCS.textCopied);
  };
  const share = async () => {
    if (exporting) return;
    setExporting(true);
    setExportProblem(null);
    let failed = false;
    try {
      await exportAvalonDocMarkdown(doc, {
        openFile: (filename) => new File(Paths.cache, filename),
        share: shareFileFromSource,
      });
    } catch {
      failed = true;
    }
    setExporting(false);
    if (failed) {
      setExportProblem(gt`Couldn't export this doc as Markdown.`);
      scroll.current?.scrollTo({ y: 0, animated: true });
    }
  };
  const exportPdf = async () => {
    const input = avalonDocPdfInput(orgId, doc, uuidv4());
    if (input === null || making) return;
    setMaking(true);
    const result = await render({ environmentId, input });
    setMaking(false);
    const made = AsyncResult.isSuccess(result) ? result.value.documents[0] : undefined;
    if (made === undefined)
      return Dialog.alert(
        avalonFailureText(
          AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
          AVALON_DOCS.exportPdfFailed,
          undefined,
          m,
        ),
      );
    openRecord("AvalonDoc", { environmentId, orgId, doc: made.key });
  };
  const tryArrive = () => {
    const targetScroll = arrival.takeScroll(bar);
    if (targetScroll !== null) scroll.current?.scrollTo(targetScroll);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native ScrollView when route params arrive with a section target
  useEffect(() => {
    arrival.receive(props.section, props.arrivalToken);
    const targetScroll = arrival.takeScroll(bar);
    if (targetScroll !== null) scroll.current?.scrollTo(targetScroll);
  }, [arrival, props.section, props.arrivalToken, bar, scroll]);
  const jump = (id: string) => {
    const targetScroll = arrival.scrollFor(id, bar);
    if (targetScroll !== null) scroll.current?.scrollTo(targetScroll);
  };
  const act = (section: string | null, text: string, action: string) => {
    if (action === "change" && byHand && section !== null) edit.start(doc, section);
    else if (action === "ask" || action === "change") point(section, action);
    else if (action === "link") void copyLink(section);
    else if (action === "copy") void copyText(text);
  };
  const onLinkPress = (href: string) => {
    const url = avalonLinkToOpen(href);
    if (url !== null) void openLink(url);
  };

  const canExportPdf = canRender && avalonDocPdfInput(orgId, doc, "pdf") !== null;
  const actions: ReadonlyArray<AppBarAction> =
    byHand && sections.length <= 1
      ? [
          {
            icon: "pencil",
            accessibilityLabel: AVALON_DOCS.change,
            disabled: edit.busy,
            onPress: () =>
              sections[0] !== undefined ? edit.start(doc, sections[0].id) : point(null, "change"),
          },
        ]
      : [];
  const menus: ReadonlyArray<AvalonBarMenu> = [
    ...(byHand && sections.length > 1
      ? [
          {
            title: AVALON_DOCS.change,
            icon: "pencil" as const,
            items: sections.map((one) => ({
              id: `change:${one.id}`,
              title: one.title,
              disabled: edit.busy,
              onPress: () => edit.start(doc, one.id, () => jump(one.id)),
            })),
          },
        ]
      : []),
    {
      title: "More",
      icon: "ellipsis" as const,
      items: [
        {
          id: "ask",
          title: AVALON_DOCS.ask,
          icon: AVALON_ACTION_ICONS.askAgent,
          onPress: () => point(null, "ask"),
        },
        ...(!byHand && chatId !== null
          ? [
              {
                id: "change",
                title: avalonDocChangeItem({ byHand, ownerLevel }).label,
                icon: AVALON_ACTION_ICONS.edit,
                onPress: () => point(null, "change"),
              },
            ]
          : []),
        ...(doc.body.trim() === ""
          ? []
          : [
              {
                id: "copy",
                title: AVALON_DOCS.copyText,
                icon: AVALON_ACTION_ICONS.copy,
                onPress: () => void copyText(doc.body),
              },
            ]),
        ...(generated
          ? []
          : [
              canExportPdf
                ? {
                    id: "export",
                    title: making ? AVALON_DOCS.exportingPdf : AVALON_DOCS.exportMenu,
                    icon: AVALON_ACTION_ICONS.export,
                    items: [
                      {
                        id: "pdf",
                        title: making ? AVALON_DOCS.exportingPdf : AVALON_DOCS.sharePdf,
                        onPress: () => void exportPdf(),
                      },
                      {
                        id: "export-md",
                        title: AVALON_DOCS.export,
                        disabled: exporting,
                        onPress: () => void share(),
                      },
                    ],
                  }
                : {
                    id: "export",
                    title: AVALON_DOCS.export,
                    icon: AVALON_ACTION_ICONS.export,
                    disabled: exporting,
                    onPress: () => void share(),
                  },
            ]),
        {
          id: "link",
          title: AVALON_DOCS.copyLink,
          icon: AVALON_ACTION_ICONS.link,
          onPress: () => void copyLink(null),
        },
        ...(file.canCopy
          ? [
              {
                id: "copy-doc",
                title: m(AVALON_FILES.copy),
                icon: AVALON_ACTION_ICONS.copy,
                disabled: file.busy,
                onPress: file.copy,
              },
            ]
          : []),
        {
          id: "history",
          title: AVALON_DOCS.history,
          icon: AVALON_ACTION_ICONS.history,
          onPress: () =>
            navigation.navigate("AvalonDocHistory", { environmentId, orgId, doc: doc.key }),
        },
        ...(label === null
          ? []
          : [
              {
                id: "label",
                title: label.label,
                icon: AVALON_ACTION_ICONS.lock,
                onPress: () => opening.change({ sensitive: label.sensitive }),
              },
            ]),
        ...(file.canTrash
          ? [
              {
                id: "trash",
                title: m(AVALON_FILES.toTrash),
                icon: AVALON_ACTION_ICONS.remove,
                destructive: true,
                disabled: file.busy || edit.busy,
                onPress: () => edit.guardLeave(file.trash),
              },
            ]
          : []),
      ],
    },
  ];

  const editor =
    edit.editing === null ? null : (
      <View className="mb-3 gap-2">
        <TextInput
          accessibilityLabel={AVALON_DOCS.editing(edit.editing.opened.title)}
          value={edit.editing.text}
          editable={!edit.busy}
          multiline
          autoFocus
          onChangeText={edit.type}
          textAlignVertical="top"
          placeholderTextColorClassName="accent-placeholder"
          className="min-h-32 rounded-lg border border-border px-3 py-2 font-sans text-base text-foreground"
        />
        {edit.problem === null ? null : <Notice tone="danger" message={edit.problem} />}
        <View className="flex-row flex-wrap gap-2">
          <Button
            tone="primary"
            size="compact"
            label={edit.busy ? AVALON_DOCS.saving : AVALON_DOCS.save}
            loading={edit.busy}
            disabled={edit.busy || edit.editing.text === edit.editing.opened.was}
            onPress={() => void edit.save()}
          />
          <Button
            tone="secondary"
            size="compact"
            label={AVALON_DOCS.cancel}
            disabled={edit.busy}
            onPress={edit.cancel}
          />
        </View>
      </View>
    );
  // A draft whose section no longer reads as opened is kept, above the doc.
  const editorAside =
    edit.editing !== null &&
    !(sections ?? []).some((one) => one.id === edit.editing?.opened.section);

  const renderImage: MarkdownImageRenderer = (image) => {
    const attachmentId = avalonDocFileId(image.href);
    return attachmentId === null ? (
      renderImageAsText(image)
    ) : (
      <ThreadMarkdownImage
        environmentId={environmentId}
        resource={{ _tag: "attachment", attachmentId }}
        alt={image.alt}
        onPressPreview={setPreview}
      />
    );
  };
  /** Text under a long press for `menu`'s actions; a drawn block sits outside it, as a chat card does. */
  const content = (text: string, menu: (children: ReactNode) => ReactNode) =>
    avalonDocPieces(text, doc).map((piece, index) => (
      <Fragment key={avalonDocPieceKey(piece, index)}>
        {piece.type === "text" ? (
          menu(
            <View>
              <SelectableMarkdownText
                markdown={avalonDocMarkdown(piece.text)}
                textStyle={styles.nativeTextStyle}
                // A long press opens the section's own actions, which include copying its text.
                selectable={false}
                inlineWebLinks
                onLinkPress={onLinkPress}
                renderImage={renderImage}
                resolveImageSource={resolveImageSource}
              />
            </View>,
          )
        ) : (
          <View className="mb-3">
            <AvalonEmbedView environmentId={environmentId} orgId={orgId} embed={piece.embed} />
          </View>
        )}
      </Fragment>
    ));

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={doc.title}
        onBack={() => navigation.goBack()}
        guardBack={sectionChanged || edit.busy}
        refresh={{ accessibilityLabel: "Refresh", onPress: props.onRefresh }}
        {...(actions.length === 0 ? {} : { actions })}
        menus={menus}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          ref={scroll}
          className="flex-1"
          // The section editor's Save and Cancel answer the first tap with the keyboard up.
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 48 }}
          onLayout={(event) => {
            arrival.setViewportHeight(event.nativeEvent.layout.height);
            tryArrive();
          }}
          onContentSizeChange={(_width, height) => {
            arrival.setContentHeight(height);
            tryArrive();
          }}
        >
          <View className="gap-2 pb-3">
            {titled ? null : (
              <Text
                textRole="title"
                accessibilityRole="header"
                className="font-t3-bold text-foreground"
              >
                {doc.title}
              </Text>
            )}
            <Text textRole="footnote" className="text-foreground-muted">
              {line.text}
            </Text>
            <AvalonSinceLookedLine
              view={sinceLooked}
              onPress={() => {
                if (sinceLooked?.opens.kind === "diff") {
                  navigation.navigate("AvalonDocChanges", {
                    environmentId,
                    orgId,
                    doc: doc.key,
                    to: String(sinceLooked.opens.to),
                    from: String(sinceLooked.opens.from),
                  });
                }
              }}
            />
            {
              <View className="flex-row flex-wrap gap-x-2 gap-y-5.5">
                <Chip
                  size="small"
                  icon="doc.text"
                  label={AVALON_DOC_KIND_LABELS[kind].one}
                  accessibilityLabel={`${AVALON_DOC_HOMES.kind}: ${AVALON_DOC_KIND_LABELS[kind].one}`}
                />
                {doc.company === true ? (
                  <Chip size="small" icon="folder.fill" label={AVALON_DOC_HOMES.company} />
                ) : null}
                {avalonDocUnfiled(doc) ? (
                  <Chip size="small" icon="tray.and.arrow.down" label={AVALON_DOC_HOMES.unfiled} />
                ) : null}
                {party === undefined ? null : (
                  <Chip
                    size="small"
                    icon="person.2"
                    label={party.title}
                    accessibilityLabel={`Open ${party.title}`}
                    onPress={() =>
                      openRecord("AvalonRecordLanding", { environmentId, orgId, key: party.key })
                    }
                  />
                )}
                {project === undefined ? null : (
                  <Chip
                    size="small"
                    icon="folder"
                    label={project.title}
                    accessibilityLabel={`Open ${project.title}`}
                    onPress={() =>
                      openRecord("AvalonRecordLanding", { environmentId, orgId, key: project.key })
                    }
                  />
                )}
              </View>
            }
            {doc.archived || doc.sensitiveInherited === true ? null : doc.readers !== undefined ? (
              <ListSection>
                <AvalonDocReadersRow
                  environmentId={environmentId}
                  doc={doc}
                  names={names}
                  pending={opening.pending}
                  onPick={opening.change}
                />
              </ListSection>
            ) : null}
            {previous === null ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={AVALON_DOCS.changes}
                hitSlop={12}
                onPress={() =>
                  navigation.navigate("AvalonDocChanges", {
                    environmentId,
                    orgId,
                    doc: doc.key,
                    to: String(doc.version.version),
                  })
                }
                className="self-start active:opacity-60"
              >
                <Text textRole="footnote" className="font-t3-medium text-foreground underline">
                  {AVALON_DOCS.changes}
                </Text>
              </Pressable>
            )}
            {privacy === null ? null : (
              <View className="flex-row items-center gap-1.5">
                <SymbolView
                  name="lock"
                  size={12}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <Text textRole="footnote" className="shrink text-foreground-muted">
                  {privacy}
                </Text>
              </View>
            )}
            {opening.problem === null ? null : (
              <Notice tone="danger" message={opening.problem} onDismiss={opening.dismiss} />
            )}
            {file.problem === null ? null : (
              <Notice tone="danger" message={file.problem} onDismiss={file.dismiss} />
            )}
            {!doc.archived ? null : (
              <Notice
                message={avalonDocInTrash(
                  doc.deleted === undefined ? null : avalonDocDeletedLine(doc.deleted, names, now),
                  m,
                )}
              />
            )}
            {doc.version.afterReading === undefined ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {m(AVALON_FILES.savedAfterReading(doc.version.afterReading))}
              </Text>
            )}
            {props.stale ? <Notice message="Offline. Showing the last copy read." /> : null}
            {restore.problem === null ? null : (
              <Notice tone="danger" message={restore.problem} onDismiss={restore.dismiss} />
            )}
            {exportProblem === null ? null : (
              <Notice
                tone="danger"
                message={exportProblem}
                onDismiss={() => setExportProblem(null)}
                action={{
                  label: m(AVALON_RETRY),
                  pending: exporting,
                  onPress: () => void share(),
                }}
              />
            )}
            {edit.saved === null ? null : (
              <Notice message={AVALON_DOCS.saved(edit.saved)} onDismiss={edit.dismissSaved} />
            )}
            {copied === null ? null : <Notice message={copied} onDismiss={() => setCopied(null)} />}
            {undo === null ? null : (
              <Notice
                message={AVALON_DOCS.restored(doc.latest.version)}
                action={
                  doc.latest.hasPrevious === false
                    ? undefined
                    : {
                        label: "Undo",
                        pending: restore.busy,
                        onPress: () =>
                          edit.guardLeave(() => {
                            void restore.run(undo, doc.latest.version).then((restored) => {
                              if (restored === null) return;
                              navigation.setParams({ undo: undefined });
                              props.onRefresh();
                            });
                          }),
                      }
                }
              />
            )}
            {old ? (
              <View className="gap-2">
                <Notice
                  message={AVALON_DOCS.oldVersion(doc.version.version, doc.latest.version)}
                  action={{
                    label: AVALON_DOCS.openLatest,
                    onPress: () => edit.guardLeave(() => navigation.setParams({ v: undefined })),
                  }}
                />
                {restore.allowed ? (
                  <Button
                    tone="secondary"
                    size="compact"
                    label={restore.busy ? AVALON_DOCS.restoring : AVALON_DOCS.restore}
                    loading={restore.busy}
                    disabled={restore.busy || edit.busy}
                    onPress={() =>
                      edit.guardLeave(() =>
                        restore.confirm(doc.version.version, doc.latest.version, () =>
                          navigation.setParams({ v: undefined, undo: String(doc.latest.version) }),
                        ),
                      )
                    }
                  />
                ) : null}
              </View>
            ) : null}
          </View>
          {editorAside ? editor : null}
          {doc.version.file?.mimeType.startsWith("image/") === true ? (
            <ThreadMarkdownImage
              environmentId={environmentId}
              resource={{ _tag: "attachment", attachmentId: doc.version.file.attachmentId }}
              alt={doc.version.file.name}
              onPressPreview={setPreview}
            />
          ) : null}
          {doc.version.file === undefined ? null : (
            <AvalonDocFileRows environmentId={environmentId} file={doc.version.file} />
          )}
          {doc.body.trim() === "" ? (
            doc.version.file === undefined ? (
              <Text textRole="body" className="text-foreground-muted">
                {AVALON_DOCS.noText}
              </Text>
            ) : null
          ) : sections === null ? (
            content(doc.body, (children) => (
              <Menu
                shouldOpenOnLongPress
                actions={sectionActions(ownerLevel, false)}
                onPressAction={({ nativeEvent }) => act(null, doc.body, nativeEvent.event)}
              >
                {children}
              </Menu>
            ))
          ) : (
            sections.map((section) => (
              <View
                key={section.id}
                onLayout={(event) => {
                  arrival.setSectionOffset(section.id, event.nativeEvent.layout.y);
                  // Arriving from a link or a search hit, the page opens at its section.
                  tryArrive();
                }}
              >
                {edit.editing?.opened.section === section.id
                  ? editor
                  : content(section.text, (children) => (
                      <Menu
                        title={section.title}
                        shouldOpenOnLongPress
                        accessibilityLabel={`${section.title}. Hold for actions`}
                        actions={sectionActions(ownerLevel, byHand)}
                        onPressAction={({ nativeEvent }) =>
                          act(section.id, section.text, nativeEvent.event)
                        }
                      >
                        {children}
                      </Menu>
                    ))}
              </View>
            ))
          )}
          <View className="pt-3">
            <AvalonLinkedSection doc={doc} onOpen={openLinked} />
          </View>
        </AvalonScrollView>
      </ScreenContent>
      {opening.done === null ? null : (
        <AvalonUndoToast
          over
          id={opening.done.batchId ?? opening.done.text}
          text={opening.done.text}
          bottom={insets.bottom + 8}
          paused={opening.pending}
          onUndo={opening.undo}
          onDismiss={opening.dismissDone}
        />
      )}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}
