import type { AssetUrlState } from "../../../state/asset-url-state";

export type AvalonDocFileShareNotice =
  | { readonly kind: "urlMissingAccess"; readonly retryable: false; readonly pending: false }
  | { readonly kind: "urlDisconnected"; readonly retryable: true; readonly pending: boolean }
  | { readonly kind: "urlFailed"; readonly retryable: true; readonly pending: boolean }
  | {
      readonly kind: "shareFailed";
      readonly message: string;
      readonly retryable: true;
      readonly pending: boolean;
    };

export interface AvalonDocFileShareView {
  readonly ready: boolean;
  readonly loading: boolean;
  readonly disabled: boolean;
  readonly notice: AvalonDocFileShareNotice | null;
}

/**
 * Resolves the Share row and notice state for a doc's generated file so URL resolution failures
 * show a clear cause and retry action (except device access refusals) instead of silently
 * disabling Share.
 */
export function resolveAvalonDocFileShareView(input: {
  readonly asset: AssetUrlState;
  readonly reconnecting: boolean;
  readonly retryingUrl: boolean;
  readonly busy: boolean;
  readonly shareProblem: string | null;
}): AvalonDocFileShareView {
  const { asset, reconnecting, retryingUrl, busy, shareProblem } = input;
  const ready = asset._tag === "Success";
  const pendingReconnectOrRefresh = reconnecting || retryingUrl;
  const loadingUrl = asset._tag === "Loading" || pendingReconnectOrRefresh;
  const loading = busy || loadingUrl;
  const disabled = !ready || loading;

  if (asset._tag === "Failure") {
    if (asset.reason === "missing-file-access") {
      return {
        ready,
        loading,
        disabled,
        notice: { kind: "urlMissingAccess", retryable: false, pending: false },
      };
    }
    if (asset.reason === "disconnected") {
      return {
        ready,
        loading,
        disabled,
        notice: { kind: "urlDisconnected", retryable: true, pending: pendingReconnectOrRefresh },
      };
    }
    return {
      ready,
      loading,
      disabled,
      notice: { kind: "urlFailed", retryable: true, pending: pendingReconnectOrRefresh },
    };
  }

  if (shareProblem !== null) {
    return {
      ready,
      loading,
      disabled,
      notice: {
        kind: "shareFailed",
        message: shareProblem,
        retryable: true,
        pending: busy || reconnecting,
      },
    };
  }

  return { ready, loading, disabled, notice: null };
}

/**
 * Refreshes a signed download URL before sharing so an expired URL after suspension never loops on
 * retry, returning a user-facing error message on failure or null on success.
 */
export async function executeAvalonDocFileShare(deps: {
  readonly refreshUrl: () => Promise<string | null>;
  readonly downloadAndShare: (url: string) => Promise<void>;
  readonly formatError: (cause: unknown) => Promise<string>;
}): Promise<string | null> {
  let url: string | null = null;
  try {
    url = await deps.refreshUrl();
  } catch (cause) {
    return deps.formatError(cause);
  }
  if (url === null) {
    return deps.formatError(new Error("Could not authorize the file URL."));
  }
  try {
    await deps.downloadAndShare(url);
    return null;
  } catch (cause) {
    return deps.formatError(cause);
  }
}
