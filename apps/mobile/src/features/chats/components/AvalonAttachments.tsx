import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Image as ExpoImage } from "expo-image";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { FilePreviewGallery } from "../../../components/ui/FilePreviewGallery";
import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { sentImageHandoff } from "../../../lib/sentImageHandoff";
import { MessageAttachmentList } from "../../threads/ThreadFeed";
import { attachmentImageGallery } from "../../threads/messageImageGallery";
import { AvalonAttachmentImage } from "./AvalonAttachmentImage";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

const NO_PLAYBACK = () => undefined;

/** A message's files, drawn by the thread feed's own attachment views at a bubble's width. */
export function AvalonAttachments(props: {
  readonly attachments: ReadonlyArray<AvalonAttachment>;
  readonly environmentId: EnvironmentId;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly unposted?: boolean;
}) {
  if (props.unposted === true) return <AvalonUnpostedAttachments attachments={props.attachments} />;
  return (
    <View className="w-[280px] max-w-full">
      <FilePreviewGallery value={attachmentImageGallery(props.attachments, props.environmentId)}>
        <MessageAttachmentList
          ImageComponent={AvalonAttachmentImage}
          attachments={props.attachments}
          environmentId={props.environmentId}
          onPressPreview={props.onPressPreview}
          onPlaybackStart={NO_PLAYBACK}
        />
      </FilePreviewGallery>
    </View>
  );
}

/**
 * Files of a message the host doesn't have yet. It can't serve their bytes, so each shows the
 * picture this phone still holds or, failing that, its name: never a blank box with a spinner.
 */
function AvalonUnpostedAttachments(props: {
  readonly attachments: ReadonlyArray<AvalonAttachment>;
}) {
  return (
    <View className="w-[280px] max-w-full gap-1.5">
      {props.attachments.map((attachment) => (
        <AvalonUnpostedFile key={attachment.id} attachment={attachment} />
      ))}
    </View>
  );
}

/** One unsent file: its local picture, or its name once that picture is gone or can't load. */
function AvalonUnpostedFile(props: { readonly attachment: AvalonAttachment }) {
  const { attachment } = props;
  const grows = useAvalonTextGrows();
  const [broken, setBroken] = useState(false);
  const local =
    attachment.type === "image" && !broken ? sentImageHandoff("", 0, attachment.id) : undefined;
  if (local !== undefined)
    return (
      <ExpoImage
        source={{ uri: local.uri }}
        accessibilityLabel={attachment.name}
        contentFit="cover"
        onError={() => setBroken(true)}
        style={{ width: "100%", aspectRatio: local.aspectRatio, borderRadius: 18 }}
      />
    );
  return (
    <View className="min-h-11 flex-row items-center gap-2 rounded-[14px] bg-subtle-strong px-3 py-2">
      <SymbolView
        name={attachment.type === "image" ? "photo" : "doc"}
        size={16}
        tintColorClassName="accent-icon-muted"
      />
      <Text
        textRole="footnote"
        numberOfLines={avalonLines(2, grows)}
        className="min-w-0 flex-1 text-foreground"
      >
        {attachment.name}
      </Text>
    </View>
  );
}
