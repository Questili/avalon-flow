import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_RETRY, kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_FILES,
  kinFileRow,
  kinFilesRefusal,
  kinFileVersions,
  type KinFileVersionView,
} from "@t3tools/client-runtime/kin/kinFiles";
import { KIN_IMPORT_FILE, kinImportFileName } from "@t3tools/client-runtime/kin/engine/importFile";
import { kinFileSendable, KIN_FILE_SEND } from "@t3tools/client-runtime/kin/kinFileSend";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, KinFileId, KinOrgId, type KinFilesGetResult } from "@t3tools/contracts";
import { FILE_TEXT_PREVIEW_MAX_BYTES } from "@t3tools/shared/filePreview";
import { Image as ExpoImage } from "expo-image";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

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
import { useEngineMayImport } from "./engine/KinEngineImportScreen";
import { KinFileText } from "./components/KinFileText";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinScrollView, useKinBottomInset } from "./components/KinScrollView";
import { KinWorkLoading } from "./components/KinWorkPieces";
import { kinFileReadsAs } from "./state/kinFileText";
import { kinFilePreviewKind } from "./state/kinFilesMenu";
import {
  kinFiles,
  kinFilesFetchLocal,
  kinFilesShare,
  useKinFileItem,
  useKinFileLines,
  useKinFilesChanges,
} from "./state/useKinFiles";
import { useKinHostAt } from "./state/useKinHost";
import { useKinRetry } from "./state/useKinReconnect";
import { useKinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";

const KinFileSendSheet = lazy(() =>
  import("./components/KinSendToChatSheet").then((mod) => ({ default: mod.KinFileSendSheet })),
);

export type KinFileParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly file: string;
  /** The file's name as the tap knew it: the bar shows it while the file is read. */
  readonly name?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeFileId = Schema.decodeUnknownOption(KinFileId);

/** Past this a file isn't fetched to be shown or opened here; it is shared or saved instead. */
const KIN_FILE_SHOWN_MAX_BYTES = 25 * 1024 * 1024;

type Opened = NonNullable<KinFilesGetResult["open"]>;

/**
 * One file opened from Files: a picture or text file shown on the page, anything else an Open row
 * for the phone's viewer; then Share or save, and its versions with who saved each. Back returns to
 * the folder as it was left.
 */
export function KinFileScreen({ route }: StaticScreenProps<KinFileParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const fileId = Option.getOrNull(decodeFileId(route.params.file));
  if (environmentId === null || orgId === null || fileId === null)
    return (
      <KinFileFrame title={m(KIN_FILES.title)} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title={m(KIN_FILES.viewerGone)}
          detail={m(KIN_FILES.viewerGoneDetail)}
        />
      </KinFileFrame>
    );
  return (
    <KinFileView
      key={fileId}
      environmentId={environmentId}
      orgId={orgId}
      fileId={fileId}
      name={route.params.name ?? null}
    />
  );
}

function KinFileFrame(props: {
  readonly title: string;
  readonly subtitle?: string | null;
  readonly onBack: () => void;
  readonly children: React.ReactNode;
}) {
  const bottomInset = useKinBottomInset();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={props.title} subtitle={props.subtitle ?? null} onBack={props.onBack} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32 + bottomInset, gap: 16 }}
        >
          {props.children}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

function KinFileView(
  props: KinWorkTarget & { readonly fileId: KinFileId; readonly name: string | null },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId, fileId } = props;
  const result = useKinFileItem(props, fileId);
  const held = Option.getOrNull(AsyncResult.value(result));
  const host = useKinHostAt(environmentId);
  const { names } = useKinWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  const getFile = useAtomCommand(kinFiles.get, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  // What failed, so its notice can offer it again.
  const [again, setAgain] = useState<"share" | "view" | null>(null);
  // What is opening, shown on its own row so nothing below moves.
  const [busy, setBusy] = useState<"share" | "view" | null>(null);
  const [sending, setSending] = useState(false);
  const { canPost } = useKinFilesChanges(props, m);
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
  const { retry, reconnecting } = useKinRetry(environmentId);
  const refresh = () =>
    retry(() =>
      appAtomRegistry.refresh(kinFiles.item({ environmentId, input: { orgId, id: fileId } })),
    );

  if (held === null) {
    const failure = AsyncResult.isFailure(result)
      ? kinFailure(result.cause, "", undefined, m)
      : null;
    const connected = host._tag === "host" && host.connected;
    return (
      <KinFileFrame
        title={failure === null ? (props.name ?? m(KIN_FILES.title)) : m(KIN_FILES.title)}
        onBack={back}
      >
        {failure === null ? (
          <KinWorkLoading label={m(KIN_FILES.opening)} />
        ) : failure.kind === "gone" || failure.kind === "refused" ? (
          <EmptyState
            variant="plain"
            title={m(KIN_FILES.viewerGone)}
            detail={m(KIN_FILES.viewerGoneDetail)}
          />
        ) : !connected ? (
          <EmptyState
            variant="plain"
            title={m(KIN_FILES.offline.title)}
            detail={m(KIN_FILES.offline.detail)}
          />
        ) : (
          <KinLoadFailed
            title={m(KIN_FILES.openFailed)}
            cause={AsyncResult.isFailure(result) ? result.cause : null}
            onRetry={refresh}
            retrying={reconnecting}
          />
        )}
      </KinFileFrame>
    );
  }

  const { item, open } = held;
  const rows = open === undefined || item.trashed !== undefined ? null : kinImportFileName(open);
  const row = kinFileRow(item, names, now, m);
  const pictureKey = `${item.id}:${item.changedAt}`;
  const subtitle = [row.kind, row.size].filter((one) => one !== "").join(" · ");
  const picture = open?.mimeType.startsWith("image/") === true;
  const waiting = busy !== null || reconnecting;
  // Decided before anything is fetched: past it no kind is opened here, only shared or saved.
  const tooLarge = open !== undefined && open.bytes > KIN_FILE_SHOWN_MAX_BYTES;
  // Words are read in place only as far as T3's own text preview reads; past it, the row opens it.
  const reads =
    open === undefined || tooLarge || open.bytes > FILE_TEXT_PREVIEW_MAX_BYTES
      ? null
      : kinFileReadsAs(open);

  // Reads the newest bytes again, so a file brought back shows as it is now.
  const fresh = async () => {
    const answer = await getFile({ environmentId, input: { orgId, id: fileId } });
    const opened = AsyncResult.isSuccess(answer) ? answer.value.open : undefined;
    if (opened !== undefined) return opened;
    const cause = AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null;
    if (!kinFailure(cause, "", undefined, m).retry) setAgain(null);
    setProblem(kinFilesRefusal(cause, m(KIN_FILES.openFailed)));
    return null;
  };

  const share = async () => {
    setProblem(null);
    setAgain("share");
    setBusy("share");
    const opened = await fresh();
    if (opened === null) return setBusy(null);
    const said = await kinFilesShare({
      environmentId,
      path: opened.url,
      file: { name: opened.name, mimeType: opened.mimeType },
      signal: scope.current.signal,
    });
    setBusy(null);
    // Only a copy that never arrived is worth another try; the share sheet's own refusal isn't.
    if (said !== m(KIN_FILES.openFailed)) setAgain(null);
    setProblem(said);
  };

  const view = async () => {
    setProblem(null);
    setAgain("view");
    setBusy("view");
    const opened = await fresh();
    if (opened === null) return setBusy(null);
    const { signal } = scope.current;
    const local = await kinFilesFetchLocal(environmentId, opened.url, signal);
    if (signal.aborted) return local?.dispose();
    setBusy(null);
    if (local === null) return setProblem(m(KIN_FILES.openFailed));
    const file = { name: opened.name, mimeType: opened.mimeType };
    setViewing({
      source: {
        kind: kinFilePreviewKind(file),
        ...file,
        uri: local.uri,
        actionsSource: { ...file, uri: local.uri },
      },
      dispose: local.dispose,
    });
  };

  return (
    <KinFileFrame title={item.name} subtitle={subtitle === "" ? null : subtitle} onBack={back}>
      {item.untrusted === true ? (
        <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
          {m(KIN_FILES.fromOutsideNote)}
          {item.afterReading === undefined
            ? null
            : ` ${m(KIN_FILES.savedAfterReading(item.afterReading))}`}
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
                  label: m(KIN_RETRY),
                  onPress: () => retry(() => void (again === "share" ? share() : view())),
                  pending: reconnecting,
                },
              })}
        />
      )}
      {open === undefined ? (
        <EmptyState
          variant="plain"
          title={m(KIN_FILES.viewerGone)}
          detail={m(KIN_FILES.viewerGoneDetail)}
        />
      ) : tooLarge ? (
        <Text textRole="body" className="px-3 text-foreground-muted">
          {m(KIN_FILES.tooLarge)}
        </Text>
      ) : reads !== null ? (
        <KinFileText
          key={pictureKey}
          environmentId={environmentId}
          url={open.url}
          name={item.name}
          reads={reads}
        />
      ) : open.mimeType.startsWith("image/") ? (
        <KinFilePicture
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
              label={m(KIN_FILES.open)}
              {...(busy === "view" ? { detail: m(KIN_FILES.opening) } : {})}
              disabled={waiting}
              onPress={() => void view()}
            />
          )}
          <ListRow
            icon="square.and.arrow.up"
            label={m(KIN_FILES.share)}
            {...(busy === "share" ? { detail: m(KIN_FILES.opening) } : {})}
            disabled={waiting}
            onPress={() => void share()}
          />
          {rows === null || !canImport ? null : (
            <ListRow
              icon="tray.and.arrow.down"
              label={m(KIN_IMPORT_FILE.action)}
              disabled={waiting}
              onPress={() =>
                navigation.navigate("KinEngineImportTo", {
                  environmentId: String(environmentId),
                  orgId: String(orgId),
                  name: rows,
                  file: { from: "files", id: String(fileId) },
                })
              }
            />
          )}
          {!canPost || !kinFileSendable(item) ? null : (
            <ListRow
              icon="bubble.left"
              label={m(KIN_FILE_SEND.action)}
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
      <KinFileVersions {...props} names={names} now={now} fixed={item.bySpace === true} />
      {sending ? (
        <Suspense fallback={null}>
          <KinFileSendSheet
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
    </KinFileFrame>
  );
}

/** A picture, shown on the page as itself; a tap opens it full screen. */
function KinFilePicture(props: {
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
    void kinFilesFetchLocal(environmentId, url, controller.signal).then((fetched) => {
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
          label={m(KIN_FILES.open)}
          {...(props.busy ? { detail: m(KIN_FILES.opening) } : {})}
          onPress={props.onPress}
        />
      </ListSection>
    );
  if (local === null) return <KinWorkLoading label={props.name} />;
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
function KinFileVersions(
  props: KinWorkTarget & {
    readonly fileId: KinFileId;
    readonly names: Parameters<typeof kinFileVersions>[1];
    readonly now: Date;
    /** Changed where a Space's record holds it, not here. */
    readonly fixed: boolean;
  },
) {
  const m = useMessages();
  const result = useKinFileLines(props, props.fileId);
  const lines = Option.getOrNull(AsyncResult.value(result));
  const changes = useKinFilesChanges(props, m);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{
    readonly tone: "default" | "danger";
    readonly text: string;
  } | null>(null);
  const { retry, reconnecting } = useKinRetry(props.environmentId);
  const refresh = () =>
    retry(() =>
      appAtomRegistry.refresh(
        kinFiles.activity({
          environmentId: props.environmentId,
          input: { orgId: props.orgId, fileId: props.fileId, limit: 50 },
        }),
      ),
    );
  const bringBack = async (version: KinFileVersionView) => {
    if (version.bringBack === null) return;
    setBusy(true);
    setSaid(null);
    const outcome = await changes.bringBack(props.fileId, version.bringBack);
    setBusy(false);
    setSaid(
      outcome._tag === "done"
        ? { tone: "default", text: m(KIN_FILES.broughtBack) }
        : { tone: "danger", text: outcome.text },
    );
  };
  if (lines === null)
    return (
      <ListSection title={m(KIN_FILES.history)}>
        {AsyncResult.isFailure(result) ? (
          <View className="bg-grouped-card p-3">
            <KinLoadFailed
              title={m(KIN_FILES.historyFailed)}
              cause={result.cause}
              onRetry={refresh}
              retrying={reconnecting}
            />
          </View>
        ) : (
          <KinWorkLoading label={m(KIN_FILES.history)} />
        )}
      </ListSection>
    );
  const versions = kinFileVersions(lines.changes, props.names, props.now, m);
  return (
    <View className="gap-2">
      {said === null ? null : (
        <Notice tone={said.tone} message={said.text} onDismiss={() => setSaid(null)} />
      )}
      <ListSection
        title={m(KIN_FILES.history)}
        footer={versions.length < 2 ? m(KIN_FILES.historyEmpty) : m(KIN_FILES.historyDetail)}
      >
        {versions.map((version) => (
          <View key={version.id} className="bg-grouped-card">
            <ListRowLayout
              label={version.who}
              description={[version.what, version.when].filter((one) => one !== "").join(" · ")}
              accessory={
                version.current ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {m(KIN_FILES.versionNow)}
                  </Text>
                ) : version.gone ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {m(KIN_FILES.versionGone)}
                  </Text>
                ) : version.bringBack !== null && changes.canChange && !props.fixed ? (
                  <Button
                    tone="secondary"
                    size="compact"
                    label={m(KIN_FILES.bringBack)}
                    accessibilityLabel={`${m(KIN_FILES.bringBack)}: ${version.who}, ${version.when}`}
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
