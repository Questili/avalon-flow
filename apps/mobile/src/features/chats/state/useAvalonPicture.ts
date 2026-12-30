import type { AssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ImageSource } from "expo-image";
import { useRef, useState } from "react";

import { useImageAssetUrlState, useRefreshAssetUrl } from "../../../state/assets";
import { useAvalonImageTile } from "./avalonAttachmentTile";

/** Why a picture isn't shown: no connection to ask over, or it wouldn't load or draw. */
export type AvalonPictureProblem = "offline" | "failed";

export type AvalonPicture =
  | { readonly _tag: "loading" }
  | {
      readonly _tag: "failed";
      readonly problem: AvalonPictureProblem;
      /** Its address resolved, so the file is there to open even though it didn't draw. */
      readonly canOpen: boolean;
      readonly retrying: boolean;
      readonly retry: () => void;
    }
  | {
      readonly _tag: "ready";
      readonly source: ImageSource;
      /** Changes when the same address is tried again, which the image view won't do itself. */
      readonly loadKey: string;
      readonly onLoad: () => void;
      readonly onError: () => void;
    };

/** How getting one picture has gone. A recycled list row shows another through the same state. */
type PictureTries = {
  readonly key: string;
  readonly count: number;
  /** Being asked for again, and what it says meanwhile: null while it renews by itself. */
  readonly renewing: { readonly said: AvalonPictureProblem | null } | null;
  readonly broken: { readonly uri: string; readonly problem: AvalonPictureProblem } | null;
};

/**
 * One of the host's pictures, from its signed address to its pixels. An address that stops working
 * is asked for again once by itself; after that the picture says it failed and waits for a retry.
 */
export function useAvalonPicture(
  environmentId: EnvironmentId,
  resource: AssetResource | null,
  mimeType: string,
): AvalonPicture {
  const asset = useImageAssetUrlState(environmentId, resource);
  const refresh = useRefreshAssetUrl(environmentId, resource);
  const uri = asset._tag === "Success" ? asset.url : null;
  const tile = useAvalonImageTile(environmentId, resource, uri, mimeType, false);
  const key = JSON.stringify([environmentId, resource]);
  const [held, setHeld] = useState<PictureTries | null>(null);
  const tries = held?.key === key ? held : null;
  const renewed = useRef<string | null>(null);

  const renew = async (said: AvalonPictureProblem | null) => {
    renewed.current = key;
    const count = tries?.count ?? 0;
    setHeld({ key, count, renewing: { said }, broken: null });
    const next = await refresh().catch(() => null);
    // A refusal shows in `asset`; an address kept without an answer means nobody could be asked.
    const broken = next === null && uri !== null ? { uri, problem: "offline" as const } : null;
    // By now the row may show another picture, whose own tries this answer isn't about.
    setHeld((now) => (now?.key === key ? { key, count: count + 1, renewing: null, broken } : now));
  };

  // Nothing to ask for yet, such as a picture still being sent: there is nothing to retry either.
  if (resource === null) return { _tag: "loading" };
  const renewing = tries?.renewing ?? null;
  const broken = tries?.broken ?? null;
  const problem =
    renewing !== null
      ? renewing.said
      : asset._tag === "Failure"
        ? asset.reason === "disconnected"
          ? "offline"
          : "failed"
        : broken !== null && broken.uri === uri
          ? broken.problem
          : null;
  if (problem !== null)
    return {
      _tag: "failed",
      problem,
      canOpen: uri !== null,
      retrying: renewing !== null,
      retry: () => void renew(problem),
    };
  if (renewing !== null || uri === null || tile === null) return { _tag: "loading" };
  return {
    _tag: "ready",
    source: tile.source,
    loadKey: String(tries?.count ?? 0),
    onLoad: () => {
      renewed.current = null;
    },
    onError: () => {
      if (tile.retryOriginal()) return;
      if (renewed.current === key)
        setHeld({
          key,
          count: tries?.count ?? 0,
          renewing: null,
          broken: { uri, problem: "failed" },
        });
      else void renew(null);
    },
  };
}
