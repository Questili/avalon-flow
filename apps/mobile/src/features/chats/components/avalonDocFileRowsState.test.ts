import { describe, expect, it } from "vite-plus/test";

import { resolveAvalonDocFileShareView } from "./avalonDocFileRowsState";

describe("resolveAvalonDocFileShareView", () => {
  it("shows loading and disables Share while the asset URL is resolving", () => {
    expect(
      resolveAvalonDocFileShareView({
        asset: { _tag: "Loading" },
        retryingUrl: false,
        busy: false,
        shareProblem: null,
      }),
    ).toEqual({
      ready: false,
      loading: true,
      disabled: true,
      notice: null,
    });
  });

  it("exposes a retryable cause when Share URL fails or is disconnected", () => {
    expect(
      resolveAvalonDocFileShareView({
        asset: { _tag: "Failure", reason: "failed" },
        retryingUrl: false,
        busy: false,
        shareProblem: null,
      }),
    ).toEqual({
      ready: false,
      loading: false,
      disabled: true,
      notice: { kind: "urlFailed", retryable: true, pending: false },
    });

    expect(
      resolveAvalonDocFileShareView({
        asset: { _tag: "Failure", reason: "disconnected" },
        retryingUrl: true,
        busy: false,
        shareProblem: null,
      }),
    ).toEqual({
      ready: false,
      loading: true,
      disabled: true,
      notice: { kind: "urlDisconnected", retryable: true, pending: true },
    });
  });

  it("exposes a non-retryable refusal cause when device file access is missing", () => {
    expect(
      resolveAvalonDocFileShareView({
        asset: { _tag: "Failure", reason: "missing-file-access" },
        retryingUrl: false,
        busy: false,
        shareProblem: null,
      }),
    ).toEqual({
      ready: false,
      loading: false,
      disabled: true,
      notice: { kind: "urlMissingAccess", retryable: false, pending: false },
    });
  });

  it("enables Share when ready and surfaces retryable share-sheet errors", () => {
    const success = {
      _tag: "Success" as const,
      url: "https://host.example/att-1",
      expiresAt: 1_762_592_400_000,
    };
    expect(
      resolveAvalonDocFileShareView({
        asset: success,
        retryingUrl: false,
        busy: false,
        shareProblem: null,
      }),
    ).toEqual({
      ready: true,
      loading: false,
      disabled: false,
      notice: null,
    });

    expect(
      resolveAvalonDocFileShareView({
        asset: success,
        retryingUrl: false,
        busy: false,
        shareProblem: "The file could not be opened.",
      }),
    ).toEqual({
      ready: true,
      loading: false,
      disabled: false,
      notice: {
        kind: "shareFailed",
        message: "The file could not be opened.",
        retryable: true,
        pending: false,
      },
    });
  });
});
