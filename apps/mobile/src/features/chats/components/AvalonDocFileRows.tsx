import { avalonDocFileLine } from "@t3tools/client-runtime/avalon/avalonInvoices";
import { EnvironmentId, type AvalonDocFile } from "@t3tools/contracts";
import { getMessages, useGT } from "gt-react-native";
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
import { useAssetUrlState } from "../../../state/assets";
import { avalonDocFilePreview, avalonDocFileResource } from "../avalonDocFileLook";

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
  const preview = avalonDocFilePreview(environmentId, file);
  const asset = useAssetUrlState(environmentId, avalonDocFileResource(file));
  const url = asset._tag === "Success" ? asset.url : null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const share = async () => {
    if (url === null) return;
    setBusy(true);
    setProblem(null);
    setProblem(await shareFile(url, { name: file.name, mimeType: file.mimeType }));
    setBusy(false);
  };
  return { preview, ready: url !== null, busy, problem, share };
}

export function AvalonDocFileRows(props: {
  readonly environmentId: EnvironmentId;
  readonly file: AvalonDocFile;
}) {
  const gt = useGT();
  const { file } = props;
  const shared = useAvalonDocFileShare(props.environmentId, file);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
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
          loading={shared.busy}
          disabled={!shared.ready || shared.busy}
          onPress={() => void shared.share()}
        />
      </ListSection>
      {shared.problem === null ? null : <Notice message={shared.problem} tone="danger" />}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}
