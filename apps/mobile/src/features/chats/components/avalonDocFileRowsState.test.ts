import { describe, expect, it, vi } from "vite-plus/test";

import { executeAvalonDocFileShare, resolveAvalonDocFileShareView } from "./avalonDocFileRowsState";

describe("resolveAvalonDocFileShareView", () => {
  it("shows loading and disables Share while the asset URL is resolving", () => {
    expect(
      resolveAvalonDocFileShareView({
        asset: { _tag: "Loading" },
        reconnecting: false,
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

  it("exposes a retryable cause when Share URL fails or is disconnected, reflecting reconnect progress", () => {
    expect(
      resolveAvalonDocFileShareView({
        asset: { _tag: "Failure", reason: "failed" },
        reconnecting: false,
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
        reconnecting: true,
        retryingUrl: false,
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
        reconnecting: false,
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
        reconnecting: false,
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
        reconnecting: true,
        retryingUrl: false,
        busy: false,
        shareProblem: "The file could not be opened.",
      }),
    ).toEqual({
      ready: true,
      loading: true,
      disabled: true,
      notice: {
        kind: "shareFailed",
        message: "The file could not be opened.",
        retryable: true,
        pending: true,
      },
    });
  });
});

describe("executeAvalonDocFileShare", () => {
  it("refreshes the signed URL before downloading so expired URLs recover on share or retry", async () => {
    const downloaded: Array<string> = [];
    const result = await executeAvalonDocFileShare({
      refreshUrl: async () => "https://host.example/att-1?sig=fresh",
      downloadAndShare: async (url) => {
        downloaded.push(url);
      },
      formatError: async () => "unexpected",
    });
    expect(result).toBeNull();
    expect(downloaded).toEqual(["https://host.example/att-1?sig=fresh"]);
  });

  it("surfaces a formatted error when refreshing the URL returns null or fails", async () => {
    const download = vi.fn(async () => {});
    const nullResult = await executeAvalonDocFileShare({
      refreshUrl: async () => null,
      downloadAndShare: download,
      formatError: async () => "The file could not be opened.",
    });
    expect(nullResult).toBe("The file could not be opened.");
    expect(download).not.toHaveBeenCalled();

    const downloadFailure = await executeAvalonDocFileShare({
      refreshUrl: async () => "https://host.example/att-1?sig=fresh",
      downloadAndShare: async () => {
        throw new Error("HTTP 500");
      },
      formatError: async (cause) =>
        `failed: ${cause instanceof Error ? cause.message : String(cause)}`,
    });
    expect(downloadFailure).toBe("failed: HTTP 500");
  });
});
