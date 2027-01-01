import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_RETRY, avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_FILES,
  avalonFileRow,
  avalonFilesRefusal,
  avalonFileVersions,
  avalonNoteMine,
  type AvalonFileVersionView,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  AVALON_IMPORT_FILE,
  avalonImportFileName,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import {
  avalonFileSendable,
  AVALON_FILE_SEND,
} from "@t3tools/client-runtime/avalon/avalonFileSend";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AvalonFileId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonFilesGetResult } from "@t3tools/contracts/avalonFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { FILE_TEXT_PREVIEW_MAX_BYTES } from "@t3tools/shared/filePreview";
import { Image as ExpoImage } from "expo-image";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { nativeViewerErrorMessage } from "../../lib/attachmentDownload";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEngineMayImport } from "./engine/importCalls";
import { AvalonFilesDoneToast } from "./components/AvalonFilesDoneToast";
import { AvalonFileText } from "./components/AvalonFileText";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonScrollView, useAvalonBottomInset } from "./components/AvalonScrollView";
import { AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { avalonFileReadsAs } from "./state/avalonFileText";
import { avalonFilePreviewKind } from "./state/avalonFilesMenu";
import {
  avalonFiles,
  avalonFilesFetchLocal,
  avalonFilesShare,
  useAvalonFileItem,
  useAvalonFileLines,
  useAvalonFileClosed,
  useAvalonFilesChanges,
} from "./state/useAvalonFiles";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonRetry } from "./state/useAvalonReconnect";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./state/useAvalonWork";

const AvalonFileSendSheet = lazy(() =>
  import("./components/AvalonSendToChatSheet").then((mod) => ({
    default: mod.AvalonFileSendSheet,
  })),
);

export type AvalonFileParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly file: string;
  /** The file's name as the tap knew it: the bar shows it while the file is read. */
  readonly name?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeFileId = Schema.decodeUnknownOption(AvalonFileId);

/** Past this a file isn't fetched to be shown or opened here; it is shared or saved instead. */
const AVALON_FILE_SHOWN_MAX_BYTES = 25 * 1024 * 1024;

type Opened = NonNullable<AvalonFilesGetResult["open"]>;

/**
 * One file opened from Files: a picture or text file shown on the page, anything else an Open row
 * for the phone's viewer; then Share or save, and its versions with who saved each. Back returns to
 * the folder as it was left.
 */
export function AvalonFileScreen({ route }: StaticScreenProps<AvalonFileParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const fileId = Option.getOrNull(decodeFileId(route.params.file));
  if (environmentId === null || orgId === null || fileId === null)
    return (
      <AvalonFileFrame title={m(AVALON_FILES.title)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(AVALON_FILES.viewerGone.title)}
          detail={m(AVALON_FILES.viewerGone.detail)}
        />
      </AvalonFileFrame>
    );
  return (
    <AvalonFileView
      key={fileId}
      environmentId={environmentId}
      orgId={orgId}
      fileId={fileId}
      name={route.params.name ?? null}
    />
  );
}

function AvalonFileFrame(props: {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly onBack: () => void;
  readonly children: React.ReactNode;
}) {
  const bottomInset = useAvalonBottomInset();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={props.title} subtitle={props.subtitle ?? null} onBack={props.onBack} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32 + bottomInset, gap: 16 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonFileView(
  props: AvalonWorkTarget & { readonly fileId: AvalonFileId; readonly name: string | null },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId, fileId } = props;
  const closed = useAvalonFileClosed(environmentId);
  const result = useAvalonFileItem(props, fileId);
  const held = Option.getOrNull(AsyncResult.value(result));
  const host = useAvalonHostAt(environmentId);
  const { names } = useAvalonWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  const getFile = useAtomCommand(avalonFiles.get, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  // What failed, so its notice can offer it again.
  const [again, setAgain] = useState<"share" | "view" | null>(null);
  // What is opening, shown on its own row so nothing below moves.
  const [busy, setBusy] = useState<"share" | "view" | null>(null);
  const [sending, setSending] = useState(false);
  const { canChange, canPost } = useAvalonFilesChanges(props, m);
  const lines = Option.getOrNull(AsyncResult.value(useAvalonFileLines(props, fileId)));
  const insets = useSafeAreaInsets();
  const canImport = useEngineMayImport(environmentId);
  const [viewing, setViewing] = useState<{
    readonly source: FilePreviewSource;
    readonly dispose: () => void;
  } | null>(null);
  const scope = useRef(new AbortController());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the screen cancels its downloads
  useEffect(() => {
    if (scope.current.signal.aborted) scope.current = new AbortController();
    const current = scope.current;
    return () => current.abort();
  }, []);
  const back = () => navigation.goBack();
  const { retry, reconnecting } = useAvalonRetry(environmentId);
  const refresh = () =>
    retry(() =>
      appAtomRegistry.refresh(avalonFiles.item({ environmentId, input: { orgId, id: fileId } })),
    );

  if (held === null) {
    const failure = AsyncResult.isFailure(result)
      ? avalonFailure(result.cause, "", undefined, m)
      : null;
    const connected = host._tag === "host" && host.connected;
    return (
      <AvalonFileFrame
        title={failure === null ? (props.name ?? m(AVALON_FILES.title)) : m(AVALON_FILES.title)}
        onBack={back}
      >
        {failure === null ? (
          <AvalonWorkLoading label={m(AVALON_FILES.opening)} />
        ) : failure.kind === "gone" || failure.kind === "refused" ? (
          <EmptyState variant="plain" {...closed(AVALON_FILES.viewerGone)} />
        ) : !connected ? (
          <EmptyState
            variant="plain"
            title={m(AVALON_FILES.offline.title)}
            detail={m(AVALON_FILES.offline.detail)}
          />
        ) : (
          <AvalonLoadFailed
            title={m(AVALON_FILES.openFailed)}
            cause={AsyncResult.isFailure(result) ? result.cause : null}
            onRetry={refresh}
            retrying={reconnecting}
          />
        )}
      </AvalonFileFrame>
    );
  }

  const { item, open } = held;
  const rows = open === undefined || item.trashed !== undefined ? null : avalonImportFileName(open);
  const row = avalonFileRow(item, names, now, m);
  const pictureKey = `${item.id}:${item.changedAt}`;
  const subtitle = [row.kind, row.size].filter((one) => one !== "").join(" · ");
  const picture = open?.mimeType.startsWith("image/") === true;
  const waiting = busy !== null || reconnecting;
  // Decided before anything is fetched: past it no kind is opened here, only shared or saved.
  const tooLarge = open !== undefined && open.bytes > AVALON_FILE_SHOWN_MAX_BYTES;
  // Words are read in place only as far as T3's own text preview reads; past it, the row opens it.
  const reads =
    open === undefined || tooLarge || open.bytes > FILE_TEXT_PREVIEW_MAX_BYTES
      ? null
      : avalonFileReadsAs(open);

  // Reads the newest bytes again, so a file brought back shows as it is now.
  const fresh = async () => {
    const answer = await getFile({ environmentId, input: { orgId, id: fileId } });
    const opened = AsyncResult.isSuccess(answer) ? answer.value.open : undefined;
    if (opened !== undefined) return opened;
    const cause = AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null;
    if (!avalonFailure(cause, "", undefined, m).retry) setAgain(null);
    setProblem(avalonFilesRefusal(cause, m(AVALON_FILES.openFailed)));
    return null;
  };

  const share = async () => {
    setProblem(null);
    setAgain("share");
    setBusy("share");
    const opened = await fresh();
    if (opened === null) return setBusy(null);
    const said = await avalonFilesShare({
      environmentId,
      path: opened.url,
      file: { name: opened.name, mimeType: opened.mimeType },
      signal: scope.current.signal,
    });
    setBusy(null);
    // Only a copy that never arrived is worth another try; the share sheet's own refusal isn't.
    if (said !== m(AVALON_FILES.openFailed)) setAgain(null);
    setProblem(said);
  };

  const view = async () => {
    setProblem(null);
    setAgain("view");
    setBusy("view");
    const opened = await fresh();
    if (opened === null) return setBusy(null);
    const { signal } = scope.current;
    const local = await avalonFilesFetchLocal(environmentId, opened.url, signal);
    if (signal.aborted) return local?.dispose();
    setBusy(null);
    if (local === null) return setProblem(m(AVALON_FILES.openFailed));
    const file = { name: opened.name, mimeType: opened.mimeType };
    setViewing({
      source: {
        kind: avalonFilePreviewKind(file),
        ...file,
        uri: local.uri,
        actionsSource: { ...file, uri: local.uri },
      },
      dispose: local.dispose,
    });
  };

  // Only what this person alone ever wrote: anything else the host keeps beside it, not over it.
  const changes =
    reads !== null && canChange && avalonNoteMine(item, lines?.changes ?? [], names.me)
      ? item.parentId
      : null;

  return (
    <>
      <AvalonFileFrame title={item.name} subtitle={subtitle === "" ? null : subtitle} onBack={back}>
        {item.untrusted === true ? (
          <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
            {m(AVALON_FILES.fromOutsideNote)}
            {item.afterReading === undefined
              ? null
              : ` ${m(AVALON_FILES.savedAfterReading(item.afterReading))}`}
          </Text>
        ) : null}
        {problem === null ? null : (
          <Notice
            tone="danger"
            message={problem}
            onDismiss={() => setProblem(null)}
            {...(again === null
              ? {}
              : {
                  action: {
                    label: m(AVALON_RETRY),
                    onPress: () => retry(() => void (again === "share" ? share() : view())),
                    pending: reconnecting,
                  },
                })}
          />
        )}
        {open === undefined ? (
          <EmptyState variant="plain" {...closed(AVALON_FILES.viewerGone)} />
        ) : tooLarge ? (
          <Text textRole="body" className="px-3 text-foreground-muted">
            {m(AVALON_FILES.tooLarge)}
          </Text>
        ) : reads !== null ? (
          <AvalonFileText
            key={pictureKey}
            environmentId={environmentId}
            url={open.url}
            name={item.name}
            reads={reads}
          />
        ) : open.mimeType.startsWith("image/") ? (
          <AvalonFilePicture
            key={pictureKey}
            environmentId={environmentId}
            open={open}
            name={item.name}
            busy={busy === "view"}
            onPress={() => {
              if (!waiting) void view();
            }}
          />
        ) : null}
        {open === undefined ? null : (
          <ListSection>
            {/* The bar already names the file; a picture opens from itself, and one this phone
              can't draw has only Share. */}
            {reads !== null || tooLarge || picture ? null : (
              <ListRow
                icon="doc.text"
                label={m(AVALON_FILES.open)}
                {...(busy === "view" ? { detail: m(AVALON_FILES.opening) } : {})}
                disabled={waiting}
                onPress={() => void view()}
              />
            )}
            {changes === null ? null : (
              <ListRow
                icon="pencil"
                label={m(AVALON_FILES.noteChange)}
                disabled={waiting}
                onPress={() =>
                  navigation.navigate("AvalonFileNote", {
                    environmentId: String(environmentId),
                    orgId: String(orgId),
                    parent: changes,
                    id: fileId,
                  })
                }
              />
            )}
            <ListRow
              icon="square.and.arrow.up"
              label={m(AVALON_FILES.share)}
              {...(busy === "share" ? { detail: m(AVALON_FILES.opening) } : {})}
              disabled={waiting}
              onPress={() => void share()}
            />
            {rows === null || !canImport ? null : (
              <ListRow
                icon="tray.and.arrow.down"
                label={m(AVALON_IMPORT_FILE.action)}
                disabled={waiting}
                onPress={() =>
                  navigation.navigate("AvalonEngineImportTo", {
                    environmentId: String(environmentId),
                    orgId: String(orgId),
                    name: rows,
                    file: { from: "files", id: String(fileId) },
                  })
                }
              />
            )}
            {!canPost || !avalonFileSendable(item) ? null : (
              <ListRow
                icon="bubble.left"
                label={m(AVALON_FILE_SEND.action)}
                disabled={waiting}
                onPress={() => {
                  setAgain(null);
                  setProblem(null);
                  setSending(true);
                }}
              />
            )}
          </ListSection>
        )}
        <AvalonFileVersions {...props} names={names} now={now} fixed={item.bySpace === true} />
        {sending ? (
          <Suspense fallback={null}>
            <AvalonFileSendSheet
              environmentId={environmentId}
              orgId={orgId}
              item={item}
              onClose={() => setSending(false)}
            />
          </Suspense>
        ) : null}
        <FilePreviewModal
          source={viewing?.source ?? null}
          onRequestClose={() => {
            viewing?.dispose();
            setViewing(null);
          }}
          onOpenError={(cause) => {
            setAgain(null);
            setProblem(nativeViewerErrorMessage(cause, m));
          }}
        />
      </AvalonFileFrame>
      <AvalonFilesDoneToast
        over
        environmentId={environmentId}
        orgId={orgId}
        bottom={insets.bottom + 8}
        onUndone={refresh}
      />
    </>
  );
}

/** A picture, shown on the page as itself; a tap opens it full screen. */
function AvalonFilePicture(props: {
  readonly environmentId: EnvironmentId;
  readonly open: Opened;
  readonly name: string;
  readonly busy: boolean;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const [local, setLocal] = useState<{ readonly uri: string } | null | "failed">(null);
  const { environmentId } = props;
  const url = props.open.url;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the picture's bytes into this phone's cache while the page shows it
  useEffect(() => {
    const controller = new AbortController();
    let held: { readonly dispose: () => void } | null = null;
    void avalonFilesFetchLocal(environmentId, url, controller.signal).then((fetched) => {
      if (controller.signal.aborted) return fetched?.dispose();
      held = fetched;
      setLocal(fetched === null ? "failed" : { uri: fetched.uri });
    });
    return () => {
      controller.abort();
      held?.dispose();
    };
  }, [environmentId, url]);
  // The picture didn't reach this phone: the row that opens it stays, as for any other file.
  if (local === "failed")
    return (
      <ListSection>
        <ListRow
          icon="doc.text"
          label={m(AVALON_FILES.open)}
          {...(props.busy ? { detail: m(AVALON_FILES.opening) } : {})}
          onPress={props.onPress}
        />
      </ListSection>
    );
  if (local === null) return <AvalonWorkLoading label={props.name} />;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={props.name}
      accessibilityState={{ busy: props.busy }}
      onPress={props.onPress}
      className="overflow-hidden rounded-2xl bg-grouped-card active:opacity-80"
    >
      {props.busy ? (
        <View className="absolute inset-0 z-10 items-center justify-center">
          <AppActivityIndicator />
        </View>
      ) : null}
      <ExpoImage
        source={{ uri: local.uri }}
        contentFit="contain"
        style={{ width: "100%", aspectRatio: 4 / 3 }}
        // A kind this phone can't draw (TIFF on Android): no empty box, and Share is left.
        onError={() => setLocal("failed")}
      />
    </Pressable>
  );
}

/** A file's versions, newest first, each with who saved it; any earlier one can come back. */
function AvalonFileVersions(
  props: AvalonWorkTarget & {
    readonly fileId: AvalonFileId;
    readonly names: Parameters<typeof avalonFileVersions>[1];
    readonly now: Date;
    /** Changed where a Space's record holds it, not here. */
    readonly fixed: boolean;
  },
) {
  const m = useMessages();
  const result = useAvalonFileLines(props, props.fileId);
  const lines = Option.getOrNull(AsyncResult.value(result));
  const changes = useAvalonFilesChanges(props, m);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{
    readonly tone: "default" | "danger";
    readonly text: string;
  } | null>(null);
  const { retry, reconnecting } = useAvalonRetry(props.environmentId);
  const refresh = () =>
    retry(() =>
      appAtomRegistry.refresh(
        avalonFiles.activity({
          environmentId: props.environmentId,
          input: { orgId: props.orgId, fileId: props.fileId, limit: 50 },
        }),
      ),
    );
  const bringBack = async (version: AvalonFileVersionView) => {
    if (version.bringBack === null) return;
    setBusy(true);
    setSaid(null);
    const outcome = await changes.bringBack(props.fileId, version.bringBack);
    setBusy(false);
    setSaid(
      outcome._tag === "done"
        ? { tone: "default", text: m(AVALON_FILES.broughtBack) }
        : { tone: "danger", text: outcome.text },
    );
  };
  if (lines === null)
    return (
      <ListSection title={m(AVALON_FILES.history)}>
        {AsyncResult.isFailure(result) ? (
          <View className="bg-grouped-card p-3">
            <AvalonLoadFailed
              title={m(AVALON_FILES.historyFailed)}
              cause={result.cause}
              onRetry={refresh}
              retrying={reconnecting}
            />
          </View>
        ) : (
          <AvalonWorkLoading label={m(AVALON_FILES.history)} />
        )}
      </ListSection>
    );
  const versions = avalonFileVersions(lines.changes, props.names, props.now, m);
  return (
    <View className="gap-2">
      {said === null ? null : (
        <Notice tone={said.tone} message={said.text} onDismiss={() => setSaid(null)} />
      )}
      <ListSection
        title={m(AVALON_FILES.history)}
        footer={versions.length < 2 ? m(AVALON_FILES.historyEmpty) : m(AVALON_FILES.historyDetail)}
      >
        {versions.map((version) => (
          <View key={version.id} className="bg-grouped-card">
            <ListRowLayout
              label={version.who}
              description={[version.what, version.when].filter((one) => one !== "").join(" · ")}
              accessory={
                version.current ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {m(AVALON_FILES.versionNow)}
                  </Text>
                ) : version.gone ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {m(AVALON_FILES.versionGone)}
                  </Text>
                ) : version.bringBack !== null && changes.canChange && !props.fixed ? (
                  <Button
                    tone="secondary"
                    size="compact"
                    label={m(AVALON_FILES.bringBack)}
                    accessibilityLabel={`${m(AVALON_FILES.bringBack)}: ${version.who}, ${version.when}`}
                    loading={busy}
                    disabled={busy || reconnecting}
                    onPress={() => void bringBack(version)}
                  />
                ) : undefined
              }
            />
          </View>
        ))}
      </ListSection>
    </View>
  );
}
