import { AvalonFileId } from "@t3tools/contracts";
import { Image as ExpoImage } from "expo-image";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { avalonFilesFetchLocal, useAvalonFileItem } from "../state/useAvalonFiles";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

const PICTURE = { width: 132, height: 99 } as const;

/** A picture from Files, small, under its name in a row. Nothing until it reaches this phone. */
export function AvalonFilePicture(props: {
  readonly target: AvalonWorkTarget;
  readonly id: string;
}) {
  const { environmentId } = props.target;
  const item = Option.getOrNull(
    AsyncResult.value(useAvalonFileItem(props.target, AvalonFileId.make(props.id))),
  );
  const url = item?.open?.url ?? null;
  const [uri, setUri] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the picture's bytes into this phone's cache while the row shows it
  useEffect(() => {
    if (url === null) return;
    const controller = new AbortController();
    let held: { readonly dispose: () => void } | null = null;
    void avalonFilesFetchLocal(environmentId, url, controller.signal).then((fetched) => {
      if (controller.signal.aborted) return fetched?.dispose();
      held = fetched;
      setUri(fetched?.uri ?? null);
    });
    return () => {
      controller.abort();
      held?.dispose();
    };
  }, [environmentId, url]);
  return uri === null ? null : (
    <View className="mt-1 self-start overflow-hidden rounded-lg">
      <ExpoImage source={{ uri }} contentFit="cover" style={PICTURE} accessible={false} />
    </View>
  );
}
