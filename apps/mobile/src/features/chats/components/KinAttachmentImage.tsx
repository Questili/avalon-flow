import type { ComponentProps } from "react";
import { useRef } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { useFilePreviewGallery } from "../../../components/ui/FilePreviewGallery";
import { PresentationSource } from "../../../components/ui/NativePresentation";
import {
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../../lib/filePreviewGallery";
import { useAssetUrl, useRefreshAssetUrl } from "../../../state/assets";
import { MessageImage, type MessageAttachmentList } from "../../threads/ThreadFeed";
import { useKinImageTile } from "../state/kinAttachmentTile";

type AttachmentImageProps = ComponentProps<
  NonNullable<ComponentProps<typeof MessageAttachmentList>["ImageComponent"]>
>;

export function KinAttachmentImage(props: AttachmentImageProps) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const preview = remoteAttachmentImageSource(props.environmentId, props.attachmentId, props);
  const sourceIdentifier = filePreviewSourceIdentifier(preview);
  const resource = props.unposted === true ? null : preview.resource;
  const uri = useAssetUrl(props.environmentId, resource);
  const refreshAssetUrl = useRefreshAssetUrl(props.environmentId, resource);
  const retried = useRef(false);
  const tile = useKinImageTile(props.environmentId, resource, uri, props.mimeType, true);

  if (tile === null)
    return (
      <View className={`${props.className} items-center justify-center`}>
        <AppActivityIndicator />
      </View>
    );

  return (
    <PresentationSource identifier={sourceIdentifier}>
      <MessageImage
        source={tile.source}
        className={props.className}
        accessibilityLabel={gt`Open ${{ name: props.name }}`}
        onPress={() => props.onPressPreview(withGallery({ ...preview, sourceIdentifier }))}
        onLoad={() => {
          retried.current = false;
        }}
        onError={() => {
          if (tile.retryOriginal() || tile.fellBack || retried.current) return;
          retried.current = true;
          void refreshAssetUrl();
        }}
      />
    </PresentationSource>
  );
}
