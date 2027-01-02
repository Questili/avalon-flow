import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonBillAsFile, avalonBillIsPdf } from "@t3tools/client-runtime/avalon/avalonBills";
import type { AvalonFileRef } from "@t3tools/contracts/avalonMoney";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Image as ExpoImage } from "expo-image";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { cn } from "../../../lib/cn";
import { useAvalonPicture } from "../state/useAvalonPicture";
import { AvalonPictureFailed } from "./AvalonPictureFailed";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

/**
 * A bill's file: a photo from the host's signed address, drawn small on a row or large enough to
 * read on its form, opening the original on a tap; a PDF as its tile, or its row on the form. A
 * photo that won't load keeps its name and its way to the original, and can be tried again.
 */
export function AvalonBillPicture(props: {
  readonly file: Pick<AvalonFileRef, "attachmentId" | "name" | "mimeType">;
  readonly picture: Pick<AvalonFileRef, "attachmentId" | "name" | "mimeType">;
  readonly name: string;
  readonly environmentId: EnvironmentId;
  readonly large?: boolean;
  readonly disabled?: boolean;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const grows = useAvalonTextGrows();
  const gt = useGT();
  const m = useMessages();
  const { file, picture, name, large, disabled } = props;
  const pdf = avalonBillIsPdf(file);
  const asFile = avalonBillAsFile(file);
  const resource = {
    _tag: "attachment" as const,
    attachmentId: file.attachmentId,
    fileName: file.name,
    mimeType: pdf ? "application/pdf" : file.mimeType,
  };
  const shown = {
    _tag: "attachment" as const,
    attachmentId: picture.attachmentId,
    fileName: picture.name,
    mimeType: picture.mimeType,
  };
  const photo = useAvalonPicture(props.environmentId, asFile ? null : shown, picture.mimeType);
  const open = () =>
    props.onPreview({
      kind: pdf ? "pdf" : asFile ? "document" : "image",
      name,
      mimeType: resource.mimeType,
      environmentId: props.environmentId,
      resource,
    });
  if (large && asFile)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open ${{ name }}`}
        disabled={disabled}
        onPress={open}
        className="min-h-11 flex-row items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 active:opacity-70"
      >
        <SymbolView name="doc.text" size={20} tintColorClassName="accent-icon-muted" />
        <Text textRole="body" className="flex-1 text-foreground">
          {name}
        </Text>
      </Pressable>
    );
  const failed = !asFile && photo._tag === "failed" ? photo : null;
  if (large && failed !== null)
    return (
      <AvalonPictureFailed
        name={name}
        problem={failed.problem}
        retrying={failed.retrying}
        onRetry={failed.retry}
        onOpen={disabled ? undefined : open}
        className="min-h-72 rounded-xl border border-border"
      />
    );
  const tile = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open ${{ name }}`}
      disabled={disabled}
      onPress={open}
      className={cn(
        "items-center justify-center overflow-hidden rounded-xl border border-border bg-subtle-strong active:opacity-70",
        large ? "h-72 w-full" : "size-16",
      )}
    >
      {asFile ? (
        <SymbolView name="doc.text" size={22} tintColorClassName="accent-icon-muted" />
      ) : photo._tag === "ready" ? (
        <ExpoImage
          key={photo.loadKey}
          source={photo.source}
          style={large ? { width: "100%", height: "100%" } : { width: 64, height: 64 }}
          contentFit={large ? "contain" : "cover"}
          contentPosition="top"
          recyclingKey={picture.attachmentId}
          accessibilityIgnoresInvertColors
          onLoad={photo.onLoad}
          onError={photo.onError}
        />
      ) : photo._tag === "failed" ? (
        <SymbolView name="photo" size={22} tintColorClassName="accent-icon-muted" />
      ) : (
        <AppActivityIndicator />
      )}
    </Pressable>
  );
  if (failed === null) return tile;
  return (
    <View className="w-16 items-center">
      {tile}
      <Text
        textRole="caption"
        numberOfLines={avalonLines(1, grows)}
        ellipsizeMode="middle"
        className="pt-1 text-foreground-muted"
      >
        {name}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${m(AVALON_RETRY)}: ${name}`}
        accessibilityState={{ busy: failed.retrying, disabled: failed.retrying }}
        disabled={failed.retrying}
        onPress={failed.retry}
        className="min-h-11 w-full items-center justify-center active:opacity-60 disabled:opacity-40"
      >
        <Text textRole="caption" className="text-center font-t3-medium text-primary-text">
          {m(AVALON_RETRY)}
        </Text>
      </Pressable>
    </View>
  );
}
