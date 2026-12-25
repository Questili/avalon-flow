import type { ComponentProps } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { useFilePreviewGallery } from "../../../components/ui/FilePreviewGallery";
import { PresentationSource } from "../../../components/ui/NativePresentation";
import {
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../../lib/filePreviewGallery";
import { MessageImage, type MessageAttachmentList } from "../../threads/ThreadFeed";
import { useAvalonPicture } from "../state/useAvalonPicture";
import { AvalonPictureFailed } from "./AvalonPictureFailed";

type AttachmentImageProps = ComponentProps<
  NonNullable<ComponentProps<typeof MessageAttachmentList>["ImageComponent"]>
>;

export function AvalonAttachmentImage(props: AttachmentImageProps) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const preview = remoteAttachmentImageSource(props.environmentId, props.attachmentId, props);
  const sourceIdentifier = filePreviewSourceIdentifier(preview);
  const resource = props.unposted === true ? null : preview.resource;
  const picture = useAvalonPicture(props.environmentId, resource, props.mimeType);
  const open = () => props.onPressPreview(withGallery({ ...preview, sourceIdentifier }));

  if (picture._tag === "loading")
    return (
      <View className={`${props.className} items-center justify-center`}>
        <AppActivityIndicator />
      </View>
    );
  if (picture._tag === "failed")
    return (
      <AvalonPictureFailed
        name={props.name}
        problem={picture.problem}
        retrying={picture.retrying}
        onRetry={picture.retry}
        onOpen={picture.canOpen ? open : undefined}
        // No fixed shape: the name and both buttons stay whole at large text sizes.
        className="mt-1.5 min-h-40 rounded-[18px]"
      />
    );

  return (
    <PresentationSource identifier={sourceIdentifier}>
      <MessageImage
        key={picture.loadKey}
        source={picture.source}
        className={props.className}
        accessibilityLabel={gt`Open ${{ name: props.name }}`}
        onPress={open}
        onLoad={picture.onLoad}
        onError={picture.onError}
      />
    </PresentationSource>
  );
}
