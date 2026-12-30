import { AVALON_DOCS } from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonDocDetail,
  AvalonDocEditSectionInput,
  AvalonDocVersion,
} from "@t3tools/contracts/avalonDocs";
import { AvalonRecordId, AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  applyAvalonDocSaveOutcome,
  avalonDocRouteId,
  clampAvalonDocScrollY,
  createAvalonDocEditController,
  createAvalonDocSectionArrival,
  exportAvalonDocMarkdown,
  type AvalonDocEditInternalState,
  type AvalonDocEditState,
  type AvalonDocMarkdownTempFile,
} from "./avalonDocEditGuard";

const ORG_ID = AvalonOrgId.make("org-1");
const OWNER = { _tag: "person" as const, personId: AvalonPersonId.make("person-1") };

function makeVersion(version: number, summary = "Updated sections"): AvalonDocVersion {
  return {
    version,
    at: "2026-11-08T09:00:00.000Z",
    kind: "edited",
    title: "Launch Plan",
    summary,
    baseVersion: version - 1,
    restoredFrom: null,
    operations: [],
    chars: 60,
    provenance: {
      by: { _tag: "system" },
      via: "lead",
      wakeupId: null,
      chatId: null,
      answered: null,
      audience: null,
    },
  };
}

function makeDoc(overrides?: Partial<AvalonDocDetail>): AvalonDocDetail {
  const version = makeVersion(2);
  return {
    recordId: AvalonRecordId.make("rec-1"),
    key: AvalonRecordKey.make("D-1"),
    seq: 2,
    rev: 2,
    title: "Launch Plan",
    kind: "spec",
    bodyKind: "markdown",
    body: "# Intro\nFirst paragraph.\n\n## Pricing\nOld price.",
    outline: [
      { id: "intro", title: "Intro", level: 1, chars: 25, hash: "h-intro" },
      { id: "pricing", title: "Pricing", level: 2, chars: 22, hash: "h-pricing" },
    ],
    owner: OWNER,
    editable: true,
    sensitive: false,
    archived: false,
    createdAt: "2026-11-08T08:00:00.000Z",
    updatedAt: "2026-11-08T09:00:00.000Z",
    links: [],
    version,
    latest: version,
    ...overrides,
  };
}

describe("avalonDocEditGuard", () => {
  it("guards start, clean switch, dirty switch, reselect, close, and leave through one transition", () => {
    const doc = makeDoc();
    let latest: AvalonDocEditState | null = null;
    const controller = createAvalonDocEditController((next) => {
      latest = next;
    });
    const pendingConfirms: Array<() => void> = [];
    let reqCounter = 0;
    const deps = {
      confirmDiscard: (onConfirm: () => void) => {
        pendingConfirms.push(onConfirm);
      },
      makeRequestId: () => `req-${++reqCounter}`,
    };
    const openedSections: Array<string> = [];

    // Start from idle opens immediately without discard confirmation.
    controller.transition(
      { kind: "open", doc, section: "intro", onOpened: () => openedSections.push("intro") },
      deps,
    );
    expect(pendingConfirms).toHaveLength(0);
    expect(controller.getState().editing?.opened.section).toBe("intro");
    expect(openedSections).toEqual(["intro"]);

    // Clean switch to another section transitions immediately without prompting.
    controller.transition(
      { kind: "open", doc, section: "pricing", onOpened: () => openedSections.push("pricing") },
      deps,
    );
    expect(pendingConfirms).toHaveLength(0);
    expect(controller.getState().editing?.opened.section).toBe("pricing");
    expect(openedSections).toEqual(["intro", "pricing"]);

    // Clean reselect refreshes without prompting.
    controller.transition(
      { kind: "open", doc, section: "pricing", onOpened: () => openedSections.push("pricing-2") },
      deps,
    );
    expect(pendingConfirms).toHaveLength(0);
    expect(openedSections).toEqual(["intro", "pricing", "pricing-2"]);

    // Dirty edits: unknown section is a no-op and never prompts.
    controller.type("## Pricing\nNew price.");
    controller.transition({ kind: "open", doc, section: "missing" }, deps);
    expect(pendingConfirms).toHaveLength(0);
    expect(controller.getState().editing?.text).toBe("## Pricing\nNew price.");

    // Dirty reselect of the same section prompts before discarding; keeping preserves text.
    controller.transition(
      { kind: "open", doc, section: "pricing", onOpened: () => openedSections.push("reselect") },
      deps,
    );
    expect(pendingConfirms).toHaveLength(1);
    expect(controller.getState().editing?.text).toBe("## Pricing\nNew price.");
    expect(openedSections).toEqual(["intro", "pricing", "pricing-2"]);
    // Simulate user picking "Keep changing" (do not run confirm callback).
    pendingConfirms.length = 0;

    // Dirty switch to another section prompts; confirming switches and invokes onOpened.
    controller.transition(
      { kind: "open", doc, section: "intro", onOpened: () => openedSections.push("intro-2") },
      deps,
    );
    expect(pendingConfirms).toHaveLength(1);
    expect(controller.getState().editing?.opened.section).toBe("pricing");
    pendingConfirms.pop()?.();
    expect(controller.getState().editing?.opened.section).toBe("intro");
    expect(controller.getState().editing?.text).toBe("# Intro\nFirst paragraph.\n");
    expect(openedSections).toEqual(["intro", "pricing", "pricing-2", "intro-2"]);

    // Dirty leave prompts and only invokes onProceed on confirmation.
    controller.type("# Intro\nChanged intro.");
    const left = vi.fn();
    controller.transition({ kind: "leave", onProceed: left }, deps);
    expect(pendingConfirms).toHaveLength(1);
    expect(left).not.toHaveBeenCalled();
    pendingConfirms.pop()?.();
    expect(left).toHaveBeenCalledTimes(1);

    // Dirty close prompts; confirming closes editor.
    const closed = vi.fn();
    controller.transition({ kind: "close", onClosed: closed }, deps);
    expect(pendingConfirms).toHaveLength(1);
    expect(controller.getState().editing).not.toBeNull();
    pendingConfirms.pop()?.();
    expect(controller.getState().editing).toBeNull();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(latest).toEqual(controller.getState());

    // Clean close and clean leave act immediately without prompting.
    controller.transition({ kind: "open", doc, section: "intro" }, deps);
    const leaveClean = vi.fn();
    controller.transition({ kind: "leave", onProceed: leaveClean }, deps);
    expect(pendingConfirms).toHaveLength(0);
    expect(leaveClean).toHaveBeenCalledTimes(1);
    controller.transition({ kind: "close" }, deps);
    expect(pendingConfirms).toHaveLength(0);
    expect(controller.getState().editing).toBeNull();
  });

  it("blocks switches, reselects, closes, leaves, and stale confirm callbacks while saving", async () => {
    const doc = makeDoc();
    const controller = createAvalonDocEditController(() => {});
    const pendingConfirms: Array<() => void> = [];
    const deps = {
      confirmDiscard: (onConfirm: () => void) => {
        pendingConfirms.push(onConfirm);
      },
      makeRequestId: () => "req-1",
    };

    controller.transition({ kind: "open", doc, section: "intro" }, deps);
    controller.type("# Intro\nUnsaved text.");

    // Open a discard confirm before starting save to test stale confirm rejection.
    controller.transition({ kind: "open", doc, section: "pricing" }, deps);
    const staleConfirm = pendingConfirms.pop()!;

    let resolveSave!: (result: AtomCommandResult<AvalonDocDetail, unknown>) => void;
    const send = vi.fn(
      (_input: AvalonDocEditSectionInput) =>
        new Promise<AtomCommandResult<AvalonDocDetail, unknown>>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const onSaved = vi.fn();
    const savingPromise = controller.save({
      orgId: ORG_ID,
      isConnected: () => true,
      send,
      onSaved,
    });

    expect(controller.getState().busy).toBe(true);

    // Every transition and edit attempt is blocked while busy.
    const onOpened = vi.fn();
    const onProceed = vi.fn();
    controller.transition({ kind: "open", doc, section: "pricing", onOpened }, deps);
    controller.transition({ kind: "open", doc, section: "intro", onOpened }, deps);
    controller.transition({ kind: "close" }, deps);
    controller.transition({ kind: "leave", onProceed }, deps);
    controller.type("# Intro\nIgnored while busy.");
    staleConfirm();

    expect(pendingConfirms).toHaveLength(0);
    expect(onOpened).not.toHaveBeenCalled();
    expect(onProceed).not.toHaveBeenCalled();
    expect(controller.getState().editing?.opened.section).toBe("intro");
    expect(controller.getState().editing?.text).toBe("# Intro\nUnsaved text.");

    const updatedDoc = makeDoc({
      version: makeVersion(3, "Saved"),
    });
    resolveSave(AsyncResult.success(updatedDoc));
    await savingPromise;

    expect(controller.getState().busy).toBe(false);
    expect(controller.getState().editing).toBeNull();
    expect(controller.getState().saved).toBe(3);
    expect(onSaved).toHaveBeenCalledTimes(1);

    // Confirming the old dialog after save already finished is a no-op.
    staleConfirm();
    expect(controller.getState().editing).toBeNull();
  });

  it("rejects stale save completions by monotonic request ID and editor session", async () => {
    const doc = makeDoc();
    const newerDoc = makeDoc({
      version: makeVersion(4, "Newer"),
    });

    // Direct monotonic saveId / editorSeq check: older saveId=1 resolving during activeSaveId=2 or newer editorSeq=2.
    const activeNewerEditor: AvalonDocEditInternalState = {
      view: {
        editing: {
          opened: {
            key: doc.key,
            section: "pricing",
            title: "Pricing",
            hash: "h-pricing",
            was: "## Pricing\nOld price.",
          },
          text: "## Pricing\nFresh edits.",
          requestId: "req-2",
        },
        busy: true,
        problem: null,
        saved: null,
      },
      editorSeq: 2,
      saveRequestSeq: 2,
      activeSaveId: 2,
      disposed: false,
    };

    const staleBySaveId = applyAvalonDocSaveOutcome(activeNewerEditor, {
      saveId: 1,
      editorSeq: 2,
      outcome: { _tag: "saved", doc: newerDoc },
    });
    expect(staleBySaveId.applied).toBe(false);
    expect(staleBySaveId.next).toBe(activeNewerEditor);
    expect(staleBySaveId.next.view.editing?.text).toBe("## Pricing\nFresh edits.");
    expect(staleBySaveId.next.view.busy).toBe(true);

    const staleByEditorSeq = applyAvalonDocSaveOutcome(activeNewerEditor, {
      saveId: 2,
      editorSeq: 1,
      outcome: { _tag: "saved", doc: newerDoc },
    });
    expect(staleByEditorSeq.applied).toBe(false);
    expect(staleByEditorSeq.next.view.editing?.text).toBe("## Pricing\nFresh edits.");

    // Late save completion after dispose() (e.g. unmount) is ignored even if controller is remounted.
    const states: Array<AvalonDocEditState> = [];
    const controller = createAvalonDocEditController((s) => states.push(s));
    controller.transition(
      { kind: "open", doc, section: "intro" },
      { confirmDiscard: () => {}, makeRequestId: () => "req-1" },
    );
    controller.type("# Intro\nDraft 1.");

    let resolveFirst!: (result: AtomCommandResult<AvalonDocDetail, unknown>) => void;
    const onSaved = vi.fn();
    const firstSave = controller.save({
      orgId: ORG_ID,
      isConnected: () => true,
      send: () =>
        new Promise<AtomCommandResult<AvalonDocDetail, unknown>>((resolve) => {
          resolveFirst = resolve;
        }),
      onSaved,
    });

    controller.dispose();
    // Simulate StrictMode remount: dispose cleared busy and activeSaveId, mount syncs busy=false.
    controller.mount();
    expect(controller.getState().busy).toBe(false);
    expect(states.at(-1)?.busy).toBe(false);
    resolveFirst(AsyncResult.success(newerDoc));
    await firstSave;

    expect(onSaved).not.toHaveBeenCalled();
    expect(controller.getState().saved).toBeNull();
    expect(controller.getState().busy).toBe(false);
  });

  it("clears busy and preserves edits when send throws or rejects", async () => {
    const doc = makeDoc();
    const controller = createAvalonDocEditController(() => {});
    controller.transition(
      { kind: "open", doc, section: "intro" },
      { confirmDiscard: () => {}, makeRequestId: () => "req-1" },
    );
    controller.type("# Intro\nImportant draft.");

    await controller.save({
      orgId: ORG_ID,
      isConnected: () => true,
      send: async () => {
        throw new Error("transport exploded");
      },
      onSaved: () => {},
    });

    expect(controller.getState().busy).toBe(false);
    expect(controller.getState().editing?.text).toBe("# Intro\nImportant draft.");
    expect(controller.getState().problem).toContain(AVALON_DOCS.editFailed);
  });

  it("handles offline and refused saves without losing typed edits", async () => {
    const doc = makeDoc();
    const controller = createAvalonDocEditController(() => {});
    controller.transition(
      { kind: "open", doc, section: "intro" },
      { confirmDiscard: () => {}, makeRequestId: () => "req-1" },
    );
    controller.type("# Intro\nKeep me.");

    const send = vi.fn();
    await controller.save({
      orgId: ORG_ID,
      isConnected: () => false,
      send,
      onSaved: () => {},
    });
    expect(send).not.toHaveBeenCalled();
    expect(controller.getState().problem).toBe(AVALON_DOCS.editOffline);
    expect(controller.getState().editing?.text).toBe("# Intro\nKeep me.");

    const conflict = AsyncResult.fail(
      new AvalonChatError({ reason: "conflict", message: "moved" }),
    );
    await controller.save({
      orgId: ORG_ID,
      isConnected: () => true,
      send: async () => conflict,
      onSaved: () => {},
    });
    expect(controller.getState().busy).toBe(false);
    expect(controller.getState().problem).toBe(AVALON_DOCS.editMoved);
    expect(controller.getState().editing?.text).toBe("# Intro\nKeep me.");
  });

  it("cleans up the temp markdown file when write or share fails", async () => {
    const doc = makeDoc();
    const makeTempFile = (opts?: {
      readonly existsInitially?: boolean;
      readonly failWrite?: boolean;
      readonly failDeleteOnCleanup?: boolean;
    }) => {
      let exists = opts?.existsInitially ?? false;
      let written = "";
      let deleteCalls = 0;
      const file: AvalonDocMarkdownTempFile = {
        uri: "file:///cache/launch-plan.md",
        get exists() {
          return exists;
        },
        create: () => {
          exists = true;
        },
        write: (content) => {
          if (opts?.failWrite) throw new Error("disk full");
          written = content;
        },
        delete: () => {
          deleteCalls += 1;
          if (opts?.failDeleteOnCleanup && deleteCalls > (opts.existsInitially ? 1 : 0)) {
            throw new Error("cleanup failed");
          }
          exists = false;
        },
      };
      return { file, getWritten: () => written, getDeleteCalls: () => deleteCalls };
    };

    // Happy path
    const ok = makeTempFile({ existsInitially: true });
    const shareOk = vi.fn(async () => {});
    await exportAvalonDocMarkdown(doc, { openFile: () => ok.file, share: shareOk });
    expect(ok.getWritten()).toBe(doc.body);
    expect(shareOk).toHaveBeenCalledWith(
      "file:///cache/launch-plan.md",
      {
        mimeType: "text/markdown",
        UTI: "net.daringfireball.markdown",
        dialogTitle: doc.title,
      },
      "avalon-doc",
    );

    // Write failure deletes the created temp file and rethrows
    const badWrite = makeTempFile({ failWrite: true });
    await expect(
      exportAvalonDocMarkdown(doc, { openFile: () => badWrite.file, share: vi.fn() }),
    ).rejects.toThrow("disk full");
    expect(badWrite.file.exists).toBe(false);
    expect(badWrite.getDeleteCalls()).toBe(1);

    // Share rejection deletes the temp file and rethrows
    const badShare = makeTempFile();
    await expect(
      exportAvalonDocMarkdown(doc, {
        openFile: () => badShare.file,
        share: async () => {
          throw new Error("share sheet unavailable");
        },
      }),
    ).rejects.toThrow("share sheet unavailable");
    expect(badShare.file.exists).toBe(false);
    expect(badShare.getDeleteCalls()).toBe(1);

    // Cleanup error does not mask the original share error
    const badCleanup = makeTempFile({ failDeleteOnCleanup: true });
    await expect(
      exportAvalonDocMarkdown(doc, {
        openFile: () => badCleanup.file,
        share: async () => {
          throw new Error("original share failure");
        },
      }),
    ).rejects.toThrow("original share failure");
  });

  it("computes distinct AvalonDoc route IDs per doc, version, and card while reusing the same doc instance", () => {
    const d1 = avalonDocRouteId({ environmentId: "e1", orgId: "o1", doc: "D-1" });
    const d2 = avalonDocRouteId({ environmentId: "e1", orgId: "o1", doc: "D-2" });
    const d1v1 = avalonDocRouteId({ environmentId: "e1", orgId: "o1", doc: "D-1", v: "1" });
    const d1Card = avalonDocRouteId({
      environmentId: "e1",
      orgId: "o1",
      doc: "D-1",
      v: "1",
      card: "w-1",
    });
    const d1OtherOrg = avalonDocRouteId({ environmentId: "e1", orgId: "o2", doc: "D-1" });

    expect(new Set([d1, d2, d1v1, d1Card, d1OtherOrg]).size).toBe(5);
    expect(avalonDocRouteId({ environmentId: "e1", orgId: "o1", doc: "D-1" })).toBe(d1);
  });

  it("clamps section scroll targets to measured content bounds for iOS keepsTop", () => {
    // Short last section near the bottom of a 1200px doc in an 800px viewport clamps to 400px.
    expect(
      clampAvalonDocScrollY({
        targetY: 980,
        topInset: 96,
        contentHeight: 1200,
        viewportHeight: 800,
      }),
    ).toBe(400);

    // Doc shorter than viewport clamps to 0.
    expect(
      clampAvalonDocScrollY({
        targetY: 320,
        topInset: 96,
        contentHeight: 500,
        viewportHeight: 800,
      }),
    ).toBe(0);

    // Target above top inset clamps to 0.
    expect(
      clampAvalonDocScrollY({
        targetY: 40,
        topInset: 96,
        contentHeight: 1600,
        viewportHeight: 800,
      }),
    ).toBe(0);

    // Before measurements arrive, falls back to non-negative inset-adjusted target.
    expect(
      clampAvalonDocScrollY({
        targetY: 600,
        topInset: 96,
        contentHeight: null,
        viewportHeight: null,
      }),
    ).toBe(504);
  });

  it("scrolls on initial arrival and re-arrival to another or the same section, while ignoring unchanged params", () => {
    const arrival = createAvalonDocSectionArrival();
    const firstParams = { doc: "D-1", section: "pricing" };

    // Initial arrival waits until section offset, viewport height, and content height are measured.
    arrival.receive("pricing", firstParams);
    expect(arrival.takeScroll(96)).toBeNull();
    arrival.setSectionOffset("intro", 120);
    arrival.setSectionOffset("pricing", 980);
    arrival.setViewportHeight(800);
    expect(arrival.takeScroll(96)).toBeNull();
    arrival.setContentHeight(1200);

    // Clamped to 1200 - 800 = 400 and non-animated on first arrival.
    expect(arrival.takeScroll(96)).toEqual({ y: 400, animated: false });
    // Re-rendering or returning via Back with the exact same params token does not re-scroll.
    arrival.receive("pricing", firstParams);
    expect(arrival.takeScroll(96)).toBeNull();

    // Tapping a different section chip ("D-1 › Intro") while D-1 is already mounted scrolls immediately.
    const introParams = { doc: "D-1", section: "intro" };
    arrival.receive("intro", introParams);
    expect(arrival.takeScroll(96)).toEqual({ y: 24, animated: true });
    expect(arrival.takeScroll(96)).toBeNull();

    // Tapping the same section chip ("D-1 › Intro") a second time delivers a new params token and scrolls again.
    const introParamsAgain = { doc: "D-1", section: "intro" };
    arrival.receive("intro", introParamsAgain);
    expect(arrival.takeScroll(96)).toEqual({ y: 24, animated: true });

    // Arriving without a section clears pending arrival without scrolling.
    const plainParams = { doc: "D-1" };
    arrival.receive(null, plainParams);
    expect(arrival.takeScroll(96)).toBeNull();

    // Manual section-picker jump uses the same clamped coordinates.
    expect(arrival.scrollFor("pricing", 96)).toEqual({ y: 400, animated: true });
    expect(arrival.scrollFor("top", 96)).toEqual({ y: 0, animated: true });
  });
});
