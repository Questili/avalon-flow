import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonDocFileLine } from "@t3tools/client-runtime/avalon/avalonInvoices";
import type { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getMessages, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import {
  downloadAndShareAttachment,
  nativeViewerErrorMessage,
} from "../../../lib/attachmentDownload";
import { useAssetUrlState, useRefreshAssetUrl } from "../../../state/assets";
import { avalonDocFilePreview, avalonDocFileResource } from "../avalonDocFileLook";
import { useAvalonRetry } from "../state/useAvalonReconnect";
import { executeAvalonDocFileShare, resolveAvalonDocFileShareView } from "./avalonDocFileRowsState";

/** Shares a doc's made file through the system sheet, reauthorizing its URL before download. */
function useAvalonDocFileShare(environmentId: EnvironmentId, file: AvalonDocFile) {
  const resource = avalonDocFileResource(file);
  const preview = avalonDocFilePreview(environmentId, file);
  const asset = useAssetUrlState(environmentId, resource);
  const refreshUrl = useRefreshAssetUrl(environmentId, resource);
  const { retry: reconnectAndRun, reconnecting } = useAvalonRetry(environmentId);
  const url = asset._tag === "Success" ? asset.url : null;
  const [retryingUrl, setRetryingUrl] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const doRefreshUrl = async () => {
    if (retryingUrl) return;
    setRetryingUrl(true);
    try {
      await refreshUrl();
    } catch {
      // Asset state already reports the failure reason.
    }
    setRetryingUrl(false);
  };
  const retryUrl = () => {
    reconnectAndRun(() => {
      void doRefreshUrl();
    });
  };
  const runShare = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const error = await executeAvalonDocFileShare({
      refreshUrl,
      downloadAndShare: (freshUrl) =>
        downloadAndShareAttachment({
          url: freshUrl,
          attachment: { name: file.name, mimeType: file.mimeType },
          signal: new AbortController().signal,
        }),
      formatError: async (cause) => nativeViewerErrorMessage(cause, await getMessages()),
    });
    setProblem(error);
    setBusy(false);
  };
  const share = () => {
    if (url === null || busy) return;
    void runShare();
  };
  const retryShare = () => {
    reconnectAndRun(() => {
      void runShare();
    });
  };
  return {
    preview,
    asset,
    reconnecting,
    retryingUrl,
    busy,
    problem,
    dismissProblem: () => setProblem(null),
    retryUrl,
    share,
    retryShare,
  };
}

export function AvalonDocFileRows(props: {
  readonly environmentId: EnvironmentId;
  readonly file: AvalonDocFile;
}) {
  const gt = useGT();
  const m = useMessages();
  const { file } = props;
  const shared = useAvalonDocFileShare(props.environmentId, file);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const view = resolveAvalonDocFileShareView({
    asset: shared.asset,
    reconnecting: shared.reconnecting,
    retryingUrl: shared.retryingUrl,
    busy: shared.busy,
    shareProblem: shared.problem,
  });
  const noticeMessage =
    view.notice === null
      ? null
      : view.notice.kind === "urlMissingAccess"
        ? gt`This device isn't allowed to download this file to share it.`
        : view.notice.kind === "urlDisconnected"
          ? gt`This file can't be shared while disconnected.`
          : view.notice.kind === "urlFailed"
            ? gt`Couldn't prepare a share link for this file.`
            : view.notice.message;
  return (
    <View className="gap-2">
      <ListSection>
        {/* The file's own row opens it. */}
        <ListRow
          icon="doc.text"
          label={file.name}
          description={avalonDocFileLine(file)}
          onPress={() => setPreview(shared.preview)}
        />
        <ListActionRow
          label={gt`Share or save`}
          loading={view.loading}
          disabled={view.disabled}
          onPress={shared.share}
        />
      </ListSection>
      {view.notice === null || noticeMessage === null ? null : (
        <Notice
          message={noticeMessage}
          tone="danger"
          {...(view.notice.kind === "shareFailed" ? { onDismiss: shared.dismissProblem } : {})}
          {...(view.notice.retryable
            ? {
                action: {
                  label: m(AVALON_RETRY),
                  pending: view.notice.pending,
                  onPress: view.notice.kind === "shareFailed" ? shared.retryShare : shared.retryUrl,
                },
              }
            : {})}
        />
      )}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}
