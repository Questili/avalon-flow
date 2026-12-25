import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AvalonFileId } from "@t3tools/contracts";
import { Image as ExpoImage } from "expo-image";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { avalonFiles, avalonFilesFetchLocal } from "../state/useAvalonFiles";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

const PICTURE = { width: 132, height: 99 } as const;

/** A picture from Files, small, under its name in a row; one that won't load says so there. */
export function AvalonFilePicture(props: {
  readonly target: AvalonWorkTarget;
  readonly id: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const itemAtom = avalonFiles.item({
    environmentId,
    input: { orgId, id: AvalonFileId.make(props.id) },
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

  // A file with nothing to open is only its row.
  if (item !== null && url === null) return null;
  const unread = item === null && AsyncResult.isFailure(read) && !read.waiting;
  const done = fetched?.load === load ? fetched : null;
  if (unread || done?.uri === null)
    return (
      <View className="mt-1 gap-0.5 self-start">
        <Text textRole="caption" className="text-foreground-muted">
          {gt`This picture couldn't be loaded.`}
        </Text>
        <Pressable
          accessibilityRole="button"
          hitSlop={12}
          className="self-start active:opacity-60"
          onPress={() => (unread ? readAgain() : setAttempt((count) => count + 1))}
        >
          <Text textRole="footnote" className="font-t3-medium text-primary-text">
            {m(AVALON_RETRY)}
          </Text>
        </Pressable>
      </View>
    );
  return (
    <View
      className="mt-1 items-center justify-center self-start overflow-hidden rounded-lg bg-subtle-strong"
      style={PICTURE}
    >
      {done === null || done.uri === null ? (
        <AppActivityIndicator size="small" />
      ) : (
        <ExpoImage
          source={{ uri: done.uri }}
          contentFit="cover"
          style={PICTURE}
          accessible={false}
          onError={() => setFetched({ load, uri: null })}
        />
      )}
    </View>
  );
}
