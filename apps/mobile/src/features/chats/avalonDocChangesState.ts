import { AVALON_DOCS, type AvalonDocState } from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonDocDetail, AvalonDocDiff } from "@t3tools/contracts/avalonDocs";

export type AvalonDocBeforeNotice =
  | { readonly kind: "beforeFailed" }
  | { readonly kind: "beforeGone" }
  | { readonly kind: "beforePrivate"; readonly by: string }
  | { readonly kind: "beforeRefused" };

export type AvalonDocChangesBodyView =
  | { readonly kind: "sameWords" }
  | { readonly kind: "loadingDocument"; readonly canToggle: true }
  | { readonly kind: "document"; readonly beforeBody: string; readonly canToggle: true }
  | {
      readonly kind: "source";
      readonly canToggle: boolean;
      readonly notice: AvalonDocBeforeNotice | null;
    };

export type AvalonDocChangesScreenView =
  | { readonly kind: "firstVersion" }
  | { readonly kind: "refused" }
  | { readonly kind: "private"; readonly by: string }
  | { readonly kind: "gone" }
  | {
      readonly kind: "failed";
      readonly title: string;
      readonly cause: unknown;
      readonly retryDiff: boolean;
      readonly retryDoc: boolean;
      readonly retryBefore: boolean;
    }
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly diff: AvalonDocDiff;
      readonly doc: AvalonDocDetail;
      readonly body: AvalonDocChangesBodyView;
    };

/**
 * Resolves the three independent reads of Doc Changes (diff, target doc, and earlier doc) so a
 * failed/gone/private target never spins forever and an unavailable earlier version hides the
 * document-vs-source toggle instead of showing source both ways.
 */
export function resolveAvalonDocChangesView(input: {
  readonly to: number | null;
  readonly from: number | null;
  readonly diffState: AvalonWorkReadState<AvalonDocDiff>;
  readonly docState: AvalonDocState;
  readonly beforeState: AvalonDocState;
  readonly preferSource: boolean;
}): AvalonDocChangesScreenView {
  const { to, from, diffState, docState, beforeState, preferSource } = input;
  if (to === 1 && from === null) return { kind: "firstVersion" };
  if (diffState._tag === "refused" || docState._tag === "refused") return { kind: "refused" };
  if (docState._tag === "private") return { kind: "private", by: docState.by };
  if (diffState._tag === "gone" || docState._tag === "gone") return { kind: "gone" };
  if (diffState._tag === "failed" || docState._tag === "failed") {
    return {
      kind: "failed",
      title: diffState._tag === "failed" ? AVALON_DOCS.changesFailed : AVALON_DOCS.failed.title,
      cause:
        diffState._tag === "failed"
          ? diffState.cause
          : docState._tag === "failed"
            ? docState.cause
            : null,
      retryDiff: diffState._tag === "failed",
      retryDoc: docState._tag === "failed",
      retryBefore: diffState._tag === "ready" && beforeState._tag === "failed",
    };
  }
  if (diffState._tag === "loading" || docState._tag === "loading") return { kind: "loading" };

  const diff = diffState.value;
  const doc = docState.value;
  if (diff.patch.trim() === "") {
    return { kind: "ready", diff, doc, body: { kind: "sameWords" } };
  }

  switch (beforeState._tag) {
    case "ready":
      return {
        kind: "ready",
        diff,
        doc,
        body: preferSource
          ? { kind: "source", canToggle: true, notice: null }
          : { kind: "document", beforeBody: beforeState.value.body, canToggle: true },
      };
    case "loading":
      return {
        kind: "ready",
        diff,
        doc,
        body: preferSource
          ? { kind: "source", canToggle: true, notice: null }
          : { kind: "loadingDocument", canToggle: true },
      };
    case "failed":
      return {
        kind: "ready",
        diff,
        doc,
        body: { kind: "source", canToggle: false, notice: { kind: "beforeFailed" } },
      };
    case "gone":
      return {
        kind: "ready",
        diff,
        doc,
        body: { kind: "source", canToggle: false, notice: { kind: "beforeGone" } },
      };
    case "private":
      return {
        kind: "ready",
        diff,
        doc,
        body: {
          kind: "source",
          canToggle: false,
          notice: { kind: "beforePrivate", by: beforeState.by },
        },
      };
    case "refused":
      return {
        kind: "ready",
        diff,
        doc,
        body: { kind: "source", canToggle: false, notice: { kind: "beforeRefused" } },
      };
  }
}
