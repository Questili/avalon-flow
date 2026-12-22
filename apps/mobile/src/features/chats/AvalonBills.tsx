import { useMessages } from "gt-react-native";
import { LegendList } from "@legendapp/list/react-native";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_CHECK_CONNECTION,
  AVALON_RETRY,
  avalonFailure,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_BILLS,
  avalonBillBatchItems,
  avalonBillBatchSentence,
  avalonBillExpenseStart,
  avalonBillFileRefusal,
  avalonBillAsFile,
  avalonBillFixStart,
  avalonBillIsPdf,
  avalonBillName,
  avalonBillReviewCounts,
  avalonBillRowViews,
  avalonBillsCanKeepAll,
  avalonBillsUnreadAgain,
  type AvalonBillAction,
  type AvalonBillBatchItem,
  type AvalonBillField,
  type AvalonBillRowView,
  type AvalonBillTone,
} from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonCategoryLabel } from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonWorkRefused } from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_CHAT_PHOTO_MAX_EDGE } from "@t3tools/client-runtime/avalon/avalonPhotoFit";
import {
  EnvironmentId,
  AVALON_DEFAULT_HOME_CURRENCY,
  AvalonOrgId,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  type AvalonFileRef,
} from "@t3tools/contracts";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import { Image as ExpoImage } from "expo-image";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { memo, useEffect, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { assetImageSource } from "../../lib/assetImageSource";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import {
  convertPastedImagesToAttachments,
  createComposerFileAttachment,
} from "../../lib/composerImages";
import { useAssetUrl } from "../../state/assets";
import { AvalonAddressSentence } from "./components/AvalonSenderAddress";
import { avalonWholeWords } from "./components/avalonTextGrows";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { forgetAvalonSharedFile, useAvalonSharedFileHold } from "./state/avalonSharedFileCopy";
import type { AvalonSharedFile } from "./state/avalonSharedFile";
import { avalonBillFixParamsOf, avalonExpenseParamsOfBill } from "./state/avalonBillsPick";
import { useAvalonHomeCurrency, useAvalonLists, avalonListsOf } from "./state/useAvalonMoney";
import {
  useAvalonBillActions,
  useAvalonBillBatch,
  useAvalonBillBatchesList,
  useAvalonBillReader,
  useAvalonCanScanBills,
} from "./state/useAvalonBills";
import { useAvalonOpenBillsChat } from "./state/useAvalonOpenChat";
import type { AvalonWorkTarget } from "./state/useAvalonWork";
import { useAvalonBottomInset } from "./components/AvalonScrollView";

export type AvalonBillsAddParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** A file shared into Avalon from another app (`avalonSharedFileInbox`), picked as if picked here. */
  readonly file?: string;
  readonly fileName?: string;
  readonly fileType?: string;
};
export type AvalonBillsParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** One batch's list; left out, every batch. */
  readonly batch?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const targetOf = (params: AvalonBillsAddParams): AvalonWorkTarget | null => {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
};

/**
 * A photo or PDF shared into Avalon from another app: it goes in the box of the chat bills are added
 * in, as a picked one would, with "Bills to add" ready to send. The old Add bills screen is gone.
 */
export function AvalonBillsAddScreen({ route }: StaticScreenProps<AvalonBillsAddParams>) {
  const navigation = useNavigation();
  // Left before the chat could take it (no reader, a lost host): the system's copy goes now.
  const handOn = useAvalonSharedFileHold(route.params.file ?? null);
  const target = targetOf(route.params);
  if (target === null)
    return (
      <AvalonWorkFrame title={AVALON_BILLS.title} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_BILLS.gone} />
      </AvalonWorkFrame>
    );
  const { file, fileName, fileType } = route.params;
  const shared =
    file === undefined
      ? null
      : { uri: file, name: fileName ?? "file", mimeType: fileType ?? "application/octet-stream" };
  return <OpenBillsChat {...target} shared={shared} onTake={handOn} />;
}

/** A shared file as the chat's own picker hands one over; the system's copy goes once Avalon holds its own. */
async function sharedAttachment(shared: AvalonSharedFile) {
  try {
    const refused = avalonBillFileRefusal(shared);
    if (refused !== null) return { attachment: null, error: refused };
    if (shared.mimeType.startsWith("image/")) {
      const { attachments, error } = await convertPastedImagesToAttachments({
        uris: [shared.uri],
        maxEdge: AVALON_CHAT_PHOTO_MAX_EDGE,
      });
      const [photo] = attachments;
      return photo === undefined
        ? { attachment: null, error: error ?? AVALON_BILLS.uploadFailed }
        : { attachment: { ...photo, name: shared.name }, error: null };
    }
    const attachment = await createComposerFileAttachment({
      uri: shared.uri,
      name: shared.name,
      mimeType: shared.mimeType,
      sizeBytes: null,
      maxBytes: clampFileAttachmentUploadBytes(PROVIDER_SEND_TURN_MAX_FILE_BYTES),
    });
    return { attachment, error: null };
  } catch (cause) {
    return {
      attachment: null,
      error: cause instanceof Error ? cause.message : AVALON_BILLS.uploadFailed,
    };
  } finally {
    await forgetAvalonSharedFile(shared.uri);
  }
}

function OpenBillsChat(
  props: AvalonWorkTarget & {
    readonly shared: AvalonSharedFile | null;
    readonly onTake: () => void;
  },
) {
  const navigation = useNavigation();
  const reader = useAvalonBillReader(props);
  const openBills = useAvalonOpenBillsChat();
  const [failed, setFailed] = useState<string | null>(null);
  const opened = useRef(false);
  const { environmentId, orgId, shared, onTake } = props;
  const problem = reader === null ? AVALON_BILLS.noReader : failed;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the file another app shared into Avalon from disk once the agents are known, then leaves for that agent's chat
  useEffect(() => {
    if (reader == null || opened.current) return;
    opened.current = true;
    void (async () => {
      onTake();
      const taken = shared === null ? null : await sharedAttachment(shared);
      if (taken !== null && taken.attachment === null) return setFailed(taken.error);
      const refused = await openBills(environmentId, orgId, reader.agentId, {
        replace: true,
        ...(taken?.attachment == null ? {} : { attachments: [taken.attachment] }),
      });
      if (refused !== null) setFailed(refused);
    })();
  }, [reader, shared, environmentId, orgId, openBills, onTake]);
  return (
    <AvalonWorkFrame title={AVALON_BILLS.title} onClose={() => navigation.goBack()}>
      {problem === null ? (
        <AvalonWorkLoading label="Opening the chat" />
      ) : (
        <Notice message={problem} tone="danger" />
      )}
    </AvalonWorkFrame>
  );
}

/** Bills added in bulk: every batch, newest first, or one batch's list to review. */
export function AvalonBillsScreen({ route }: StaticScreenProps<AvalonBillsParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <Frame title={AVALON_BILLS.scanned} onBack={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_BILLS.gone} />
      </Frame>
    );
  const batch = route.params.batch;
  return batch === undefined || batch === "" ? (
    <Batches {...target} />
  ) : (
    <Review key={batch} {...target} batchId={batch} />
  );
}

function Frame(props: {
  readonly title: string;
  readonly onBack: () => void;
  readonly onRefresh?: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        onBack={props.onBack}
        {...(props.onRefresh === undefined
          ? {}
          : { refresh: { accessibilityLabel: "Refresh", onPress: props.onRefresh } })}
      />
      <ScreenContent surface="screen">{props.children}</ScreenContent>
    </View>
  );
}

/** What isn't a list starts below the bar, which iOS draws over the screen's top. */
function UnderBar(props: { readonly children: React.ReactNode }) {
  const bar = useBarOverlap();
  return <View style={{ paddingTop: bar }}>{props.children}</View>;
}

function Failed(props: { readonly cause: unknown; readonly onRetry: () => void }) {
  const m = useMessages();
  const failure = avalonFailure(props.cause, `${AVALON_BILLS.loadFailed}.`, undefined, m);
  return (
    <EmptyState
      variant="plain"
      title={AVALON_BILLS.loadFailed}
      detail={failure.retry ? m(AVALON_CHECK_CONNECTION) : failure.text}
      {...(failure.retry
        ? { action: <Button tone="secondary" label={m(AVALON_RETRY)} onPress={props.onRetry} /> }
        : {})}
    />
  );
}

/** The empty page's way in: the same chat Money's Add › Scan bills opens, for who may add bills. */
function ScanBills(props: AvalonWorkTarget) {
  const reader = useAvalonBillReader(props);
  const openBills = useAvalonOpenBillsChat();
  if (!useAvalonCanScanBills(props) || reader == null) return null;
  return (
    <Button
      tone="primary"
      label={AVALON_BILLS.add}
      onPress={() =>
        void openBills(props.environmentId, props.orgId, reader.agentId).then((problem) => {
          if (problem !== null) Dialog.alert(problem);
        })
      }
    />
  );
}

function Batches(props: AvalonWorkTarget) {
  const m = useMessages();
  const bottomInset = useAvalonBottomInset();
  const navigation = useNavigation();
  const { allowed, state, list } = useAvalonBillBatchesList(props);
  const now = new Date(useNowMinuteMs());
  const back = () => navigation.goBack();
  const open = (batch: string) =>
    navigation.dispatch(
      StackActions.push("AvalonBills", {
        environmentId: String(props.environmentId),
        orgId: String(props.orgId),
        batch,
      }),
    );
  return (
    <Frame title={AVALON_BILLS.scanned} onBack={back} onRefresh={list.refresh}>
      {!allowed || (state.failed !== null && avalonWorkRefused(state.failed)) ? (
        <UnderBar>
          <EmptyState variant="plain" {...AVALON_BILLS.onlyOwner} />
        </UnderBar>
      ) : state.loading ? (
        <UnderBar>
          <AvalonWorkLoading label="Loading bills" />
        </UnderBar>
      ) : state.failed !== null ? (
        <UnderBar>
          <Failed cause={state.failed} onRetry={list.refresh} />
        </UnderBar>
      ) : state.records.length === 0 ? (
        <UnderBar>
          <EmptyState variant="plain" {...AVALON_BILLS.none} action={<ScanBills {...props} />} />
        </UnderBar>
      ) : (
        <LegendList<AvalonBillBatchItem>
          renderScrollComponent={NativeScrollView}
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingBottom: 48 + bottomInset }}
          data={avalonBillBatchItems(state.records)}
          keyExtractor={(item) => item.id}
          getItemType={(item) => item.kind}
          estimatedItemSize={76}
          recycleItems
          onEndReached={() => void list.loadMore()}
          onEndReachedThreshold={0.5}
          renderItem={({ item }) =>
            item.kind === "head" ? (
              <Text textRole="footnote" className="px-5 pb-1.5 pt-5 text-foreground-muted">
                {item.label}
              </Text>
            ) : (
              <BatchLine
                title={AVALON_BILLS.batchTitle(item.batch.addedAt, now)}
                line={avalonBillBatchSentence(item.batch.states, item.batch.bills)}
                needs={item.needs}
                onPress={() => open(item.batch.batchId)}
              />
            )
          }
          ListFooterComponent={
            state.moreFailed ? (
              <View className="px-4 pt-3">
                <Button
                  tone="secondary"
                  size="compact"
                  label={m(AVALON_RETRY)}
                  loading={state.loadingMore}
                  disabled={state.loadingMore}
                  onPress={() => void list.loadMore()}
                />
              </View>
            ) : null
          }
        />
      )}
    </Frame>
  );
}

/** One batch: when it was added, and what its bills wait on, in orange while one waits on someone. */
function BatchLine(props: {
  readonly title: string;
  readonly line: string;
  readonly needs: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.title}. ${props.line}`}
      onPress={props.onPress}
      className="min-h-16 flex-row items-center gap-3 border-b border-border-subtle px-5 py-3 active:opacity-60"
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" className="text-foreground">
          {props.title}
        </Text>
        <Text
          textRole="footnote"
          className={
            props.needs ? "font-t3-medium text-warning-foreground" : "text-foreground-muted"
          }
        >
          {props.line}
        </Text>
      </View>
      <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}

function Review(props: AvalonWorkTarget & { readonly batchId: string }) {
  const bottomInset = useAvalonBottomInset();
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const { state, rows, batch, refresh } = useAvalonBillBatch(props, props.batchId);
  const actions = useAvalonBillActions(props, props.batchId, refresh);
  const lists = useAvalonLists(props, { enabled: true });
  const expenses = avalonListsOf(lists).find((one) => one.list === "expenses") ?? null;
  const home = useAvalonHomeCurrency(props) ?? AVALON_DEFAULT_HOME_CURRENCY;
  const now = new Date(useNowMinuteMs());
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const skipped = actions.kept?.skipped;
  const views = avalonBillRowViews(rows, {
    categoryLabel: (category) => avalonCategoryLabel(category, expenses),
    ...(skipped === undefined ? {} : { skipped }),
  });
  const base = { environmentId: String(environmentId), orgId: String(orgId) };
  const openKey = (task: string) => navigation.navigate("AvalonWorkItem", { ...base, task });
  const run = (view: AvalonBillRowView, action: AvalonBillAction) => {
    switch (action) {
      case "keep":
      case "drop":
      case "addAnyway":
      case "dismiss":
      case "readAgain":
        return void actions.act(view, action);
      case "edit":
      case "openExpense":
        return view.expense === null ? undefined : openKey(view.expense.key);
      case "openDuplicate":
        return view.duplicateOf === null ? undefined : openKey(view.duplicateOf);
      case "byHand":
        return navigation.navigate(
          "AvalonExpenseNew",
          avalonExpenseParamsOfBill(
            base,
            avalonBillExpenseStart(view.row, home, expenses?.categories ?? []),
            avalonBillName(view.row),
          ),
        );
      case "fix":
        return navigation.navigate(
          "AvalonBillFix",
          avalonBillFixParamsOf(
            base,
            {
              sha256: view.row.sha256,
              name: avalonBillName(view.row),
              file: view.file,
              picture: view.picture,
            },
            avalonBillFixStart(view.row, home, expenses?.categories ?? []),
          ),
        );
    }
  };
  const title = batch === null ? AVALON_BILLS.scanned : AVALON_BILLS.batchTitle(batch.addedAt, now);
  const back = () => navigation.goBack();
  if (state._tag !== "ready")
    return (
      <Frame title={title} onBack={back} onRefresh={refresh}>
        <UnderBar>
          {state._tag === "refused" ? (
            <EmptyState variant="plain" {...AVALON_BILLS.onlyOwner} />
          ) : state._tag === "gone" ? (
            <EmptyState variant="plain" {...AVALON_BILLS.gone} />
          ) : state._tag === "loading" ? (
            <AvalonWorkLoading label="Loading bills" />
          ) : (
            <Failed cause={state.cause} onRetry={refresh} />
          )}
        </UnderBar>
      </Frame>
    );
  const counts = avalonBillReviewCounts(batch?.states ?? null, rows);
  const canKeepAll = actions.allowed && avalonBillsCanKeepAll(counts, rows);
  const unread = avalonBillsUnreadAgain(views);
  return (
    <Frame title={title} onBack={back} onRefresh={refresh}>
      <LegendList<AvalonBillRowView>
        renderScrollComponent={NativeScrollView}
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: 48 + bottomInset }}
        data={views}
        keyExtractor={(view) => view.key}
        extraData={actions}
        estimatedItemSize={196}
        recycleItems
        ListEmptyComponent={<EmptyState variant="plain" {...AVALON_BILLS.allDismissed} />}
        ListHeaderComponent={
          <View className="gap-3 px-4 pb-2 pt-3">
            <Text textRole="body" className="text-foreground">
              {avalonBillBatchSentence(counts, batch?.bills ?? rows.length)}
            </Text>
            {actions.allowed ? (
              <Button
                tone="secondary"
                label={AVALON_BILLS.keepAll}
                disabled={!canKeepAll || actions.busy !== null}
                loading={actions.busy === "all"}
                onPress={() => void actions.keepAll()}
              />
            ) : null}
            {actions.allowed && unread.length > 0 ? (
              <Button
                tone="secondary"
                label={AVALON_BILLS.readUnreadAgain(unread.length)}
                disabled={actions.busy !== null}
                loading={actions.busy === "again"}
                onPress={() => void actions.readUnreadAgain(unread)}
              />
            ) : null}
            {actions.kept === null ? null : (
              <Text
                textRole="footnote"
                accessibilityLiveRegion="polite"
                className="text-foreground"
              >
                {actions.kept.said}
              </Text>
            )}
            {actions.problem?.key === "all" ? (
              <Notice message={actions.problem.text} tone="danger" />
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <BillRow
            view={item}
            environmentId={environmentId}
            canChange={actions.allowed}
            busy={actions.busy !== null}
            problem={actions.problem?.key === item.key ? actions.problem.text : null}
            onAction={run}
            onPreview={setPreview}
          />
        )}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </Frame>
  );
}

const TONE: Record<AvalonBillTone, string> = {
  muted: "text-foreground-muted",
  active: "text-foreground",
  attention: "text-warning-foreground",
  // The phone's themes have no success colour; an unknown class draws black, unreadable in dark.
  done: "text-foreground-secondary",
};
// From this text size a field's label goes above its value, so neither breaks mid-word.
const LARGE_TEXT_SCALE = 1.5;
const WHOLE_FIELDS: ReadonlySet<AvalonBillField["key"]> = new Set(["number", "amount"]);

const CHANGES: ReadonlySet<AvalonBillAction> = new Set([
  "keep",
  "drop",
  "addAnyway",
  "dismiss",
  "byHand",
  "readAgain",
  "edit",
  "fix",
]);

const label = (view: AvalonBillRowView, action: AvalonBillAction) =>
  action === "openDuplicate"
    ? AVALON_BILLS.open(view.duplicateOf ?? "")
    : action === "openExpense"
      ? AVALON_BILLS.open(view.expense?.key ?? "")
      : AVALON_BILLS.action[action];

/**
 * A bill's file: a photo from the host's signed address, drawn small on a row or large enough to
 * read on its form, opening the original on a tap; a PDF as its tile, or its row on the form.
 */
export function AvalonBillPicture(props: {
  readonly file: Pick<AvalonFileRef, "attachmentId" | "name" | "mimeType">;
  readonly picture: Pick<AvalonFileRef, "attachmentId" | "name" | "mimeType">;
  readonly name: string;
  readonly environmentId: EnvironmentId;
  readonly large?: boolean;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const { file, picture, name, large } = props;
  const pdf = avalonBillIsPdf(file);
  const asFile = avalonBillAsFile(file);
  const resource = {
    _tag: "attachment" as const,
    attachmentId: file.attachmentId,
    fileName: file.name,
    mimeType: pdf ? "application/pdf" : file.mimeType,
  };
  const shown = {
    _tag: "attachment" as const,
    attachmentId: picture.attachmentId,
    fileName: picture.name,
    mimeType: picture.mimeType,
  };
  const uri = useAssetUrl(props.environmentId, asFile ? null : shown);
  const open = () =>
    props.onPreview({
      kind: pdf ? "pdf" : asFile ? "document" : "image",
      name,
      mimeType: resource.mimeType,
      environmentId: props.environmentId,
      resource,
    });
  if (large && asFile)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${name}`}
        onPress={open}
        className="min-h-11 flex-row items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 active:opacity-70"
      >
        <SymbolView name="doc.text" size={20} tintColorClassName="accent-icon-muted" />
        <Text textRole="body" className="flex-1 text-foreground">
          {name}
        </Text>
      </Pressable>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${name}`}
      onPress={open}
      className={cn(
        "items-center justify-center overflow-hidden rounded-xl border border-border bg-subtle-strong active:opacity-70",
        large ? "h-72 w-full" : "size-16",
      )}
    >
      {asFile ? (
        <SymbolView name="doc.text" size={22} tintColorClassName="accent-icon-muted" />
      ) : uri === null ? null : (
        <ExpoImage
          source={assetImageSource(props.environmentId, shown, uri)}
          style={large ? { width: "100%", height: "100%" } : { width: 64, height: 64 }}
          contentFit={large ? "contain" : "cover"}
          contentPosition="top"
          recyclingKey={picture.attachmentId}
          accessibilityIgnoresInvertColors
        />
      )}
    </Pressable>
  );
}

/** One bill: its file, what was read in fixed places, its state and its taps. */
const BillRow = memo(function BillRow(props: {
  readonly view: AvalonBillRowView;
  readonly environmentId: EnvironmentId;
  readonly canChange: boolean;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onAction: (view: AvalonBillRowView, action: AvalonBillAction) => void;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const { view } = props;
  const taps = view.actions.filter((action) => props.canChange || !CHANGES.has(action));
  const note = view.problem ?? view.skipped;
  const stacked = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  return (
    <View accessible={false} className="flex-row gap-3 border-b border-border px-4 py-3">
      <AvalonBillPicture
        file={view.file}
        picture={view.picture}
        name={avalonBillName(view.row)}
        environmentId={props.environmentId}
        onPreview={props.onPreview}
      />
      <View className="flex-1 gap-1.5">
        <Text
          textRole="body"
          accessibilityLabel={view.accessibilityLabel}
          className={`font-t3-medium ${TONE[view.tone]}`}
        >
          {view.label}
        </Text>
        <View className="gap-0.5">
          {view.fields.map((field) => (
            <View key={field.key} className={stacked ? "min-h-4" : "min-h-4 flex-row gap-3"}>
              <Text
                textRole="footnote"
                className={stacked ? "text-foreground-muted" : "w-28 text-foreground-muted"}
              >
                {field.label}
              </Text>
              <Text
                textRole="footnote"
                {...(!stacked
                  ? { numberOfLines: 1 }
                  : WHOLE_FIELDS.has(field.key)
                    ? // A bill number or amount shrinks to fit rather than breaking mid-number.
                      avalonWholeWords(field.value ?? "", true)
                    : {})}
                className={stacked ? "text-foreground" : "flex-1 text-foreground"}
              >
                {field.value ?? ""}
              </Text>
            </View>
          ))}
        </View>
        {view.currencyNote === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {view.currencyNote}
          </Text>
        )}
        {view.mailLine === null ? null : (
          <AvalonAddressSentence
            text={view.mailLine}
            textRole="footnote"
            className="text-foreground-muted"
          />
        )}
        <Text textRole="footnote" className="min-h-4 text-foreground-muted">
          {note ?? ""}
        </Text>
        {props.problem === null ? null : (
          <Text
            textRole="footnote"
            accessibilityLiveRegion="polite"
            className="text-danger-foreground"
          >
            {props.problem}
          </Text>
        )}
        <View className="min-h-10 flex-row flex-wrap gap-2">
          {taps.map((action) => (
            <Button
              key={action}
              size="compact"
              tone={
                action === "keep" || action === "addAnyway" || action === "fix"
                  ? "secondary"
                  : "text"
              }
              label={label(view, action)}
              accessibilityLabel={`${label(view, action)}: ${view.name}`}
              disabled={props.busy && CHANGES.has(action)}
              onPress={() => props.onAction(view, action)}
            />
          ))}
        </View>
      </View>
    </View>
  );
});
