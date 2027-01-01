import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { View } from "react-native";

import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { AvalonAttachments } from "./AvalonAttachments";

/** The files sent with a question, over its card in a sheet: each opens over that sheet. */
export function AvalonAskFiles(props: {
  readonly attachments: ReadonlyArray<AvalonAttachment>;
  readonly environmentId: EnvironmentId;
}) {
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  return (
    <View className="pb-3">
      <AvalonAttachments {...props} onPressPreview={setPreview} />
      {preview === null ? null : (
        <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
      )}
    </View>
  );
}
