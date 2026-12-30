import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AvalonFileId } from "@t3tools/contracts/avalonChat";
import { Image as ExpoImage } from "expo-image";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { avalonFiles, avalonFilesFetchLocal } from "../state/useAvalonFiles";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

const PICTURE = { width: 132, height: 99 } as const;

export type AvalonFilePictureState =
  /** The file has nothing to open: it is only its row. */
  | { readonly _tag: "none" }
  | { readonly _tag: "loading" }
  | { readonly _tag: "ready"; readonly uri: string; readonly onError: () => void }
  | { readonly _tag: "failed"; readonly retry: () => void };

/** A picture from Files, fetched onto this phone while its row is shown. */
export function useAvalonFilePicture(target: AvalonWorkTarget, id: string): AvalonFilePictureState {
  const { environmentId, orgId } = target;
  const itemAtom = avalonFiles.item({
    environmentId,
    input: { orgId, id: AvalonFileId.make(id) },
  });
  const read = useAtomValue(itemAtom);
  const readAgain = useAtomRefresh(itemAtom);
  const item = Option.getOrNull(AsyncResult.value(read));
  const url = item?.open?.url ?? null;
  const [attempt, setAttempt] = useState(0);
  const load = JSON.stringify([environmentId, url, attempt]);
  // What this load came to: its copy on this phone, or null when it didn't come or didn't draw.
  const [fetched, setFetched] = useState<{
    readonly load: string;
    readonly uri: string | null;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the picture's bytes into this phone's cache while the row shows it
  useEffect(() => {
    if (url === null) return;
    const controller = new AbortController();
    let held: { readonly dispose: () => void } | null = null;
    void avalonFilesFetchLocal(environmentId, url, controller.signal)
      .catch(() => null)
      .then((local) => {
        if (controller.signal.aborted) return local?.dispose();
        held = local;
        setFetched({ load, uri: local?.uri ?? null });
      });
    return () => {
      controller.abort();
      held?.dispose();
    };
  }, [environmentId, url, load]);

  if (item !== null && url === null) return { _tag: "none" };
  if (item === null && AsyncResult.isFailure(read) && !read.waiting)
    return { _tag: "failed", retry: readAgain };
  if (fetched?.load !== load) return { _tag: "loading" };
  if (fetched.uri === null)
    return { _tag: "failed", retry: () => setAttempt((count) => count + 1) };
  return {
    _tag: "ready",
    uri: fetched.uri,
    onError: () => setFetched({ load, uri: null }),
  };
}

/** The picture, small, under its file's name in a row. */
export function AvalonFilePicture(props: {
  readonly picture: Extract<AvalonFilePictureState, { readonly _tag: "loading" | "ready" }>;
}) {
  const { picture } = props;
  return (
    <View
      className="mt-1 items-center justify-center self-start overflow-hidden rounded-lg bg-subtle-strong"
      style={PICTURE}
    >
      {picture._tag === "loading" ? (
        <AppActivityIndicator size="small" />
      ) : (
        <ExpoImage
          source={{ uri: picture.uri }}
          contentFit="cover"
          style={PICTURE}
          accessible={false}
          onError={picture.onError}
        />
      )}
    </View>
  );
}

/**
 * Says a row's picture didn't load, with its retry. It goes under the row, never in it: a row that
 * opens is one button to a screen reader, which would reach neither.
 */
export function AvalonFilePictureFailed(props: {
  readonly name: string;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1 pr-4 pb-3 pl-13">
      <Text
        textRole="caption"
        accessibilityLiveRegion="polite"
        className="shrink text-foreground-muted"
      >
        {gt`This picture couldn't be loaded.`}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${m(AVALON_RETRY)}: ${props.name}`}
        hitSlop={12}
        className="active:opacity-60"
        onPress={props.onRetry}
      >
        <Text textRole="footnote" className="font-t3-medium text-primary-text">
          {m(AVALON_RETRY)}
        </Text>
      </Pressable>
    </View>
  );
}
