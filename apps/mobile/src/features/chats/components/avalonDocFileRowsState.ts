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
  readonly retryingUrl: boolean;
  readonly busy: boolean;
  readonly shareProblem: string | null;
}): AvalonDocFileShareView {
  const { asset, retryingUrl, busy, shareProblem } = input;
  const ready = asset._tag === "Success";
  const loadingUrl = asset._tag === "Loading" || retryingUrl;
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
        notice: { kind: "urlDisconnected", retryable: true, pending: retryingUrl },
      };
    }
    return {
      ready,
      loading,
      disabled,
      notice: { kind: "urlFailed", retryable: true, pending: retryingUrl },
    };
  }

  if (shareProblem !== null) {
    return {
      ready,
      loading,
      disabled,
      notice: { kind: "shareFailed", message: shareProblem, retryable: true, pending: busy },
    };
  }

  return { ready, loading, disabled, notice: null };
}
