import {
  AVALON_SEND_COPY,
  type AvalonSendView,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { avalonDocFilePreview } from "../avalonDocFileLook";
import { useEngineOpenFile } from "../engine/useEngineOpenFile";

const ATTACHED = (name: string) => msg`Attached: ${{ name }}`;

/**
 * The files a mail carries, each opened from here before it goes: one made in the same turn by its
 * own bytes, any other on its own screen, with the reader's own access.
 */
export function AvalonSendFiles(props: {
  readonly files: AvalonSendView["attachments"];
  readonly papers: ReadonlyArray<AvalonDocFile>;
  readonly orgId: AvalonOrgId;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId } = props;
  const openFile = useEngineOpenFile({ environmentId, orgId });
  const navigation = useNavigation();
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  return (
    <>
      {props.files.map((file) => {
        const paper = props.papers.find((one) => one.sha256 === file.sha256);
        const { opens } = file;
        const open =
          paper !== undefined
            ? () => setPreview(avalonDocFilePreview(environmentId, paper))
            : opens === null
              ? null
              : opens.kind === "file"
                ? () => openFile(opens.id, file.name)
                : () => navigation.navigate("AvalonDoc", { environmentId, orgId, doc: opens.key });
        const words = (
          <>
            <Text textRole="footnote" className="font-t3-medium text-foreground">
              {m(ATTACHED(file.name))}
            </Text>
            {file.detail === "" ? null : (
              <Text textRole="caption" className="text-foreground-muted">
                {file.detail}
              </Text>
            )}
          </>
        );
        return open === null ? (
          <View key={file.key} accessible className="gap-0.5">
            {words}
            <Text textRole="caption" className="text-foreground-muted">
              {m(AVALON_SEND_COPY.cantOpen)}
            </Text>
          </View>
        ) : (
          <Pressable
            key={file.key}
            accessibilityRole="button"
            accessibilityLabel={[gt`Preview ${{ name: file.name }}`, file.detail]
              .filter(Boolean)
              .join(", ")}
            onPress={open}
            className="min-h-11 flex-row items-center gap-2 active:opacity-60"
          >
            <View className="min-w-0 flex-1 gap-0.5">{words}</View>
            <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-muted" />
          </Pressable>
        );
      })}
      {preview === null ? null : (
        <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
      )}
    </>
  );
}
