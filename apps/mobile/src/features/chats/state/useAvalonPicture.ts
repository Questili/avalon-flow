import type { AssetResource, EnvironmentId } from "@t3tools/contracts";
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
  // A recycled list row shows another picture through the same state, so all of it names its own.
  const key = JSON.stringify([environmentId, resource]);
  const [broken, setBroken] = useState<{
    readonly uri: string;
    readonly problem: AvalonPictureProblem;
  } | null>(null);
  const [renewing, setRenewing] = useState<{
    readonly key: string;
    /** What it says meanwhile; null while it is renewed by itself. */
    readonly problem: AvalonPictureProblem | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const renewed = useRef<string | null>(null);

  const renew = async (problem: AvalonPictureProblem | null) => {
    renewed.current = key;
    setRenewing({ key, problem });
    const next = await refresh().catch(() => null);
    setRenewing((held) => (held?.key === key ? null : held));
    // A refusal shows in `asset`; an address kept without an answer means nobody could be asked.
    setBroken(next === null && uri !== null ? { uri, problem: "offline" } : null);
    setAttempt((count) => count + 1);
  };

  const busy = renewing?.key === key ? renewing : null;
  const problem =
    busy !== null
      ? busy.problem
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
      retrying: busy !== null,
      retry: () => void renew(problem),
    };
  if (busy !== null || uri === null || tile === null) return { _tag: "loading" };
  return {
    _tag: "ready",
    source: tile.source,
    loadKey: String(attempt),
    onLoad: () => {
      renewed.current = null;
    },
    onError: () => {
      if (tile.retryOriginal()) return;
      if (renewed.current === key) setBroken({ uri, problem: "failed" });
      else void renew(null);
    },
  };
}
