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
import { avalonWorkRefused } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  EnvironmentId,
  AVALON_NO_CURRENCY,
  type AvalonAgentId,
  type AvalonFileRef,
} from "@t3tools/contracts";
import { Image as ExpoImage } from "expo-image";
import { memo, useEffect, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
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
import { useAssetUrl } from "../../state/assets";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonAddressSentence } from "./components/AvalonSenderAddress";
import { avalonWholeWords } from "./components/avalonTextGrows";
import { targetOf } from "./components/AvalonFormShell";
import { AvalonRow, AvalonRowList, avalonRowsMove } from "./components/avalonRowMotion";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { useAvalonSharedFileExit } from "./state/avalonSharedFileCopy";
import type { AvalonSharedBatch } from "./state/avalonSharedFile";
import { avalonSharedFileDraft } from "./state/avalonStageInBox";
import {
  avalonBillPhotoSteps,
  avalonDeviceAttachmentSteps,
} from "./state/avalonDeviceAttachmentSteps";
import { useAvalonFileSendMaxBytes } from "./components/AvalonSendToChatSheet";
import { AvalonSharedFileOffers } from "./AvalonSharedFileScreen";
import { avalonBillFixParamsOf } from "./state/avalonBillsPick";
import { useAvalonHomeCurrency } from "./state/useAvalonMoney";
import { AVALON_BILL_SCAN } from "./state/avalonBillScan";
import { useAvalonBillScan } from "./state/useAvalonBillScan";
import {
  useAvalonBillActions,
  useAvalonBillBatch,
  useAvalonBillBatchesList,
} from "./state/useAvalonBills";
import { useAvalonOpenBillsChat } from "./state/useAvalonOpenChat";
import type { AvalonWorkTarget } from "./state/useAvalonWork";
import { useAvalonBottomInset } from "./components/AvalonScrollView";

export type AvalonBillsAddParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly batch: AvalonSharedBatch;
};
export type AvalonBillsParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** One batch's list; left out, every batch. */
  readonly batch?: string;
};

/**
 * A photo or PDF shared into Avalon from another app: it goes in the box of the chat bills are added
 * in, as a picked one would, with "Bills to add" ready to send. The old Add bills screen is gone.
 */
export function AvalonBillsAddScreen({ route }: StaticScreenProps<AvalonBillsAddParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <AvalonWorkFrame title={AVALON_BILLS.title} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_BILLS.gone} />
      </AvalonWorkFrame>
    );
  return <OpenBillsChat {...target} batch={route.params.batch} />;
}

function OpenBillsChat(props: AvalonWorkTarget & { readonly batch: AvalonSharedBatch }) {
  const scan = useAvalonBillScan(props);
  // Once alternatives are visible, a reconnect must not pull the person into a different chat: they
  // say why bills can't be scanned, and offer it again themselves once they can be.
  const [reader] = useState(scan._tag === "ready" ? scan.reader.agentId : null);
  const [failed, setFailed] = useState<string | null>(null);
  if (reader === null || failed !== null)
    return <AvalonSharedFileOffers {...props} problem={failed ?? undefined} />;
  return <PrepareBills {...props} reader={reader} onFailure={setFailed} />;
}

function PrepareBills(
  props: AvalonWorkTarget & {
    readonly batch: AvalonSharedBatch;
    readonly reader: AvalonAgentId;
    readonly onFailure: (problem: string) => void;
  },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId, batch, reader, onFailure } = props;
  const maxBytes = useAvalonFileSendMaxBytes(environmentId);
  const openBills = useAvalonOpenBillsChat();
  const exit = useAvalonSharedFileExit(batch, props);
  const opened = useRef(false);
  const active = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- open the selected reader's chat once and wait for a durable draft before releasing the share
  useEffect(() => {
    active.current = true;
    if (!opened.current) {
      opened.current = true;
      void openBills(environmentId, orgId, reader, {
        stage: (key) =>
          avalonSharedFileDraft(batch, key, maxBytes, m, avalonDeviceAttachmentSteps, {
            active: () => active.current && exit.active(),
            bill: avalonBillPhotoSteps,
          }),
        onSaved: exit.saved,
      })
        .then((problem) => {
          if (problem !== null) onFailure(problem);
        })
        .catch(() => onFailure(AVALON_BILLS.uploadFailed));
    }
    return () => {
      active.current = false;
    };
  }, [environmentId, orgId, reader, openBills, batch, maxBytes, m, exit, onFailure]);
  return (
    <AvalonWorkFrame title={AVALON_BILLS.title} onClose={() => navigation.goBack()}>
      <AvalonWorkLoading label="Opening the chat" />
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
  const m = useMessages();
  const scan = useAvalonBillScan(props);
  const openBills = useAvalonOpenBillsChat();
  // Who can't add bills reads this page all the same: nothing here is missing for them.
  if (scan._tag === "refused") return null;
  if (scan._tag === "loading") return <AppActivityIndicator />;
  if (scan._tag === "failed")
    return (
      <AvalonLoadFailed
        title={m(AVALON_BILL_SCAN.failed)}
        cause={scan.cause}
        onRetry={scan.retry}
        retrying={scan.retrying}
      />
    );
  if (scan._tag !== "ready")
    return (
      <Text textRole="footnote" className="text-center text-foreground-muted">
        {m(AVALON_BILL_SCAN[scan._tag])}
      </Text>
    );
  const { agentId } = scan.reader;
  return (
    <Button
      tone="primary"
      label={AVALON_BILLS.add}
      onPress={() =>
        void openBills(props.environmentId, props.orgId, agentId).then((problem) => {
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
  const home = useAvalonHomeCurrency(props) ?? AVALON_NO_CURRENCY;
  const now = new Date(useNowMinuteMs());
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const skipped = actions.kept?.skipped;
  const views = avalonBillRowViews(rows, skipped === undefined ? {} : { skipped });
  const base = { environmentId: String(environmentId), orgId: String(orgId) };
  const openKey = (key: string) => navigation.navigate("AvalonRecordLanding", { ...base, key });
  const run = (view: AvalonBillRowView, action: AvalonBillAction) => {
    switch (action) {
      case "dismiss":
        avalonRowsMove({ leave: [view.key] });
        return void actions.act(view, action);
      case "addAnyway":
      case "readAgain":
        return void actions.act(view, action);
      case "openExpense":
        return view.expense === null ? undefined : openKey(view.expense.key);
      case "openDuplicate":
        return view.duplicateOf === null ? undefined : openKey(view.duplicateOf);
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
            avalonBillFixStart(
              view.row,
              home,
              view.row.read.category === undefined ? [] : [view.row.read.category],
            ),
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
      <AvalonRowList<AvalonBillRowView>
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
          <AvalonRow id={item.key}>
            <BillRow
              view={item}
              environmentId={environmentId}
              canChange={actions.allowed}
              busy={actions.busy !== null}
              problem={actions.problem?.key === item.key ? actions.problem.text : null}
              onAction={run}
              onPreview={setPreview}
            />
          </AvalonRow>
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
  "addAnyway",
  "dismiss",
  "readAgain",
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
  readonly disabled?: boolean;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const { file, picture, name, large, disabled } = props;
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
        disabled={disabled}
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
      disabled={disabled}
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
              tone={action === "addAnyway" || action === "fix" ? "secondary" : "text"}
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
