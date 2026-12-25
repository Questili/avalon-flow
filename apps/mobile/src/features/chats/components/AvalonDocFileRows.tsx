import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonDocFileLine } from "@t3tools/client-runtime/avalon/avalonInvoices";
import { EnvironmentId, type AvalonDocFile } from "@t3tools/contracts";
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
import { resolveAvalonDocFileShareView } from "./avalonDocFileRowsState";

async function shareFile(
  url: string,
  attachment: { readonly name: string; readonly mimeType: string },
): Promise<string | null> {
  try {
    await downloadAndShareAttachment({ url, attachment, signal: new AbortController().signal });
    return null;
  } catch (cause) {
    return nativeViewerErrorMessage(cause, await getMessages());
  }
}

/** Shares a doc's made file through the system sheet, once its download address is known. */
function useAvalonDocFileShare(environmentId: EnvironmentId, file: AvalonDocFile) {
  const resource = avalonDocFileResource(file);
  const preview = avalonDocFilePreview(environmentId, file);
  const asset = useAssetUrlState(environmentId, resource);
  const refreshUrl = useRefreshAssetUrl(environmentId, resource);
  const url = asset._tag === "Success" ? asset.url : null;
  const [retryingUrl, setRetryingUrl] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const retryUrl = async () => {
    if (retryingUrl) return;
    setRetryingUrl(true);
    try {
      await refreshUrl();
    } catch {
      // Asset state already reports the failure reason.
    }
    setRetryingUrl(false);
  };
  const share = async () => {
    if (url === null || busy) return;
    setBusy(true);
    setProblem(null);
    setProblem(await shareFile(url, { name: file.name, mimeType: file.mimeType }));
    setBusy(false);
  };
  return {
    preview,
    asset,
    ready: url !== null,
    loadingUrl: asset._tag === "Loading" || retryingUrl,
    retryingUrl,
    busy,
    problem,
    dismissProblem: () => setProblem(null),
    retryUrl,
    share,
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
          onPress={() => void shared.share()}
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
                  onPress: () =>
                    void (view.notice?.kind === "shareFailed" ? shared.share() : shared.retryUrl()),
                },
              }
            : {})}
        />
      )}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}
