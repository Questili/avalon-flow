import type { AvalonFileIcon } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Image as ExpoImage } from "expo-image";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { cn } from "../../../lib/cn";
import { avalonFilesFetchLocal } from "../state/useAvalonFiles";

/** Each kind's drawing and colour. The row says the kind in words too. */
export const AVALON_FILE_LOOK: Record<
  AvalonFileIcon,
  { readonly icon: AppSymbolName; readonly tint: string; readonly fill: string }
> = {
  folder: { icon: "folder.fill", tint: "accent-primary-text", fill: "bg-primary/10" },
  doc: {
    icon: "doc.text",
    tint: "accent-adaptive-indigo-600-300",
    fill: "bg-adaptive-indigo-500-a12-a16",
  },
  pdf: {
    icon: "doc.richtext",
    tint: "accent-adaptive-rose-600-400",
    fill: "bg-adaptive-rose-500-a12-a16",
  },
  sheet: {
    icon: "tablecells",
    tint: "accent-adaptive-emerald-600-400",
    fill: "bg-adaptive-emerald-500-a12-a16",
  },
  image: {
    icon: "photo",
    tint: "accent-adaptive-sky-600-400",
    fill: "bg-adaptive-sky-500-a12-a16",
  },
  audio: {
    icon: "waveform",
    tint: "accent-adaptive-violet-600-400",
    fill: "bg-adaptive-violet-500-a12-a16",
  },
  video: {
    icon: "film",
    tint: "accent-adaptive-amber-700-300",
    fill: "bg-adaptive-amber-500-a12-a16",
  },
  file: { icon: "doc", tint: "accent-icon-muted", fill: "bg-adaptive-neutral-500-a10-a16" },
};

/** A file at a glance: a picture itself, anything else its kind. The name beside it says the rest. */
export function AvalonFileMark(props: {
  readonly icon: AvalonFileIcon;
  readonly size: "row" | "tile";
  /** Drawn in place of the kind's own, as Recent is. */
  readonly symbol?: AppSymbolName;
  readonly environmentId: EnvironmentId;
  /** A picture's small tile on the host (`avalonFileTilePath`). */
  readonly tile: string | null;
}) {
  const look = AVALON_FILE_LOOK[props.icon];
  const picture = useTile(props.environmentId, props.tile);
  const tile = props.size === "tile";
  return (
    <View
      className={cn(
        "shrink-0 items-center justify-center overflow-hidden",
        tile ? "size-16 rounded-2xl" : "size-10 rounded-xl",
        look.fill,
      )}
    >
      {picture.uri === null ? (
        <SymbolView
          name={props.symbol ?? look.icon}
          size={tile ? 30 : 20}
          tintColorClassName={look.tint}
          type="monochrome"
        />
      ) : (
        <ExpoImage
          source={{ uri: picture.uri }}
          contentFit="cover"
          style={{ width: "100%", height: "100%" }}
          accessible={false}
          onError={picture.drop}
        />
      )}
    </View>
  );
}

/** The tile's copy on this phone while its row is drawn; none until it comes, or when it can't. */
function useTile(environmentId: EnvironmentId, path: string | null) {
  const [read, setRead] = useState<{ readonly path: string; readonly uri: string } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the tile into this phone's cache while its row is drawn, and deletes it after
  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    let held: { readonly dispose: () => void } | null = null;
    void avalonFilesFetchLocal(environmentId, path, controller.signal)
      .catch(() => null)
      .then((local) => {
        if (controller.signal.aborted) return local?.dispose();
        held = local;
        if (local !== null) setRead({ path, uri: local.uri });
      });
    return () => {
      controller.abort();
      held?.dispose();
    };
  }, [environmentId, path]);
  // A recycled row holds the last file's tile until its own is read.
  return { uri: read !== null && read.path === path ? read.uri : null, drop: () => setRead(null) };
}
