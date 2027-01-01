import {
  AVALON_DOCS,
  avalonDocEditOpen,
  avalonDocExport,
  createAvalonDocEditSaver,
  type AvalonDocEditOpened,
  type AvalonDocEditOutcome,
  type AvalonDocEditSaver,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonDocDetail, AvalonDocEditSectionInput } from "@t3tools/contracts/avalonDocs";
import * as AsyncResult from "effect/reactivity/AsyncResult";

export interface AvalonDocRouteIdentity {
  readonly environmentId: string;
  readonly orgId: string;
  readonly doc: string;
  readonly v?: string | undefined;
  readonly card?: string | undefined;
}

/** Stable screen identity per doc/version/card so NAVIGATE pushes another doc instead of overwriting edits. */
export const avalonDocRouteId = (params: AvalonDocRouteIdentity): string =>
  `${params.environmentId}:${params.orgId}:${params.doc}:${params.v ?? ""}:${params.card ?? ""}`;

/** Clamps a section scroll target so iOS `scrollToOverflowEnabled` never overscrolls past short last sections. */
export function clampAvalonDocScrollY(input: {
  readonly targetY: number;
  readonly topInset: number;
  readonly contentHeight: number | null;
  readonly viewportHeight: number | null;
}): number {
  const desired = Math.max(0, input.targetY - input.topInset);
  if (input.contentHeight === null || input.viewportHeight === null) return desired;
  const maxOffset = Math.max(0, input.contentHeight - input.viewportHeight);
  return Math.min(desired, maxOffset);
}

export interface AvalonDocScrollTarget {
  readonly y: number;
  readonly animated: boolean;
}

export interface AvalonDocSectionArrivalController {
  readonly receive: (section: string | null, token: unknown) => void;
  readonly setSectionOffset: (section: string, y: number) => void;
  readonly setViewportHeight: (height: number) => void;
  readonly setContentHeight: (height: number) => void;
  readonly takeScroll: (topInset: number) => AvalonDocScrollTarget | null;
  readonly scrollFor: (section: string, topInset: number) => AvalonDocScrollTarget | null;
}

/**
 * Tracks section arrival targets across repeated params deliveries on an already-mounted doc
 * screen (including tapping the same section chip twice) while ignoring unrelated re-renders.
 */
export function createAvalonDocSectionArrival(): AvalonDocSectionArrivalController {
  const offsets = new Map<string, number>();
  let viewportHeight: number | null = null;
  let contentHeight: number | null = null;
  let lastToken: unknown = Symbol("initial");
  let pendingSection: string | null = null;
  let hasArrived = false;

  const targetYFor = (section: string): number | undefined =>
    section === "top" ? 0 : offsets.get(section);

  return {
    receive: (section, token) => {
      if (token === lastToken) return;
      lastToken = token;
      pendingSection = section;
    },
    setSectionOffset: (section, y) => {
      offsets.set(section, y);
    },
    setViewportHeight: (height) => {
      viewportHeight = height;
    },
    setContentHeight: (height) => {
      contentHeight = height;
    },
    takeScroll: (topInset) => {
      if (pendingSection === null) return null;
      const y = targetYFor(pendingSection);
      if (y === undefined || contentHeight === null || viewportHeight === null) return null;
      const animated = hasArrived;
      hasArrived = true;
      pendingSection = null;
      return {
        y: clampAvalonDocScrollY({ targetY: y, topInset, contentHeight, viewportHeight }),
        animated,
      };
    },
    scrollFor: (section, topInset) => {
      const y = targetYFor(section);
      if (y === undefined) return null;
      return {
        y: clampAvalonDocScrollY({ targetY: y, topInset, contentHeight, viewportHeight }),
        animated: true,
      };
    },
  };
}

export interface AvalonDocEditSession {
  readonly opened: AvalonDocEditOpened;
  readonly text: string;
  readonly requestId: string;
}

export interface AvalonDocEditState {
  readonly editing: AvalonDocEditSession | null;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly saved: number | null;
}

export const AVALON_DOC_EDIT_INITIAL: AvalonDocEditState = {
  editing: null,
  busy: false,
  problem: null,
  saved: null,
};

export interface AvalonDocEditInternalState {
  readonly view: AvalonDocEditState;
  readonly editorSeq: number;
  readonly saveRequestSeq: number;
  readonly activeSaveId: number | null;
  readonly disposed: boolean;
}

export type AvalonDocEditTransition =
  | {
      readonly kind: "open";
      readonly doc: AvalonDocDetail;
      readonly section: string;
      readonly onOpened?: () => void;
    }
  | {
      readonly kind: "close";
      readonly onClosed?: () => void;
    }
  | {
      readonly kind: "leave";
      readonly onProceed: () => void;
    };

export const isAvalonDocEditDirty = (editing: AvalonDocEditSession | null): boolean =>
  editing !== null && editing.text !== editing.opened.was;

/**
 * Applies a save outcome only when it matches the currently in-flight save request and editor
 * session, so a stale completion from an older request can never clear or overwrite a newer editor.
 */
export function applyAvalonDocSaveOutcome(
  current: AvalonDocEditInternalState,
  completion: {
    readonly saveId: number;
    readonly editorSeq: number;
    readonly outcome: AvalonDocEditOutcome;
  },
): {
  readonly next: AvalonDocEditInternalState;
  readonly applied: boolean;
  readonly saved: boolean;
} {
  if (
    current.disposed ||
    current.activeSaveId !== completion.saveId ||
    current.editorSeq !== completion.editorSeq
  ) {
    return { next: current, applied: false, saved: false };
  }
  if (completion.outcome._tag === "refused") {
    return {
      next: {
        ...current,
        activeSaveId: null,
        view: { ...current.view, busy: false, problem: completion.outcome.text },
      },
      applied: true,
      saved: false,
    };
  }
  return {
    next: {
      ...current,
      editorSeq: current.editorSeq + 1,
      activeSaveId: null,
      view: {
        editing: null,
        busy: false,
        problem: null,
        saved: completion.outcome.doc.version.version,
      },
    },
    applied: true,
    saved: true,
  };
}

export interface AvalonDocEditController {
  readonly getState: () => AvalonDocEditState;
  readonly transition: (
    action: AvalonDocEditTransition,
    deps: {
      readonly confirmDiscard: (onConfirm: () => void) => void;
      readonly makeRequestId: () => string;
    },
  ) => void;
  readonly type: (text: string) => void;
  readonly dismissSaved: () => void;
  readonly save: (deps: {
    readonly orgId: AvalonOrgId;
    readonly isConnected: () => boolean;
    readonly send: (
      input: AvalonDocEditSectionInput,
    ) => Promise<AtomCommandResult<AvalonDocDetail, unknown>>;
    readonly onSaved: () => void;
  }) => Promise<void>;
  readonly mount: () => void;
  readonly dispose: () => void;
}

/**
 * Centralizes guarded section-edit transitions (start, switch, reselect, close, leave) and tags
 * each save with a monotonic request ID so stale completions cannot clear a newer editor.
 */
export function createAvalonDocEditController(
  onChange: (state: AvalonDocEditState) => void,
): AvalonDocEditController {
  let internal: AvalonDocEditInternalState = {
    view: AVALON_DOC_EDIT_INITIAL,
    editorSeq: 0,
    saveRequestSeq: 0,
    activeSaveId: null,
    disposed: false,
  };
  let needsSyncOnMount = false;
  /** One per opened section: it remembers the saves whose answer was lost. */
  let saver: { readonly requestId: string; readonly save: AvalonDocEditSaver } | null = null;

  const commit = (next: AvalonDocEditInternalState) => {
    internal = next;
    if (!internal.disposed) onChange(internal.view);
  };

  return {
    getState: () => internal.view,

    transition: (action, deps) => {
      if (internal.disposed || internal.view.busy) return;

      if (action.kind === "leave") {
        if (!isAvalonDocEditDirty(internal.view.editing)) {
          action.onProceed();
          return;
        }
        const guardEditorSeq = internal.editorSeq;
        deps.confirmDiscard(() => {
          if (internal.disposed || internal.view.busy || internal.editorSeq !== guardEditorSeq)
            return;
          action.onProceed();
        });
        return;
      }

      if (action.kind === "close") {
        if (internal.view.editing === null) return;
        const closeNow = () => {
          commit({
            ...internal,
            editorSeq: internal.editorSeq + 1,
            activeSaveId: null,
            view: { ...internal.view, editing: null, problem: null },
          });
          action.onClosed?.();
        };
        if (!isAvalonDocEditDirty(internal.view.editing)) {
          closeNow();
          return;
        }
        const guardEditorSeq = internal.editorSeq;
        deps.confirmDiscard(() => {
          if (internal.disposed || internal.view.busy || internal.editorSeq !== guardEditorSeq)
            return;
          closeNow();
        });
        return;
      }

      const opened = avalonDocEditOpen(action.doc, action.section);
      if (opened === null) return;
      const openNow = () => {
        commit({
          ...internal,
          editorSeq: internal.editorSeq + 1,
          activeSaveId: null,
          view: {
            editing: { opened, text: opened.was, requestId: deps.makeRequestId() },
            busy: false,
            problem: null,
            saved: null,
          },
        });
        action.onOpened?.();
      };
      if (!isAvalonDocEditDirty(internal.view.editing)) {
        openNow();
        return;
      }
      const guardEditorSeq = internal.editorSeq;
      deps.confirmDiscard(() => {
        if (internal.disposed || internal.view.busy || internal.editorSeq !== guardEditorSeq)
          return;
        openNow();
      });
    },

    type: (text) => {
      if (internal.disposed || internal.view.busy || internal.view.editing === null) return;
      commit({
        ...internal,
        view: {
          ...internal.view,
          editing: { ...internal.view.editing, text },
        },
      });
    },

    dismissSaved: () => {
      if (internal.disposed || internal.view.saved === null) return;
      commit({ ...internal, view: { ...internal.view, saved: null } });
    },

    save: async (deps) => {
      const editing = internal.view.editing;
      if (internal.disposed || editing === null || internal.view.busy) return;
      if (!deps.isConnected()) {
        commit({ ...internal, view: { ...internal.view, problem: AVALON_DOCS.editOffline } });
        return;
      }
      const saveId = internal.saveRequestSeq + 1;
      const editorSeq = internal.editorSeq;
      if (saver?.requestId !== editing.requestId)
        saver = {
          requestId: editing.requestId,
          save: createAvalonDocEditSaver(deps.orgId, editing.opened, editing.requestId),
        };
      const { save } = saver;
      commit({
        ...internal,
        saveRequestSeq: saveId,
        activeSaveId: saveId,
        view: { ...internal.view, busy: true, problem: null },
      });
      const outcome = await save(editing.text, async (input) => {
        try {
          return await deps.send(input);
        } catch (cause) {
          return AsyncResult.fail(cause);
        }
      });
      const applied = applyAvalonDocSaveOutcome(internal, { saveId, editorSeq, outcome });
      if (!applied.applied) return;
      commit(applied.next);
      if (applied.saved) deps.onSaved();
    },

    mount: () => {
      internal = { ...internal, disposed: false };
      if (needsSyncOnMount) {
        needsSyncOnMount = false;
        onChange(internal.view);
      }
    },

    dispose: () => {
      const wasBusy = internal.view.busy;
      needsSyncOnMount = needsSyncOnMount || wasBusy;
      internal = {
        ...internal,
        disposed: true,
        activeSaveId: null,
        view: wasBusy ? { ...internal.view, busy: false } : internal.view,
      };
    },
  };
}

export interface AvalonDocMarkdownTempFile {
  readonly uri: string;
  readonly exists: boolean;
  readonly create: () => void;
  readonly write: (content: string) => void;
  readonly delete: () => void;
}

/** Writes a doc's Markdown export to a cache file and shares it, removing the temp file on failure. */
export async function exportAvalonDocMarkdown(
  doc: Pick<AvalonDocDetail, "title" | "body" | "key">,
  deps: {
    readonly openFile: (filename: string) => AvalonDocMarkdownTempFile;
    readonly share: (
      uri: string,
      options: { readonly mimeType: string; readonly UTI: string; readonly dialogTitle: string },
      sourceIdentifier: string,
    ) => Promise<void>;
  },
): Promise<void> {
  const exported = avalonDocExport(doc);
  let file: AvalonDocMarkdownTempFile | null = null;
  try {
    file = deps.openFile(exported.filename);
    if (file.exists) file.delete();
    file.create();
    file.write(exported.text);
    await deps.share(
      file.uri,
      {
        mimeType: "text/markdown",
        UTI: "net.daringfireball.markdown",
        dialogTitle: doc.title,
      },
      "avalon-doc",
    );
  } catch (cause) {
    if (file !== null) {
      try {
        if (file.exists) file.delete();
      } catch {
        // Temp-file cleanup failure must not mask the export error.
      }
    }
    throw cause;
  }
}
