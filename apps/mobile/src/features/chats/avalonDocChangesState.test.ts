import { AVALON_DOCS, type AvalonDocState } from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonDocDetail,
  AvalonDocDiff,
  AvalonDocVersion,
} from "@t3tools/contracts/avalonDocs";
import { AvalonRecordId, AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { describe, expect, it } from "vite-plus/test";

import { resolveAvalonDocChangesView } from "./avalonDocChangesState";

const OWNER = { _tag: "person" as const, personId: AvalonPersonId.make("person-1") };

function makeVersion(version: number, overrides?: Partial<AvalonDocVersion>): AvalonDocVersion {
  return {
    version,
    at: "2026-11-08T09:00:00.000Z",
    kind: version === 1 ? "created" : "edited",
    title: "Launch Plan",
    summary: "Updated wording",
    baseVersion: version > 1 ? version - 1 : null,
    restoredFrom: null,
    operations: [],
    chars: 100,
    provenance: {
      by: { _tag: "system" },
      via: "lead",
      wakeupId: null,
      chatId: null,
      answered: null,
      audience: null,
    },
    ...overrides,
  };
}

function makeDoc(versionNum: number, body: string): AvalonDocDetail {
  const version = makeVersion(versionNum);
  return {
    recordId: AvalonRecordId.make("rec-1"),
    key: AvalonRecordKey.make("D-3"),
    seq: versionNum,
    rev: versionNum,
    title: "Launch Plan",
    kind: "spec",
    bodyKind: "markdown",
    body,
    outline: [{ id: "intro", title: "Intro", level: 1, chars: body.length, hash: "h-1" }],
    owner: OWNER,
    editable: true,
    sensitive: false,
    archived: false,
    createdAt: "2026-11-08T08:00:00.000Z",
    updatedAt: "2026-11-08T09:00:00.000Z",
    links: [],
    version,
    latest: version,
  };
}

function makeDiff(patch = "@@ -1 +1 @@\n-Before\n+After"): AvalonDocDiff {
  return {
    key: AvalonRecordKey.make("D-3"),
    from: makeVersion(1, { at: "2026-11-08T08:00:00.000Z", summary: "Created" }),
    to: makeVersion(2, { summary: "Edited" }),
    patch,
    additions: 1,
    deletions: 1,
    changedSections: ["intro"],
    removedSections: [],
  };
}

describe("resolveAvalonDocChangesView", () => {
  const readyDiff: AvalonWorkReadState<AvalonDocDiff> = {
    _tag: "ready",
    value: makeDiff(),
    stale: false,
  };
  const readyDoc: AvalonDocState = { _tag: "ready", value: makeDoc(2, "After"), stale: false };
  const readyBefore: AvalonDocState = { _tag: "ready", value: makeDoc(1, "Before"), stale: false };

  it("handles target doc failed, gone, private, and refused states independently of diff", () => {
    expect(
      resolveAvalonDocChangesView({
        to: 2,
        from: 1,
        diffState: readyDiff,
        docState: { _tag: "failed", cause: new Error("timeout") },
        beforeState: readyBefore,
        preferSource: false,
      }),
    ).toEqual({
      kind: "failed",
      title: AVALON_DOCS.failed.title,
      cause: new Error("timeout"),
      retryDiff: false,
      retryDoc: true,
      retryBefore: false,
    });

    expect(
      resolveAvalonDocChangesView({
        to: 2,
        from: 1,
        diffState: readyDiff,
        docState: { _tag: "failed", cause: new Error("doc failed") },
        beforeState: { _tag: "failed", cause: new Error("before failed") },
        preferSource: false,
      }),
    ).toEqual({
      kind: "failed",
      title: AVALON_DOCS.failed.title,
      cause: new Error("doc failed"),
      retryDiff: false,
      retryDoc: true,
      retryBefore: true,
    });

    expect(
      resolveAvalonDocChangesView({
        to: 2,
        from: 1,
        diffState: { _tag: "failed", cause: new Error("diff failed") },
        docState: { _tag: "failed", cause: new Error("doc failed") },
        beforeState: { _tag: "failed", cause: new Error("same-version before") },
        preferSource: false,
      }),
    ).toEqual({
      kind: "failed",
      title: AVALON_DOCS.changesFailed,
      cause: new Error("diff failed"),
      retryDiff: true,
      retryDoc: true,
      retryBefore: false,
    });

    expect(
      resolveAvalonDocChangesView({
        to: 2,
        from: 1,
        diffState: readyDiff,
        docState: { _tag: "gone" },
        beforeState: readyBefore,
        preferSource: false,
      }),
    ).toEqual({ kind: "gone" });

    expect(
      resolveAvalonDocChangesView({
        to: 2,
        from: 1,
        diffState: readyDiff,
        docState: { _tag: "private", by: "Rhea" },
        beforeState: readyBefore,
        preferSource: false,
      }),
    ).toEqual({ kind: "private", by: "Rhea" });

    expect(
      resolveAvalonDocChangesView({
        to: 2,
        from: 1,
        diffState: readyDiff,
        docState: { _tag: "refused" },
        beforeState: readyBefore,
        preferSource: false,
      }),
    ).toEqual({ kind: "refused" });
  });

  it("shows loading only while diff or target doc is actually loading", () => {
    expect(
      resolveAvalonDocChangesView({
        to: 2,
        from: 1,
        diffState: readyDiff,
        docState: { _tag: "loading" },
        beforeState: { _tag: "loading" },
        preferSource: false,
      }),
    ).toEqual({ kind: "loading" });

    expect(
      resolveAvalonDocChangesView({
        to: 1,
        from: null,
        diffState: { _tag: "loading" },
        docState: { _tag: "loading" },
        beforeState: { _tag: "loading" },
        preferSource: false,
      }),
    ).toEqual({ kind: "firstVersion" });
  });

  it("hides the comparison toggle and exposes a notice when the earlier version fails or is unavailable", () => {
    for (const [beforeState, expectedNotice] of [
      [{ _tag: "failed", cause: new Error("net") } as AvalonDocState, { kind: "beforeFailed" }],
      [{ _tag: "gone" } as AvalonDocState, { kind: "beforeGone" }],
      [{ _tag: "private", by: "Rhea" } as AvalonDocState, { kind: "beforePrivate", by: "Rhea" }],
      [{ _tag: "refused" } as AvalonDocState, { kind: "beforeRefused" }],
    ] as const) {
      const resolved = resolveAvalonDocChangesView({
        to: 2,
        from: 1,
        diffState: readyDiff,
        docState: readyDoc,
        beforeState,
        preferSource: false,
      });
      expect(resolved.kind).toBe("ready");
      if (resolved.kind === "ready") {
        expect(resolved.body).toEqual({
          kind: "source",
          canToggle: false,
          notice: expectedNotice,
        });
      }
    }
  });

  it("enables document/source toggling when the earlier version is loading or ready, and handles empty patches", () => {
    const loadingDoc = resolveAvalonDocChangesView({
      to: 2,
      from: 1,
      diffState: readyDiff,
      docState: readyDoc,
      beforeState: { _tag: "loading" },
      preferSource: false,
    });
    expect(loadingDoc.kind === "ready" && loadingDoc.body).toEqual({
      kind: "loadingDocument",
      canToggle: true,
    });

    const loadingPreferSource = resolveAvalonDocChangesView({
      to: 2,
      from: 1,
      diffState: readyDiff,
      docState: readyDoc,
      beforeState: { _tag: "loading" },
      preferSource: true,
    });
    expect(loadingPreferSource.kind === "ready" && loadingPreferSource.body).toEqual({
      kind: "source",
      canToggle: true,
      notice: null,
    });

    const formatted = resolveAvalonDocChangesView({
      to: 2,
      from: 1,
      diffState: readyDiff,
      docState: readyDoc,
      beforeState: readyBefore,
      preferSource: false,
    });
    expect(formatted.kind === "ready" && formatted.body).toEqual({
      kind: "document",
      beforeBody: "Before",
      canToggle: true,
    });

    const source = resolveAvalonDocChangesView({
      to: 2,
      from: 1,
      diffState: readyDiff,
      docState: readyDoc,
      beforeState: readyBefore,
      preferSource: true,
    });
    expect(source.kind === "ready" && source.body).toEqual({
      kind: "source",
      canToggle: true,
      notice: null,
    });

    const sameWords = resolveAvalonDocChangesView({
      to: 2,
      from: 1,
      diffState: { _tag: "ready", value: makeDiff("   "), stale: false },
      docState: readyDoc,
      beforeState: { _tag: "failed", cause: new Error("ignored") },
      preferSource: false,
    });
    expect(sameWords.kind === "ready" && sameWords.body).toEqual({ kind: "sameWords" });
  });
});
