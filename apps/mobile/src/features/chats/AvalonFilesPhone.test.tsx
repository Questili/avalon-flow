import { AvalonAgentId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileChange, AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { act, Activity, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state } = vi.hoisted(() => ({
  state: {
    list: null as unknown,
    folders: new Map<string, unknown>(),
    confirm: vi.fn<() => void>(),
    emptyTrash: vi.fn(async (_count: number, _revision: string) => ({
      _tag: "done",
      text: "",
      batchId: null,
    })),
    recent: null as unknown,
    display: null as string | null,
    item: null as unknown,
    /** A file as a record's row reads it, and how often it was read again. */
    recordFile: null as unknown,
    recordReads: 0,
    lines: null as unknown,
    under: null as unknown,
    places: { answered: true, destinations: ["chats", "tasks", "files"] },
    scheduled: false,
    starter: null as unknown,
    host: { _tag: "host", connected: true } as Record<string, unknown>,
    undone: [] as Array<string>,
    brought: [] as Array<string>,
    pushed: [] as Array<{ readonly name: string; readonly params: Record<string, unknown> }>,
    local: null as unknown,
    undrawable: false,
    answer: null as unknown,
    shared: [] as Array<string>,
    viewed: [] as Array<string>,
    fileText: "" as string,
    shareSays: null as string | null,
    shareWait: undefined as Promise<void> | undefined,
    reconnected: 0,
    reconnecting: false,
    done: null as unknown,
    undoing: null as unknown,
    undoingHeard: new Set<() => void>(),
    routes: [] as Array<{ readonly name: string; readonly params: Record<string, unknown> }>,
    picks: 0,
    pickedFrom: [] as unknown[],
    capture: async () => null,
    pickWait: undefined as Promise<void> | undefined,
    uploadWait: undefined as Promise<void> | undefined,
    reported: [] as Array<string>,
    drafts: [] as Array<{ readonly name: string }>,
    uploadSays: [] as Array<unknown>,
    uploaded: [] as Array<unknown>,
    sentSoFar: (_sent: number) => {},
    fetched: [] as Array<string>,
    fileSays: [] as Array<unknown>,
    filed: [] as Array<{ readonly to: string; readonly ids: ReadonlyArray<string> }>,
    letGo: 0,
    undoAsks: false,
    undoPlans: [] as Array<string | undefined>,
    moves: [] as Array<{ readonly to: string; readonly whenWider?: string }>,
    moveSays: [] as Array<unknown>,
    canLabel: false,
    labels: [] as Array<{ readonly id: string; readonly on: boolean; readonly plan?: string }>,
    labelSays: [] as Array<unknown>,
    doneSet: [] as Array<unknown>,
    alerts: [] as Array<{
      readonly title: string;
      readonly buttons: ReadonlyArray<{ readonly text: string; readonly onPress?: () => void }>;
      readonly options?: { readonly cancelable?: boolean; readonly onDismiss?: () => void };
    }>,
  },
}));

const press = (props: Props) => props.onPress as (() => void) | undefined;
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  RefreshControl: () => null,
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1, scale: 3 }),
  View: ({ children }: Props) => <div>{children}</div>,
  Pressable: (props: Props) => (
    <button type="button" aria-label={props.accessibilityLabel as string} onClick={press(props)}>
      {props.children}
    </button>
  ),
  TextInput: (props: Props) => (
    <textarea
      aria-label={props.accessibilityLabel as string}
      value={String(props.value)}
      onChange={(event) => (props.onChangeText as (text: string) => void)(event.target.value)}
    />
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("./components/avalonRowMotion", () => ({
  avalonRowsMove: () => {},
  AvalonRow: ({ children }: Props) => children,
  AvalonRowList: (props: Props) => {
    const data = props.data as ReadonlyArray<unknown>;
    const keyExtractor = props.keyExtractor as (item: unknown) => string;
    const itemType = props.getItemType as ((item: unknown) => string) | undefined;
    const renderItem = props.renderItem as (one: { item: unknown }) => ReactNode;
    return (
      <div>
        {props.ListHeaderComponent as ReactNode}
        {data.length === 0
          ? (props.ListEmptyComponent as ReactNode)
          : data.map((item) => (
              <div key={keyExtractor(item)} data-row={itemType?.(item)}>
                {renderItem({ item })}
              </div>
            ))}
      </div>
    );
  },
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: {
    push: (name: string, params: Record<string, unknown>) => ({ name, params }),
    replace: (name: string, params: Record<string, unknown>) => ({ name, params }),
    popToTop: () => ({ name: "popToTop", params: {} }),
    pop: (count: number) => ({ name: "pop", params: { count } }),
  },
  useIsFocused: () => true,
  useNavigation: () => ({
    goBack: () => state.pushed.push({ name: "goBack", params: {} }),
    isFocused: () => true,
    getState: () => ({ routes: state.routes }),
    navigate: (name: string, params: Record<string, unknown>) =>
      state.pushed.push({ name, params }),
    dispatch: (action: { readonly name: string; readonly params: Record<string, unknown> }) =>
      state.pushed.push(action),
  }),
}));
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult: Result } = await import("effect/reactivity");
  const { useSyncExternalStore } = await import("react");
  const Cause = await import("effect/Cause");
  const heard = (listen: () => void) => {
    state.undoingHeard.add(listen);
    return () => void state.undoingHeard.delete(listen);
  };
  const folderRead = (value: unknown) =>
    value === "unread" ? Result.failure(Cause.fail(new Error("cut off"))) : Result.success(value);
  const useUndoing = () => useSyncExternalStore(heard, () => state.undoing);
  return {
    useAtomRefresh: () => () => void (state.recordReads += 1),
    useAtomValue: (atom: { readonly read?: string; readonly folderId?: string }) => {
      const undoing = useUndoing();
      if (atom.read === "undoing") return undoing;
      return atom.read === "recent"
        ? state.recent
        : atom.read === "list"
          ? atom.folderId !== undefined && state.folders.has(atom.folderId)
            ? folderRead(state.folders.get(atom.folderId))
            : state.list === null
              ? Result.initial()
              : Result.success(state.list)
          : atom.read === "places"
            ? state.places
            : atom.read === "scheduled"
              ? state.scheduled
              : atom.read === "done"
                ? state.done
                : atom.read === "item"
                  ? state.recordFile
                  : null;
    },
  };
});
vi.mock("./state/useAvalonFiles", async () => {
  const { AsyncResult: Result } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const { useState } = await import("react");
  const { avalonFileClosed, avalonFilesDisplay, avalonFilesDisplayControls } =
    await import("@t3tools/client-runtime/avalon/avalonFiles");
  const held = (value: unknown) =>
    value === null
      ? Result.initial()
      : value === "gone"
        ? Result.failure(Cause.fail(new AvalonChatError({ reason: "not_found", message: "Gone." })))
        : Result.success(value);
  return {
    avalonFiles: {
      list: ({ input }: { input: { folderId?: string; view?: string } }) => ({
        read: input.view === "recent" ? "recent" : "list",
        folderId: input.folderId,
      }),
      item: () => ({ read: "item" }),
      activity: () => ({ read: "activity" }),
      get: "get",
    },
    avalonFilesDoneAtom: { read: "done" },
    avalonFilesUndoingAtom: { read: "undoing" },
    useAvalonFileClosed: () => (gone: Parameters<typeof avalonFileClosed>[0]) =>
      avalonFileClosed(gone, false),
    avalonFilesFetchLocal: async (_environmentId: string, path: string) => {
      state.fetched.push(path);
      return state.local;
    },
    avalonFilesShare: async (input: { readonly file: { readonly name: string } }) => {
      state.shared.push(input.file.name);
      await state.shareWait;
      return state.shareSays;
    },
    avalonFilesPick: async (from: unknown) => {
      state.picks += 1;
      state.pickedFrom.push(from);
      await state.pickWait;
      return { drafts: state.drafts, error: null };
    },
    avalonNoteDraft: async (name: string, text: string) => ({ name, text }),
    avalonFilesHoldDrafts: () => () => void (state.letGo += 1),
    avalonFilesReleaseUploads: async () => {},
    avalonFilesReportDone: (
      _target: unknown,
      outcome: { readonly _tag: string; readonly text: string },
    ) => {
      if (outcome._tag !== "done") return outcome.text;
      state.reported.push(outcome.text);
      return null;
    },
    avalonFilesUploadDrafts: async (
      _environmentId: string,
      drafts: unknown,
      onSent: (sent: number) => void,
    ) => {
      state.uploaded.push(drafts);
      state.sentSoFar = onSent;
      await state.uploadWait;
      return state.uploadSays.shift() ?? { _tag: "ready", attachments: [{ id: "up-1" }] };
    },
    useAvalonFileItem: () => held(state.item),
    useAvalonFileLines: () => held(state.lines),
    useAvalonFolderReaders: () => null,
    useAvalonFilesUnder: () => held(state.under),
    useAvalonFilesChanges: () => ({
      canChange: true,
      canEmpty: true,
      canLabel: state.canLabel,
      ownersOnly: async (one: { readonly id: string }, on: boolean, plan?: string) => {
        state.labels.push({ id: one.id, on, ...(plan === undefined ? {} : { plan }) });
        return state.labelSays.shift() ?? { _tag: "done", text: "", batchId: "b-label" };
      },
      emptyTrash: state.emptyTrash,
      upload: async (to: string, attachments: ReadonlyArray<{ readonly id: string }>) => {
        state.filed.push({ to, ids: attachments.map((one) => one.id) });
        return state.fileSays.shift() ?? { _tag: "done", text: "", batchId: null };
      },
      undo: async (batchId: string, plan?: string) => {
        state.undoPlans.push(plan);
        if (state.undoAsks && plan === undefined)
          return {
            _tag: "wider",
            text: "Meera Iyer would see it.",
            gains: [{ personId: "p-meera", name: "Meera Iyer" }],
            planId: "plan-1",
          };
        state.undone.push(batchId);
        return { _tag: "done", text: "", batchId: null };
      },
      moveOrCopy: async (
        _mode: string,
        _ids: unknown,
        to: { readonly id: string },
        whenWider?: string,
      ) => {
        state.moves.push({ to: to.id, ...(whenWider === undefined ? {} : { whenWider }) });
        return state.moveSays.shift() ?? { _tag: "done", text: "", batchId: null };
      },
      bringBack: async (fileId: string, version: string) => {
        state.brought.push(`${fileId}:${version}`);
        return { _tag: "done", text: "", batchId: "b-back" };
      },
    }),
    useAvalonFilesDisplay: () => {
      const [display, setDisplay] = useState(() => avalonFilesDisplay(state.display));
      return avalonFilesDisplayControls(display, (next) => {
        state.display = JSON.stringify(next);
        setDisplay(next);
      });
    },
    useAvalonFilesSearch: () => ({
      searching: false,
      allowed: true,
      refresh: () => {},
      hits: null,
      query: "",
      setQuery: () => {},
      clear: () => {},
    }),
  };
});
vi.mock("./state/useAvalonDocs", () => ({ useAvalonWhatWeSellStart: () => state.starter }));
vi.mock("./state/useAvalonWork", () => ({
  useAvalonWorkDirectory: () => ({
    names: {
      people: new Map([[AvalonPersonId.make("p-maya"), "Maya Rossi"]]),
      agents: new Map([[AvalonAgentId.make("a-fin"), "Finance"]]),
      me: AvalonPersonId.make("p-me"),
    },
  }),
}));
vi.mock("./state/useAvalonCamera", () => ({
  useAvalonCamera: () => ({ camera: null, captureMedia: state.capture }),
}));
vi.mock("../../components/ui/Progress", () => ({
  Progress: (props: Props) => <progress aria-label={String(props.label)} />,
}));
vi.mock("./state/useAvalonHost", () => ({
  useAvalonHostAt: () => state.host,
  avalonHostConnected: () => state.host.connected === true,
}));
// As the chat's Reconnect: off the host, a retry reconnects first, then reads.
vi.mock("./state/useAvalonReconnect", () => ({
  useAvalonRetry: () => ({
    retry: (read: () => void) => {
      if (state.host.connected !== true) state.reconnected += 1;
      read();
    },
    reconnecting: state.reconnecting,
  }),
}));
vi.mock("./engine/importCalls", () => ({ useEngineMayImport: () => false }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => async () => state.answer }));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {
    refresh: () => {},
    get: (atom: { readonly read?: string }) =>
      atom.read === "done" ? state.done : atom.read === "undoing" ? state.undoing : null,
    set: (atom: { readonly read?: string }, value: unknown) => {
      if (atom.read === "done") state.doneSet.push(value);
      if (atom.read === "undoing") {
        state.undoing = value;
        for (const listen of state.undoingHeard) listen();
      }
    },
  },
}));
vi.mock("../../lib/clock", () => ({
  useNowMinuteMs: () => Date.parse("2026-12-05T15:00:00.000Z"),
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: Props) => (
    <header
      data-back={props.onBack === undefined ? "no" : "yes"}
      data-search={
        props.search === undefined
          ? "none"
          : `${String((props.search as Props).placement)}/${String((props.search as Props).compactToolbar)}`
      }
      data-menus={((props.menus ?? []) as ReadonlyArray<Props>).length}
    >
      <h1>{String(props.title)}</h1>
      <p data-subtitle="">{props.subtitle == null ? "" : String(props.subtitle)}</p>
      {((props.actions ?? []) as ReadonlyArray<Props>).map((one) => (
        <button key={String(one.accessibilityLabel)} type="button" onClick={press(one)}>
          {String(one.accessibilityLabel)}
        </button>
      ))}
    </header>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: Props) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel as string}
      data-full-width={String(props.fullWidth === true)}
      onClick={press(props)}
    >
      {String(props.label)}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  confirm: ({ onConfirm }: { onConfirm: () => void }) =>
    state.confirm.mockImplementationOnce(onConfirm),
  alert: (
    title: string,
    _message: string,
    buttons: (typeof state.alerts)[number]["buttons"],
    options?: (typeof state.alerts)[number]["options"],
  ) => state.alerts.push({ title, buttons, ...(options ? { options } : {}) }),
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: ({ title, detail, action }: Props) => (
    <div data-empty="">
      {String(title)}: {String(detail)}
      {action as ReactNode}
    </div>
  ),
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({
  FilePreviewModal: (props: Props) => {
    const source = props.source as { readonly name: string } | null;
    if (source !== null) state.viewed.push(source.name);
    return null;
  },
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: (props: Props) => (
    <button
      type="button"
      data-row=""
      data-detail={props.detail === undefined ? "" : String(props.detail)}
      disabled={props.disabled === true}
      onClick={press(props)}
    >
      {String(props.label)}
      {props.meta as ReactNode}
    </button>
  ),
}));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: (props: Props) => (
    <div data-version="">
      {String(props.label)} | {String(props.description)}
      {props.accessory as ReactNode}
    </div>
  ),
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: (props: Props) => (
    <button type="button" onClick={press(props)}>
      {String(props.label)}
    </button>
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ title, footer, children }: Props) => (
    <section data-title={title === undefined ? "" : String(title)}>
      {children}
      {footer === undefined ? null : <footer>{String(footer)}</footer>}
    </section>
  ),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: Props) =>
    props.shouldOpenOnLongPress ? (
      <div>{props.children}</div>
    ) : props.title === "Tell Avalon Flow what you sell" || props.title === "Sort by" ? (
      <div data-menu="">
        {props.children}
        {(props.actions as ReadonlyArray<{ readonly id: string; readonly title: string }>).map(
          (one) => (
            <button
              key={one.id}
              type="button"
              onClick={() =>
                (props.onPressAction as (e: unknown) => void)({ nativeEvent: { event: one.id } })
              }
            >
              {one.title}
            </button>
          ),
        )}
      </div>
    ) : (
      // A row's menu: its actions are found by id, without text that a row's own words would match.
      <div data-file-menu={String(props.title)}>
        {(
          props.actions as ReadonlyArray<{
            readonly id: string;
            readonly state?: string;
            readonly subtitle?: string;
            readonly attributes?: { readonly disabled?: boolean };
          }>
        ).map((one) => (
          <button
            key={one.id}
            type="button"
            data-file-action={one.id}
            data-state={one.state ?? ""}
            data-subtitle={one.subtitle ?? ""}
            disabled={one.attributes?.disabled === true}
            onClick={() =>
              (props.onPressAction as (e: unknown) => void)({ nativeEvent: { event: one.id } })
            }
          />
        ))}
      </div>
    ),
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message, action, onDismiss }: Props) => (
    <>
      <p role="alert">{String(message)}</p>
      {onDismiss === undefined ? null : (
        <button type="button" onClick={onDismiss as () => void}>
          Close notice
        </button>
      )}
      {action === undefined ? null : (
        <button
          type="button"
          disabled={(action as { pending?: boolean }).pending === true}
          onClick={(action as { onPress: () => void }).onPress}
        >
          {(action as { label: string }).label}
        </button>
      )}
    </>
  ),
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("expo-image", async () => {
  const { useEffect } = await import("react");
  return {
    // Draws, or fails as Android does on a TIFF.
    Image: (props: Props) => {
      useEffect(() => {
        if (state.undrawable) (props.onError as () => void)();
      }, [props.onError]);
      return <img alt="" data-picture="" />;
    },
  };
});
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
vi.mock("./components/AvalonScrollView", () => ({
  AvalonScrollView: ({ children }: Props) => <div>{children}</div>,
  useAvalonBottomInset: () => 0,
}));
vi.mock("./components/AvalonLoadFailed", () => ({
  AvalonLoadFailed: ({ title, onRetry }: Props) => (
    <p data-failed="">
      {String(title)}
      <button type="button" onClick={onRetry as () => void}>
        Read again
      </button>
    </p>
  ),
}));
vi.mock("react-native-keyboard-controller", () => ({ useKeyboardState: () => 0 }));
vi.mock("../../components/ui/Toast", () => ({
  Toast: (props: Props) => {
    const action = props.action as { readonly label: string; readonly onPress: () => void };
    return (
      <div data-toast="" data-single-line={String(props.singleLine === true)}>
        {String(props.message)}
        {action === undefined ? null : (
          <button type="button" onClick={action.onPress}>
            {action.label}
          </button>
        )}
      </div>
    );
  },
}));
vi.mock("expo-file-system", () => ({
  File: class {
    text = async () => state.fileText;
  },
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: Props) => <div data-markdown="">{String(markdown)}</div>,
}));
vi.mock("../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => async () => {} }));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("./components/AvalonScreenState", () => ({
  AvalonLoading: ({ label }: Props) => <p data-loading="">{String(label)}</p>,
}));
vi.mock("./components/AvalonWorkPieces", () => ({
  AvalonWorkFrame: (props: Props) => {
    const confirm = props.confirm as Props | undefined;
    return (
      <>
        <h1>{String(props.title)}</h1>
        {confirm === undefined ? null : (
          <button type="button" disabled={confirm.disabled === true} onClick={press(confirm)}>
            {String(confirm.label)}
          </button>
        )}
        {props.children}
      </>
    );
  },
  AvalonWorkTextField: (props: Props) => (
    <textarea
      aria-label={String(props.label)}
      value={String(props.value)}
      onChange={(event) => (props.onChangeText as (text: string) => void)(event.target.value)}
    />
  ),
  useAvalonAskBeforeDiscard: () => () => {},
  AvalonWorkLoading: ({ label }: Props) => <p data-loading="">{String(label)}</p>,
  AvalonWorkStaleNotice: () => null,
  AvalonFoldSection: function Fold(props: Props) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button
          type="button"
          data-fold=""
          onClick={press({ onPress: props.onOpen }) ?? (() => setOpen(!open))}
        >
          {String(props.title)}: {String(props.summary)}
        </button>
        {open ? props.children : null}
      </>
    );
  },
}));

import { AvalonTabContext } from "./components/AvalonTab";
import { AvalonFileMoveScreen } from "./AvalonFileSheets";
import { AvalonFileNoteScreen } from "./AvalonFileNoteScreen";
import { AvalonFileScreen } from "./AvalonFileScreen";
import { AvalonFilesPage, AvalonFilesScreen } from "./AvalonFilesScreen";
import { EngineFileRow } from "./engine/EngineFileRow";

const maya = AvalonPersonId.make("p-maya");
const target = { environmentId: "env-1" as never, orgId: "org-1" as never };
const item = (patch: Partial<AvalonFileItem>): AvalonFileItem => ({
  id: "F-2",
  kind: "file",
  name: "Brief.txt",
  parentId: "F-1",
  audience: "team",
  changedAt: "2026-12-05T14:02:00.000Z",
  changedBy: { _tag: "person", personId: maya },
  ...patch,
});
const company = item({
  id: "F-1",
  kind: "folder",
  name: "Company",
  parentId: "F-0",
  role: "company",
});
const line = (patch: Partial<AvalonFileChange>): AvalonFileChange => ({
  id: "b/write/F-2",
  batchId: "b",
  at: "2026-12-05T14:02:00.000Z",
  by: { _tag: "person", personId: maya },
  op: "write",
  item: { id: "F-2", name: "Brief.txt", kind: "file" },
  ...patch,
});

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
  state.list = null;
  state.folders.clear();
  state.emptyTrash.mockClear();
  state.confirm.mockReset();
  state.recent = null;
  state.display = null;
  state.item = null;
  state.recordFile = null;
  state.recordReads = 0;
  state.lines = null;
  state.under = null;
  state.starter = null;
  state.scheduled = false;
  state.places = { answered: true, destinations: ["chats", "tasks", "files"] };
  state.host = { _tag: "host", connected: true };
  state.pushed = [];
  state.undone = [];
  state.brought = [];
  state.local = null;
  state.undrawable = false;
  state.answer = null;
  state.shared = [];
  state.viewed = [];
  state.fileText = "";
  state.shareSays = null;
  state.shareWait = undefined;
  state.reconnected = 0;
  state.reconnecting = false;
  state.done = null;
  state.undoing = null;
  state.routes = [];
  state.picks = 0;
  state.pickedFrom = [];
  state.pickWait = undefined;
  state.uploadWait = undefined;
  state.reported = [];
  state.drafts = [];
  state.uploadSays = [];
  state.uploaded = [];
  state.fileSays = [];
  state.filed = [];
  state.letGo = 0;
  state.undoAsks = false;
  state.undoPlans = [];
  state.moves = [];
  state.moveSays = [];
  state.canLabel = false;
  state.labels = [];
  state.labelSays = [];
  state.doneSet = [];
  state.alerts = [];
});

let redraw: (node: ReactNode) => Promise<void> = async () => {};
async function render(node: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(node));
  unmount = () => act(async () => root.unmount());
  redraw = (next) => act(async () => root.render(next));
  return container;
}
const click = (container: HTMLElement, text: string) =>
  act(async () => {
    const button = [...container.querySelectorAll("button")].find((one) =>
      one.textContent?.includes(text),
    );
    if (button === undefined) throw new Error(`no button "${text}"`);
    button.click();
  });
const tab = {
  bottomClearance: 80,
};

describe("a picture on a record", () => {
  const opened = vi.fn();
  const row = () => (
    <EngineFileRow
      target={target}
      part={{
        id: "F-9",
        text: "site.png",
        file: { id: "F-9", name: "site.png", mimeType: "image/png", bytes: 1200 },
      }}
      label="Photos"
      onOpen={opened}
    />
  );
  const rowOf = (screen: HTMLElement) => screen.querySelector<HTMLButtonElement>("[data-row]")!;
  const retryOf = (screen: HTMLElement) =>
    screen.querySelector<HTMLButtonElement>('button[aria-label="Try again: site.png"]');

  it("that won't load says so and retries beside its row, which still opens the file", async () => {
    opened.mockClear();
    state.recordFile = AsyncResult.success({ open: { url: "/api/files/site.png" } });
    const screen = await render(row());
    // A row is one button to a screen reader: anything inside it can't be reached.
    expect(rowOf(screen).textContent).toBe("site.png");
    expect(screen.textContent).toContain("This picture couldn't be loaded.");
    await act(async () => rowOf(screen).click());
    expect(opened).toHaveBeenCalledExactlyOnceWith("F-9", "site.png");
    state.local = { uri: "file:///site.png", dispose: () => {} };
    await act(async () => retryOf(screen)!.click());
    expect(opened).toHaveBeenCalledTimes(1);
    expect(rowOf(screen).querySelector("[data-picture]")).not.toBeNull();
    expect(retryOf(screen)).toBeNull();
  });

  it("whose file couldn't be read is read again by its own retry", async () => {
    state.recordFile = AsyncResult.fail("cut off");
    const screen = await render(row());
    expect(rowOf(screen).contains(retryOf(screen))).toBe(false);
    await act(async () => retryOf(screen)!.click());
    expect(state.recordReads).toBe(1);
  });
});

describe("Files on the phone", () => {
  it("is the Files tab at the top: no Back", async () => {
    state.list = { path: [], items: [company] };
    const screen = await render(
      <AvalonTabContext value={tab as never}>
        <AvalonFilesPage {...target} folderId={null} trash={false} />
      </AvalonTabContext>,
    );
    expect(screen.querySelector("header")?.dataset.back).toBe("no");
  });

  it("keeps Recent files in the grid, opening it as a separate read-only page", async () => {
    state.list = {
      folder: item({ id: "F-1", name: "", kind: "folder", parentId: null }),
      path: [],
      items: [item({ id: "F-4", name: "Apple.txt" }), item({ id: "F-5", name: "Pear.txt" })],
    };
    const recent = AsyncResult.success({
      path: [],
      items: [
        item({ id: "F-6", name: "Playbook", parentId: "F-9", doc: { key: "D-8" as never } }),
        item({ id: "F-7", name: "Report.txt", parentId: "F-9", narrower: true }),
      ],
    });
    state.recent = recent;
    const screen = await render(<AvalonFilesPage {...target} folderId={null} trash={false} />);
    expect(screen.querySelector('[data-row="item"]')?.textContent).toBe("Recent files");
    expect(screen.textContent).not.toContain("Playbook");
    await act(async () =>
      screen.querySelector<HTMLButtonElement>('button[aria-label="Grid view"]')!.click(),
    );
    await click(screen, "Name Z–A");
    expect(screen.querySelectorAll('[data-row="grid"]')).toHaveLength(2);
    expect(screen.querySelectorAll('[data-row="item"]')).toHaveLength(0);
    expect(screen.textContent!.indexOf("Pear.txt")).toBeLessThan(
      screen.textContent!.indexOf("Apple.txt"),
    );
    expect(screen.querySelectorAll("[data-file-menu]")).toHaveLength(2);
    await click(screen, "Pear.txt");
    await click(screen, "Recent files");
    expect(state.pushed.at(-1)).toEqual({
      name: "AvalonFiles",
      params: { ...target, view: "recent" },
    });
    await redraw(<AvalonFilesScreen route={{ params: state.pushed.at(-1)!.params } as never} />);
    expect(screen.querySelector("header")?.dataset.back).toBe("yes");
    expect(screen.querySelector("header")?.dataset.menus).toBe("0");
    expect(screen.querySelector("h1")?.textContent).toBe("Recent files");
    expect(screen.querySelector('[data-row="grid"]')?.textContent).toMatch(/Playbook.*Report.txt/);
    expect(screen.textContent).toContain("Owners only");
    expect(screen.textContent).not.toContain("Apple.txt");
    expect(screen.querySelector("[data-file-menu]")).toBeNull();
    await click(screen, "Playbook");
    expect(screen.querySelector("header")?.textContent).not.toContain("Trash");
    await click(screen, "List view");
    expect(screen.querySelectorAll('[data-row="item"]')).toHaveLength(2);
    expect(screen.querySelector("[data-file-menu]")).toBeNull();
    await click(screen, "Report.txt");
    expect(
      state.pushed.map(({ name, params }) => [name, params.doc ?? params.file ?? params.view]),
    ).toEqual([
      ["AvalonFile", "F-5"],
      ["AvalonFiles", "recent"],
      ["AvalonDoc", "D-8"],
      ["AvalonFile", "F-7"],
    ]);
    state.recent = AsyncResult.fail("Access denied", { previousSuccess: Option.some(recent) });
    await redraw(<AvalonFilesPage {...target} folderId={null} trash={false} recent />);
    expect(screen.querySelector("[data-failed]")).not.toBeNull();
    expect(screen.textContent).not.toContain("Report.txt");
  });

  it("opens a folder, a doc and a file as pages over the folder, with What we sell leading Company", async () => {
    state.list = {
      folder: company,
      path: [],
      items: [
        item({ id: "F-3", kind: "folder", name: "Brand" }),
        item({ id: "F-4", name: "Brief.txt" }),
        item({ id: "F-5", name: "Playbook", doc: { key: "D-8" as never } }),
        item({ id: "F-6", name: "What we sell", doc: { key: "D-2" as never, whatWeSell: true } }),
      ],
    };
    const screen = await render(
      <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />,
    );
    expect(screen.querySelector("header")?.dataset.back).toBe("yes");
    const names = [...screen.querySelectorAll("button[aria-label]")].map((one) =>
      one.getAttribute("aria-label"),
    );
    expect(names.find((name) => name !== "Grid view")).toContain("What we sell");
    await click(screen, "Brand");
    await click(screen, "Playbook");
    await click(screen, "Brief.txt");
    expect(state.pushed.map((one) => [one.name, one.params])).toEqual([
      [
        "AvalonFiles",
        {
          environmentId: "env-1",
          orgId: "org-1",
          folder: "F-3",
          name: "Brand",
          above: ["Company"],
        },
      ],
      ["AvalonDoc", { environmentId: "env-1", orgId: "org-1", doc: "D-8" }],
      ["AvalonFile", { environmentId: "env-1", orgId: "org-1", file: "F-4", name: "Brief.txt" }],
    ]);
  });

  it("offers What we sell's three ways in Company while it has none, from one row and not a card", async () => {
    state.list = { folder: company, path: [], items: [item({ id: "F-4" })] };
    const started: Array<string> = [];
    state.starter = {
      agent: "Sales",
      start: async (draft: string) => {
        started.push(draft);
        return true;
      },
    };
    const screen = await render(
      <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />,
    );
    const row = screen.querySelector('[data-row="item"] [data-menu]');
    expect(row?.textContent).toContain("What we sell");
    expect(row?.textContent).toContain("Not written yet");
    expect(screen.textContent).not.toContain("Your agents read this");
    await click(screen, "Tell Sales about it");
    expect(started).toEqual([expect.stringContaining("Let's write What we sell")]);
  });

  it("keeps search and + in the top bar at every level, so nothing floats over the last row", async () => {
    state.list = { path: [], items: [company] };
    const top = await render(
      <AvalonTabContext value={tab as never}>
        <AvalonFilesPage {...target} folderId={null} trash={false} />
      </AvalonTabContext>,
    );
    expect(top.querySelector("header")?.dataset.search).toBe("top/false");
    await unmount?.();
    state.list = { folder: company, path: [], items: [item({ id: "F-4" })] };
    const inside = await render(
      <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />,
    );
    expect(inside.querySelector("header")?.dataset.search).toBe("top/false");
    expect(inside.querySelector("header")?.dataset.menus).toBe("1");
  });
});

// The iPhone critique: every push showed "Files" with no path for about a second.
describe("a folder or file pushed on the phone", () => {
  it("names the folder and its path from the first frame, before the folder is read", async () => {
    const screen = await render(
      <AvalonFilesScreen
        route={
          {
            params: {
              environmentId: "env-1",
              orgId: "org-1",
              folder: "F-3",
              name: "Brand",
              above: ["Files", "Company"],
            },
          } as never
        }
      />,
    );
    expect(screen.querySelector("[data-loading]")).not.toBeNull();
    expect(screen.querySelector("h1")?.textContent).toBe("Brand");
    expect(screen.querySelector("[data-subtitle]")?.textContent).toBe("Files › Company");
  });

  // The iPhone critique: from six deep the bar cut the end, so the real parents never showed.
  it("cuts a deep path in the middle, keeping the top and the nearest two parents", async () => {
    state.list = {
      folder: item({ id: "F-3", kind: "folder", name: "Final" }),
      path: ["", "Company", "Projects", "2026", "Q4", "Orbit", "Dental", "Launch", "Assets"].map(
        (name, index) => ({ id: `F-${10 + index}`, name }),
      ),
      items: [],
    };
    const screen = await render(
      <AvalonFilesPage {...target} folderId={"F-3" as never} trash={false} />,
    );
    expect(screen.querySelector("h1")?.textContent).toBe("Final");
    expect(screen.querySelector("[data-subtitle]")?.textContent).toBe(
      "Files › … › Launch › Assets",
    );
  });

  it("names the file while it is read", async () => {
    const screen = await render(
      <AvalonFileScreen
        route={
          {
            params: { environmentId: "env-1", orgId: "org-1", file: "F-2", name: "Brief.txt" },
          } as never
        }
      />,
    );
    expect(screen.querySelector("[data-loading]")).not.toBeNull();
    expect(screen.querySelector("h1")?.textContent).toBe("Brief.txt");
  });
});

describe("a web Files link opened on the phone", () => {
  const opened = (params: Record<string, string>) =>
    render(
      <AvalonFilesScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", ...params } } as never}
      />,
    );
  it("only offers Empty Trash with a revision and keeps the confirmed one", async () => {
    const items = [{ ...company, trashed: { by: { _tag: "system" } } }];
    const page = () => <AvalonFilesPage {...target} folderId={null} trash />;
    state.list = { path: [], items };
    const screen = await render(page());
    expect(screen.textContent).not.toContain("Empty Trash");
    state.list = { path: [], items, trashRevision: "a".repeat(64) };
    await redraw(page());
    await click(screen, "Empty Trash");
    state.list = { path: [], items, trashRevision: "b".repeat(64) };
    await redraw(page());
    await act(async () => state.confirm());
    expect(state.emptyTrash).toHaveBeenCalledExactlyOnceWith(1, "a".repeat(64));
  });

  it("hands a doc or a file over to its own screen, and opens Trash for view=trash", async () => {
    state.list = { path: [], items: [company] };
    await opened({ doc: "D-4", section: "pricing" });
    expect(state.pushed).toContainEqual({
      name: "AvalonDoc",
      params: { environmentId: "env-1", orgId: "org-1", doc: "D-4", section: "pricing" },
    });
    await unmount?.();
    await opened({ file: "F-9" });
    expect(state.pushed).toContainEqual({
      name: "AvalonFile",
      params: { environmentId: "env-1", orgId: "org-1", file: "F-9" },
    });
    await unmount?.();
    state.list = { path: [], items: [{ ...company, trashed: { by: { _tag: "system" } } }] };
    const trash = await opened({ view: "trash" });
    expect(trash.textContent).toContain("Items in Trash are deleted for good after 30 days.");
  });
});

describe("the names above a folder", () => {
  const page = (org: string, folder?: string) => ({
    name: "AvalonFiles",
    params: {
      environmentId: "env-1",
      orgId: org,
      ...(folder === undefined ? {} : { folder }),
    },
  });
  const openTop = async (routes: ReturnType<typeof page>[]) => {
    state.routes = routes;
    state.list = { folder: company, path: [{ id: "F-0", name: "" }], items: [] };
    const screen = await render(
      <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />,
    );
    await act(async () =>
      screen
        .querySelector<HTMLButtonElement>(
          '[data-file-menu="Open a folder above"] [data-file-action="0"]',
        )!
        .click(),
    );
    return state.pushed;
  };

  // Every company's top folder is unnamed in its address, so another's looked like this one's.
  it("never goes back to another company's Files", async () => {
    expect(await openTop([page("org-1"), page("org-2"), page("org-1", "F-1")])).toEqual([
      { name: "pop", params: { count: 2 } },
    ]);
  });

  it("opens this company's top over another's when it isn't underneath", async () => {
    expect(await openTop([page("org-2"), page("org-1", "F-1")])).toEqual([
      { name: "AvalonFiles", params: { environmentId: "env-1", orgId: "org-1" } },
    ]);
  });
});

describe("adding a file on the phone", () => {
  const add = async () => {
    state.list = { folder: company, path: [], items: [] };
    state.drafts = [{ name: "Brief.pdf" }];
    const screen = await render(
      <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />,
    );
    await click(screen, "Add a file");
    return screen;
  };

  it("sends the same files again after the upload, then the filing, failed", async () => {
    state.uploadSays = [{ _tag: "failed", text: "Nothing was uploaded." }];
    state.fileSays = [{ _tag: "refused", text: "Avalon Flow isn't answering right now." }];
    const screen = await add();
    expect(screen.querySelector("[role=alert]")?.textContent).toBe("Nothing was uploaded.");
    expect(state.filed).toEqual([]);
    await click(screen, "Try again");
    expect(screen.querySelector("[role=alert]")?.textContent).toBe(
      "Avalon Flow isn't answering right now.",
    );
    expect(state.letGo).toBe(0);
    await click(screen, "Try again");
    expect(screen.querySelector("[role=alert]")).toBeNull();
    expect(state.uploaded).toEqual([state.drafts, state.drafts, state.drafts]);
    expect(state.filed).toEqual([
      { to: "F-1", ids: ["up-1"] },
      { to: "F-1", ids: ["up-1"] },
    ]);
    expect([state.picks, state.letGo]).toEqual([1, 1]);
  });

  it("files a photo taken in the app's camera, offered first in an empty folder", async () => {
    state.list = { folder: company, path: [], items: [] };
    state.drafts = [{ name: "Photo 5 Dec.jpg" }];
    const screen = await render(
      <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />,
    );
    await click(screen, "Take a photo");
    expect(state.pickedFrom).toEqual([{ capture: state.capture }]);
    expect(state.filed).toEqual([{ to: "F-1", ids: ["up-1"] }]);
  });

  it("says how far an upload is while the folder stays in use", async () => {
    const sent = Promise.withResolvers<void>();
    state.uploadWait = sent.promise;
    const screen = await add();
    expect(screen.querySelector("progress")?.getAttribute("aria-label")).toBe(
      "Uploading Brief.pdf…",
    );
    await act(async () => sent.resolve());
    expect(screen.querySelector("progress")).toBeNull();
  });

  it("counts each file as it lands, through a failure and its retry", async () => {
    const first = Promise.withResolvers<void>();
    state.uploadWait = first.promise;
    state.uploadSays = [{ _tag: "failed", text: "Nothing was uploaded." }];
    state.list = { folder: company, path: [], items: [] };
    state.drafts = [{ name: "a.pdf" }, { name: "b.pdf" }, { name: "c.pdf" }, { name: "d.pdf" }];
    const screen = await render(
      <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />,
    );
    await click(screen, "Add a file");
    const land = (sent: number) => act(async () => state.sentSoFar(sent));
    expect(screen.textContent).toContain("0 of 4 uploaded");
    await land(1);
    expect(screen.textContent).toContain("1 of 4 uploaded");
    await land(3);
    expect(screen.textContent).toContain("3 of 4 uploaded");
    await act(async () => first.resolve());
    expect(screen.textContent).not.toContain("of 4 uploaded");
    expect(screen.querySelector("[role=alert]")?.textContent).toBe("Nothing was uploaded.");

    const second = Promise.withResolvers<void>();
    state.uploadWait = second.promise;
    await click(screen, "Try again");
    expect(screen.textContent).toContain("0 of 4 uploaded");
    await land(2);
    expect(screen.textContent).toContain("2 of 4 uploaded");
    await act(async () => second.resolve());
    expect(screen.textContent).not.toContain("of 4 uploaded");
    expect(state.uploaded).toEqual([state.drafts, state.drafts]);
  });

  it("reads a picture's tile again once the file is replaced", async () => {
    const picture = (changedAt: string) =>
      item({ id: "F-7", name: "Site.png", mimeType: "image/png", bytes: 1200, changedAt });
    const page = () => <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />;
    state.fetched = [];
    state.list = { folder: company, path: [], items: [picture("2026-12-05T10:00:00.000Z")] };
    await render(page());
    await redraw(page());
    expect(state.fetched).toHaveLength(1);
    state.list = { folder: company, path: [], items: [picture("2026-12-05T11:00:00.000Z")] };
    await redraw(<div key="away" />);
    await redraw(page());
    expect(new Set(state.fetched).size).toBe(2);
  });

  const leave = async () => unmount?.();
  const signOut = () =>
    act(async () => void (await avalonSessionEnds.end(target.environmentId, "sign_out")));

  it.each([
    ["closes the notice", (screen: HTMLElement) => click(screen, "Close notice")],
    ["leaves the folder", leave],
    ["signs out", signOut],
  ])("deletes the phone's copies when the person %s instead", async (_name, giveUp) => {
    state.uploadSays = [{ _tag: "failed", text: "Nothing was uploaded." }];
    const screen = await add();
    expect(state.letGo).toBe(0);
    await giveUp(screen);
    expect(state.letGo).toBe(1);
  });

  it.each([
    ["leaves the folder", leave],
    ["signs out", signOut],
  ])("uploads nothing picked after the person %s behind the picker", async (_name, end) => {
    const picker = Promise.withResolvers<void>();
    state.pickWait = picker.promise;
    state.uploadSays = [{ _tag: "failed", text: "Nothing was uploaded." }];
    const screen = await add();
    await end();
    await act(async () => picker.resolve());
    expect([state.picks, state.uploaded, state.letGo]).toEqual([1, [], 1]);
    expect(screen.querySelector("[role=alert]")).toBeNull();
  });

  it("reports nothing of an upload that lands after its session ended, then adds again", async () => {
    const sent = Promise.withResolvers<void>();
    state.uploadWait = sent.promise;
    const screen = await add();
    await signOut();
    await act(async () => sent.resolve());
    expect([state.uploaded.length, state.reported, state.letGo]).toEqual([1, [], 1]);
    await click(screen, "Add a file");
    expect([state.uploaded.length, state.reported.length, state.letGo]).toEqual([2, 1, 2]);
  });

  it("still adds files once its dock tab was hidden and shown again", async () => {
    state.list = { folder: company, path: [], items: [] };
    state.drafts = [{ name: "Brief.pdf" }];
    const page = (mode: "hidden" | "visible") => (
      <Activity mode={mode}>
        <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />
      </Activity>
    );
    const screen = await render(page("visible"));
    await redraw(page("hidden"));
    await redraw(page("visible"));
    await click(screen, "Add a file");
    expect([state.filed.length, state.reported.length, state.letGo]).toEqual([1, 1, 1]);
  });
});

describe("a note written on the phone", () => {
  const write = async (screen: HTMLElement, label: string, text: string) => {
    const field = screen.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)!;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      set.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const words = (screen: HTMLElement) =>
    [...screen.querySelectorAll("textarea")].map((field) => field.value);

  it("keeps its words through being offline and a failed save, then is saved once", async () => {
    state.list = { folder: company, path: [], items: [] };
    state.fileSays = [{ _tag: "refused", text: "Avalon Flow isn't answering right now." }];
    const screen = await render(
      <AvalonFileNoteScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", parent: "F-1" } } as never}
      />,
    );
    await write(screen, "Name", "Gate code");
    await write(screen, "Write your note here", "Ask Ana on Monday.");
    state.host = { _tag: "host", connected: false };
    await click(screen, "Save");
    expect(screen.querySelector("[role=alert]")?.textContent).toContain("You're offline.");
    expect(state.uploaded).toEqual([]);
    state.host = { _tag: "host", connected: true };
    await click(screen, "Save");
    expect(screen.querySelector("[role=alert]")?.textContent).toContain("isn't answering");
    expect(words(screen)).toEqual(["Gate code", "Ask Ana on Monday."]);
    expect(state.pushed).toEqual([]);
    await click(screen, "Save");
    expect(state.uploaded.at(-1)).toEqual([{ name: "Gate code.txt", text: "Ask Ana on Monday." }]);
    expect(state.filed).toHaveLength(2);
    expect(state.pushed).toEqual([{ name: "goBack", params: {} }]);
  });
});

describe("who sees a file, on the phone", () => {
  const folderOf = (items: ReadonlyArray<AvalonFileItem>) => ({ folder: company, path: [], items });
  const owners = (screen: HTMLElement, id: string) =>
    screen.querySelector<HTMLButtonElement>(
      `[data-file-menu="${id}"] [data-file-action="ownersOnly"]`,
    );
  const page = () => <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />;

  it("offers Owners only to an owner, on files and folders, and not to a member", async () => {
    const brief = item({ id: "F-4", name: "Brief.txt" });
    const plans = item({ id: "F-5", name: "Plans", kind: "folder" });
    state.list = folderOf([brief, plans]);
    const screen = await render(page());
    expect(owners(screen, "Brief.txt")).toBeNull();
    expect(owners(screen, "Plans")).toBeNull();
    state.canLabel = true;
    await redraw(page());
    expect(owners(screen, "Brief.txt")?.dataset.state).toBe("off");
    expect(owners(screen, "Plans")?.dataset.state).toBe("off");
  });

  it("restricts a file to the owners, then the row says so", async () => {
    state.canLabel = true;
    state.list = folderOf([item({ id: "F-4", name: "Brief.txt" })]);
    const screen = await render(page());
    expect(screen.textContent).not.toContain("Owners only");
    await act(async () => owners(screen, "Brief.txt")!.click());
    expect(state.labels).toEqual([{ id: "F-4", on: true }]);
    state.list = folderOf([
      item({ id: "F-4", name: "Brief.txt", audience: "owners", narrower: true }),
    ]);
    await redraw(page());
    expect(screen.textContent).toContain("Owners only");
    expect(owners(screen, "Brief.txt")?.dataset.state).toBe("on");
  });

  it("shares back with the team only after saying who would see it", async () => {
    state.canLabel = true;
    state.list = folderOf([
      item({ id: "F-4", name: "Brief.txt", audience: "owners", narrower: true }),
    ]);
    state.labelSays = [
      {
        _tag: "wider",
        text: "Meera Iyer would be able to open it there.",
        gains: [{ personId: "p-meera", name: "Meera Iyer" }],
        planId: "plan-2",
      },
    ];
    const screen = await render(page());
    await act(async () => owners(screen, "Brief.txt")!.click());
    expect(state.alerts.map((one) => one.buttons.map((button) => button.text))).toEqual([
      ["Cancel", "Let them see it"],
    ]);
    expect(state.labels).toEqual([{ id: "F-4", on: false }]);
    await act(async () => state.alerts[0]!.buttons[1]!.onPress!());
    expect(state.labels).toEqual([
      { id: "F-4", on: false },
      { id: "F-4", on: false, plan: "plan-2" },
    ]);
  });

  it("shows the host's refusal in its words, and offers no switch where the folder decides", async () => {
    state.canLabel = true;
    state.list = folderOf([
      item({ id: "F-4", name: "Brief.txt" }),
      item({ id: "F-6", name: "Notes.txt", audience: "owners" }),
      item({ id: "F-7", name: "Invoice.pdf", role: "money" }),
    ]);
    state.labelSays = [{ _tag: "refused", text: "Only an owner can change who sees this." }];
    const screen = await render(page());
    await act(async () => owners(screen, "Brief.txt")!.click());
    expect(screen.querySelector('[role="alert"]')?.textContent).toBe(
      "Only an owner can change who sees this.",
    );
    const held = owners(screen, "Notes.txt")!;
    expect([held.disabled, held.dataset.state, held.dataset.subtitle]).toEqual([
      true,
      "on",
      "Its folder is owners only.",
    ]);
    expect(owners(screen, "Invoice.pdf")).toBeNull();
  });
});

describe("Undo on the phone's Files", () => {
  it("asks before an Undo that lets people back in, with no keeping it narrow, then undoes it", async () => {
    state.list = { path: [], items: [company] };
    state.done = { ...target, text: "Moved", batchId: "b-move", at: 1 };
    state.undoAsks = true;
    const screen = await render(<AvalonFilesPage {...target} folderId={null} trash={false} />);
    await click(screen, "Undo");
    expect(
      state.alerts.map((one) => [one.title, one.buttons.map((button) => button.text)]),
    ).toEqual([["More people would see this", ["Cancel", "Let them see it"]]]);
    // Asked, nothing is cleared yet: Cancel leaves the Undo toast where it was.
    expect(state.doneSet).toEqual([]);
    // Android's Back closes it as Cancel does, and lets nobody in.
    expect(state.alerts[0]!.options?.cancelable).toBe(true);
    await act(async () => state.alerts[0]!.options?.onDismiss?.());
    expect(state.undoPlans).toEqual([undefined]);
    await act(async () => state.alerts[0]!.buttons[1]!.onPress!());
    expect(state.undoPlans).toEqual([undefined, "plan-1"]);
    expect(state.undone).toEqual(["b-move"]);
    expect(state.doneSet).toEqual([null]);
  });

  // The iPhone critique: "Moved Launch checklist.md to Tr…", over a row, followed the person into
  // another folder and stayed about 48 seconds across sheets.
  it("names where it went in full, under the list rather than over a row", async () => {
    state.list = { folder: company, path: [], items: [item({ id: "F-4" })] };
    state.done = {
      ...target,
      text: "Moved Launch checklist.md to Lumen Grove Clinics",
      batchId: "b-move",
      at: 1,
    };
    const screen = await render(
      <AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />,
    );
    const toast = screen.querySelector<HTMLElement>("[data-toast]");
    expect(toast?.textContent).toContain("to Lumen Grove Clinics");
    expect(toast?.dataset.singleLine).toBe("false");
    // After the list in the page, so it takes room of its own.
    const list = screen.querySelector("[data-menu], button[aria-label]")!;
    expect(list.compareDocumentPosition(toast!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("stays while the person looks in another folder, and goes in another company's Files", async () => {
    state.list = { folder: company, path: [], items: [item({ id: "F-4" })] };
    state.done = { ...target, text: "Moved Brief.txt to Trash", batchId: "b-move", at: 1 };
    await render(<AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />);
    await unmount?.();
    const next = await render(
      <AvalonFilesPage {...target} folderId={"F-9" as never} trash={false} />,
    );
    expect(state.doneSet).toEqual([]);
    expect(next.querySelector("[data-toast]")?.textContent).toContain("Moved Brief.txt to Trash");
    await click(next, "Undo");
    expect(state.undone).toEqual(["b-move"]);
    await unmount?.();
    state.doneSet = [];
    const other = await render(
      <AvalonFilesPage
        {...target}
        orgId={"org-2" as never}
        folderId={"F-1" as never}
        trash={false}
      />,
    );
    expect(other.querySelector("[data-toast]")).toBeNull();
    expect(state.doneSet).toEqual([null]);
  });

  it("keeps Undo through the audience question and restarts expiry on Cancel or Back", async () => {
    vi.useFakeTimers();
    try {
      state.list = { path: [], items: [company] };
      state.done = { ...target, text: "Moved", batchId: "b-move", at: 1 };
      state.undoAsks = true;
      const screen = await render(<AvalonFilesPage {...target} folderId={null} trash={false} />);
      for (const cancel of [true, false]) {
        await act(async () => vi.advanceTimersByTime(7_999));
        await click(screen, "Undo");
        await act(async () => vi.advanceTimersByTime(10_000));
        expect(state.doneSet).toEqual([]);
        const alert = state.alerts.at(-1)!;
        await act(async () =>
          cancel ? alert.buttons[0]!.onPress?.() : alert.options?.onDismiss?.(),
        );
      }
      await act(async () => vi.advanceTimersByTime(8_000));
      expect(state.doneSet).toEqual([null]);
      expect(state.undone).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes after the usual eight seconds", async () => {
    vi.useFakeTimers();
    try {
      state.list = { folder: company, path: [], items: [item({ id: "F-4" })] };
      state.done = { ...target, text: "Moved Brief.txt to Trash", batchId: "b-move", at: 1 };
      await render(<AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />);
      await act(async () => vi.advanceTimersByTime(7_999));
      expect(state.doneSet).toEqual([]);
      await act(async () => vi.advanceTimersByTime(1));
      expect(state.doneSet).toEqual([null]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still goes after eight seconds when the folder redraws meanwhile", async () => {
    vi.useFakeTimers();
    try {
      state.list = { folder: company, path: [], items: [item({ id: "F-4" })] };
      state.done = { ...target, text: "Moved Brief.txt to Trash", batchId: "b-move", at: 1 };
      await render(<AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />);
      await act(async () => vi.advanceTimersByTime(5_000));
      await redraw(<AvalonFilesPage {...target} folderId={"F-1" as never} trash={false} />);
      await act(async () => vi.advanceTimersByTime(3_000));
      expect(state.doneSet).toEqual([null]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a file opened on the phone", () => {
  const screenOf = () =>
    render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );

  it("names who saved each version and brings any earlier one back", async () => {
    state.item = {
      item: item({}),
      path: [],
      open: {
        url: "/api/avalon/files/org-1/F-2",
        name: "Brief.txt",
        mimeType: "text/plain",
        bytes: 12,
      },
    };
    const agent = { _tag: "agent", agentId: AvalonAgentId.make("a-fin"), for: maya } as const;
    // Two agent saves over Maya's upload; an older save of hers whose copy is gone.
    state.lines = {
      changes: [
        line({ id: "b3/write/F-2", batchId: "b3", by: agent, undoable: true }),
        line({ id: "b2/write/F-2", batchId: "b2", by: agent, copy: "kept" }),
        line({ id: "b1/write/F-2", batchId: "b1", copy: "gone" }),
        line({ id: "b0/make/F-2", batchId: "b0", op: "make", copy: "kept" }),
      ],
    };
    const screen = await screenOf();
    expect(screen.querySelector("h1")?.textContent).toBe("Brief.txt");
    expect(screen.textContent).toContain("Share or save");
    const versions = [...screen.querySelectorAll("[data-version]")].map((one) => one.textContent);
    expect(versions[0]).toContain("Finance, for Maya Rossi");
    expect(versions[0]).toContain("Current");
    expect(versions[2]).toContain("Its copy is gone, so it can't come back");
    expect(versions[3]).toContain("Maya Rossi | First version");
    const offered = [...screen.querySelectorAll("button")].filter((one) =>
      one.textContent?.includes("Bring this back"),
    );
    expect(offered).toHaveLength(2);
    await act(async () => offered[1]!.click());
    expect(state.brought).toEqual(["F-2:b0/make/F-2"]);
    expect(screen.querySelector("[role=alert]")?.textContent).toBe(
      "Brought the earlier version back",
    );
  });

  it("says a teammate can't open a file and who can share it, and loads while it reads", async () => {
    const loading = await screenOf();
    expect(loading.querySelector("[data-loading]")).not.toBeNull();
    await unmount?.();
    state.item = "gone";
    const gone = await screenOf();
    expect(gone.querySelector("[data-empty]")?.textContent).toContain(
      "You can't open this: It was deleted, or it isn't shared with you. An owner can share it.",
    );
  });
});

describe("a text file opened on the phone", () => {
  const open = async (name: string, mimeType: string, words: string) => {
    state.item = {
      item: item({ name }),
      path: [],
      open: { url: "/api/avalon/files/org-1/F-2", name, mimeType, bytes: words.length },
    };
    state.lines = { changes: [line({ id: "b0/make/F-2", batchId: "b0", op: "make" })] };
    state.local = { uri: "file:///cache/F-2", dispose: () => {} };
    state.fileText = words;
    const screen = await render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
    await act(async () => {});
    return screen;
  };

  // The Android walk: an agent's .md and an uploaded .txt showed only a row that handed the file
  // to another app, or to none.
  it("shows an agent's Markdown on its page as a doc reads, with no row that hands it away", async () => {
    const screen = await open("Kickoff brief.md", "text/markdown", "# Kickoff\n\nGoals.");
    expect(screen.querySelector("[data-markdown]")?.textContent).toBe("# Kickoff\n\nGoals.");
    expect([...screen.querySelectorAll("button")].map((one) => one.textContent)).not.toContain(
      "Kickoff brief.md",
    );
    expect(state.viewed).toEqual([]);
  });

  // The review: a 10 MB log became one string and one block of text on the page.
  it("reads only as much as T3's own text preview; a longer file keeps its row", async () => {
    state.item = {
      item: item({ name: "server.log" }),
      path: [],
      open: {
        url: "/api/avalon/files/org-1/F-2",
        name: "server.log",
        mimeType: "text/plain",
        bytes: 2 * 1024 * 1024,
      },
    };
    state.lines = { changes: [line({ id: "b0/make/F-2", batchId: "b0", op: "make" })] };
    state.local = { uri: "file:///cache/F-2", dispose: () => {} };
    state.fileText = "never read";
    const screen = await render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
    await act(async () => {});
    expect(screen.textContent).not.toContain("never read");
    expect([...screen.querySelectorAll("[data-row]")].map((one) => one.textContent)).toEqual([
      "Open",
      "Share or save",
    ]);
  });

  it("does not mistake a text file containing the word failed for a failed read", async () => {
    const screen = await open("status.txt", "text/plain", "failed");
    expect(screen.textContent).toContain("failed");
    expect(screen.textContent).not.toContain("Try again");
  });

  it("shows a plain text file's words as written, whatever its label", async () => {
    const screen = await open("meeting-notes.txt", "application/octet-stream", "# not a heading\n");
    expect(screen.querySelector("[data-markdown]")).toBeNull();
    expect(screen.textContent).toContain("# not a heading");
    expect(state.viewed).toEqual([]);
  });
});

describe("a picture too large to show, opened on the phone", () => {
  const huge = async () => {
    const { AsyncResult } = await import("effect/reactivity");
    const open = {
      url: "/api/avalon/files/org-1/F-2",
      name: "site-scan.png",
      mimeType: "image/png",
      bytes: 30 * 1024 * 1024,
    };
    state.item = { item: item({ name: "site-scan.png" }), path: [], open };
    state.lines = { changes: [line({ id: "b0/make/F-2", batchId: "b0", op: "make" })] };
    state.answer = AsyncResult.success({ open });
    return render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
  };

  // The Android walk: a 29 MB picture showed no picture and no words, and a failed save had only ×.
  // The Android walk: the file page had two identical Share buttons, in the bar and on the page.
  it("offers Share or save once", async () => {
    const screen = await huge();
    const shares = [...screen.querySelectorAll("button")].filter(
      (one) => one.textContent === "Share or save",
    );
    expect(shares).toHaveLength(1);
  });

  it("says it's too large to show here, beside Share or save", async () => {
    const screen = await huge();
    expect(screen.querySelector("[data-picture]")).toBeNull();
    expect(screen.textContent).toContain("This file is too large to show here.");
    expect(screen.textContent).toContain("Share or save");
  });

  it("offers Try again when saving fails, and trying again shares it", async () => {
    const screen = await huge();
    state.shareSays = "Couldn't open that file.";
    await click(screen, "Share or save");
    expect(screen.querySelector("[role=alert]")?.textContent).toBe("Couldn't open that file.");
    state.shareSays = null;
    await click(screen, "Try again");
    expect(state.shared).toEqual(["site-scan.png", "site-scan.png"]);
    expect(screen.querySelector("[role=alert]")).toBeNull();
  });
});

describe("a large file of any kind, opened on the phone", () => {
  // The iPhone walk: a 29 MB text file went straight to the system viewer and hung a minute.
  it("is never fetched to be shown: it says so and its row shares it", async () => {
    const { AsyncResult } = await import("effect/reactivity");
    const open = {
      url: "/api/avalon/files/org-1/F-2",
      name: "server.log.txt",
      mimeType: "text/plain",
      bytes: 29 * 1024 * 1024,
    };
    state.item = { item: item({ name: "server.log.txt" }), path: [], open };
    state.lines = { changes: [line({ id: "b0/make/F-2", batchId: "b0", op: "make" })] };
    state.answer = AsyncResult.success({ open });
    state.local = { uri: "file:///cache/F-2", dispose: () => {} };
    state.fileText = "never read";
    const screen = await render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
    await act(async () => {});
    expect(screen.textContent).toContain("This file is too large to show here.");
    expect(screen.textContent).not.toContain("never read");
    // One row that shares, not the file's own row beside Share or save doing the same.
    const rows = [...screen.querySelectorAll("[data-row]")].map((one) => one.textContent);
    expect(rows).toEqual(["Share or save"]);
    await click(screen, "Share or save");
    expect(state.viewed).toEqual([]);
    expect(state.shared).toEqual(["server.log.txt"]);
  });
});

describe("Try again in Files while the host is away", () => {
  it("reconnects first, as the chat's Reconnect does, then reads", async () => {
    state.host = { _tag: "host", connected: false };
    const { AsyncResult } = await import("effect/reactivity");
    const open = {
      url: "/api/avalon/files/org-1/F-2",
      name: "a.png",
      mimeType: "image/png",
      bytes: 30 * 1024 * 1024,
    };
    state.item = { item: item({ name: "a.png" }), path: [], open };
    state.lines = { changes: [line({ id: "b0/make/F-2", batchId: "b0", op: "make" })] };
    state.answer = AsyncResult.success({ open });
    state.shareSays = "Couldn't open that file.";
    const screen = await render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
    await click(screen, "Share or save");
    state.shareSays = null;
    await click(screen, "Try again");
    expect(state.reconnected).toBe(1);
    expect(state.shared).toEqual(["a.png", "a.png"]);
  });
});

describe("Try again while it reconnects", () => {
  // The review: off the host, Try again showed nothing for up to 20 s, and a second tap on Share
  // or save started a second share.
  it("shows Try again busy and takes no second tap on Share or save", async () => {
    state.host = { _tag: "host", connected: false };
    const { AsyncResult } = await import("effect/reactivity");
    const open = {
      url: "/api/avalon/files/org-1/F-2",
      name: "a.png",
      mimeType: "image/png",
      bytes: 30 * 1024 * 1024,
    };
    state.item = { item: item({ name: "a.png" }), path: [], open };
    state.lines = { changes: [line({ id: "b0/make/F-2", batchId: "b0", op: "make" })] };
    state.answer = AsyncResult.success({ open });
    state.shareSays = "Couldn't open that file.";
    const screen = await render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
    await click(screen, "Share or save");
    state.reconnecting = true;
    await unmount?.();
    const again = await render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
    const share = [...again.querySelectorAll("button")].find(
      (one) => one.textContent === "Share or save",
    );
    expect(share?.disabled).toBe(true);
  });
});

describe("a PDF opened on the phone", () => {
  const pdf = async () => {
    const { AsyncResult } = await import("effect/reactivity");
    const open = {
      url: "/api/avalon/files/org-1/F-2",
      name: "Orbit launch plan.pdf",
      mimeType: "application/pdf",
      bytes: 13 * 1024,
    };
    state.item = { item: item({ name: "Orbit launch plan.pdf" }), path: [], open };
    state.lines = { changes: [line({ id: "b0/make/F-2", batchId: "b0", op: "make" })] };
    state.local = { uri: "file:///cache/plan.pdf", dispose: () => {} };
    state.answer = AsyncResult.success({ open });
    return render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
  };

  // The iPhone critique: the page repeated the bar's name and kind as a row, beside Share.
  it("has one Open row and one Share, never the file's name again", async () => {
    const screen = await pdf();
    expect([...screen.querySelectorAll("[data-row]")].map((one) => one.textContent)).toEqual([
      "Open",
      "Share or save",
    ]);
    await click(screen, "Open");
    expect(state.viewed).toEqual(["Orbit launch plan.pdf"]);
  });

  // The iPhone critique: tapping Share put a spinner block above Versions and shoved it down.
  it("says Share is opening on its own row, with nothing put in above Versions", async () => {
    const screen = await pdf();
    let release = () => {};
    state.shareWait = new Promise((resolve) => (release = resolve));
    const before = screen.querySelectorAll("[data-loading]").length;
    await click(screen, "Share or save");
    expect(screen.querySelectorAll("[data-loading]")).toHaveLength(before);
    const rows = [...screen.querySelectorAll<HTMLButtonElement>("[data-row]")];
    expect(rows.map((one) => [one.textContent, one.dataset.detail, one.disabled])).toEqual([
      ["Open", "", true],
      ["Share or save", "Opening…", true],
    ]);
    await act(async () => release());
    expect(screen.querySelector<HTMLElement>("[data-row]:last-child")?.dataset.detail).toBe("");
  });
});

describe("a picture opened on the phone", () => {
  const scan = async (undrawable: boolean) => {
    const { AsyncResult } = await import("effect/reactivity");
    const open = {
      url: "/api/avalon/files/org-1/F-2",
      name: "Floor plan.tiff",
      mimeType: "image/tiff",
      bytes: 2048,
    };
    state.item = { item: item({ name: "Floor plan.tiff" }), path: [], open };
    state.lines = { changes: [line({ id: "b0/make/F-2", batchId: "b0", op: "make" })] };
    state.local = { uri: "file:///cache/floor-plan.tiff", dispose: () => {} };
    state.answer = AsyncResult.success({ open });
    state.undrawable = undrawable;
    return render(
      <AvalonFileScreen
        route={{ params: { environmentId: "env-1", orgId: "org-1", file: "F-2" } } as never}
      />,
    );
  };

  it("one this phone can't draw leaves no empty box, and keeps the row that opens it", async () => {
    const screen = await scan(true);
    await act(async () => {});
    expect(screen.querySelector("[data-picture]")).toBeNull();
    expect([...screen.querySelectorAll("[data-row]")].map((one) => one.textContent)).toEqual([
      "Open",
      "Share or save",
    ]);
    await click(screen, "Share or save");
    expect(state.shared).toEqual(["Floor plan.tiff"]);
    expect(state.viewed).toEqual([]);
  });

  // The round-two review: a drawn picture's tap still opened it while Try again reconnected.
  it("takes no tap on the picture while Try again reconnects", async () => {
    state.reconnecting = true;
    const screen = await scan(false);
    await act(async () => {});
    await act(async () => (screen.querySelector("[data-picture]") as HTMLElement).click());
    expect(state.viewed).toEqual([]);
  });

  // The iPhone critique: a picture's page repeated the bar's name and kind as a row to open it.
  it("one it draws stays on the page and opens from itself, with Share its only row", async () => {
    const screen = await scan(false);
    await act(async () => {});
    expect(screen.querySelector("[data-picture]")).not.toBeNull();
    expect([...screen.querySelectorAll("[data-row]")].map((one) => one.textContent)).toEqual([
      "Share or save",
    ]);
    await act(async () => (screen.querySelector("[data-picture]") as HTMLElement).click());
    expect(state.viewed).toEqual(["Floor plan.tiff"]);
    expect(state.shared).toEqual([]);
  });
});

describe("Move to on the phone", () => {
  // Metro inlines Platform.OS. Android fills the last action; iOS emphasizes the first safe choice.
  const android = process.env.T3_MOBILE_TEST_PLATFORM === "android";
  const choices = android
    ? ["Cancel", "Let them see it", "Keep it owners only"]
    : ["Cancel", "Keep it owners only", "Let them see it"];
  const picker = () => {
    state.list = {
      folder: company,
      path: [{ id: "F-0", name: "" }],
      items: [
        item({ id: "F-7", kind: "folder", name: "From mail", parentId: "F-1", narrower: true }),
        item({ id: "F-8", kind: "folder", name: "Archive", parentId: "F-1" }),
        item({ id: "F-9", kind: "folder", name: "Drafts", parentId: "F-1" }),
      ],
    };
    return render(
      <AvalonFileMoveScreen
        route={
          {
            params: {
              environmentId: "env-1",
              orgId: "org-1",
              mode: "move",
              id: "F-4",
              name: "Assigning work.md",
              parent: "F-9",
            },
          } as never
        }
      />,
    );
  };

  it("opens a sibling without moving, then asks about wider access before committing", async () => {
    const path = [{ id: "F-0", name: "" }, company];
    state.folders.set("F-9", {
      folder: item({ id: "F-9", kind: "folder", name: "Drafts" }),
      path,
      items: [],
    });
    state.folders.set("F-8", {
      folder: item({ id: "F-8", kind: "folder", name: "Archive" }),
      path,
      items: [],
    });
    state.moveSays = [
      {
        _tag: "wider",
        text: "Meera would see it.",
        gains: [{ personId: "p-meera", name: "Meera" }],
        planId: "plan-1",
        canKeepNarrow: true,
      },
    ];
    const screen = await picker();
    expect(screen.querySelector('button[aria-label="From mail, Owners only"]')).not.toBeNull();
    await click(screen, "Archive");
    expect(state.moves).toEqual([]);
    await click(screen, "Move to Archive");
    expect(state.moves).toEqual([{ to: "F-8" }]);
    expect(state.alerts[0]?.buttons.map((one) => one.text)).toEqual(choices);
  });

  it("keeps the way back up, Retry and what is moved when a folder won't open", async () => {
    state.folders.set("F-8", "unread");
    const screen = await picker();
    await click(screen, "Archive");
    expect(screen.querySelector("[data-failed]")?.textContent).toContain(
      "Couldn't open this folder",
    );
    expect(screen.textContent).toContain("Go to Files");
    expect(screen.textContent).toContain("Assigning work.md");
    await click(screen, "Up one folder");
    await click(screen, "Archive");
    // Read this time: it goes on from the folder that failed, still a move of the same file.
    state.folders.set("F-8", {
      folder: item({ id: "F-8", kind: "folder", name: "Archive" }),
      path: [{ id: "F-0", name: "" }, company],
      items: [],
    });
    await click(screen, "Go to Files");
    await click(screen, "Archive");
    await click(screen, "Move to Archive");
    expect(state.moves).toEqual([{ to: "F-8" }]);
  });

  it("can leave a first folder that won't open", async () => {
    state.folders.set("F-9", "unread");
    const screen = await picker();
    expect(screen.querySelector("[data-failed]")).not.toBeNull();
    await click(screen, "Go to Files");
    expect(screen.querySelector("[data-failed]")).toBeNull();
    expect(screen.textContent).toContain("Move to Company");
  });

  // The iPhone critique: the picker dropped the Owners only mark Files shows on From mail.
  it("marks an owners-only folder as Files does", async () => {
    const screen = await picker();
    const labels = [...screen.querySelectorAll("button[aria-label]")].map((one) =>
      one.getAttribute("aria-label"),
    );
    expect(labels).toContain("From mail, Owners only");
    expect(labels).toContain("Archive");
    state.list = {
      folder: item({ id: "F-10", name: "", kind: "folder", parentId: null }),
      path: [],
      items: [{ ...company, parentId: "F-10" }],
    };
    await click(screen, "Up one folder");
    expect(screen.textContent).toContain("Move to Files");
    expect(screen.textContent).not.toContain("Recent files");
  });

  // The iPhone critique: the move was an unlabelled tick in the bar.
  it("names the choice and the folder it puts it in", async () => {
    const screen = await picker();
    const button = [...screen.querySelectorAll<HTMLElement>("button")].find(
      (one) => one.textContent === "Move to Company",
    );
    expect(button?.dataset.fullWidth).toBe("true");
    await click(screen, "Move to Company");
    expect(state.moves).toEqual([{ to: "F-1" }]);
  });

  it("offers only Cancel or explicit widening when owners-only would still share private mail", async () => {
    state.moveSays = [
      {
        _tag: "wider",
        text: "Meera would see it.",
        gains: [{ personId: "p-meera", name: "Meera" }],
        planId: "plan-1",
        canKeepNarrow: false,
      },
    ];
    const screen = await picker();
    await click(screen, "Move to Company");
    const actions = state.alerts[0]!.buttons;
    expect(actions.map((one) => one.text)).toEqual(
      android ? ["Let them see it", "Cancel"] : ["Cancel", "Let them see it"],
    );
    expect(actions[android ? 1 : 0]).toMatchObject({ isPreferred: true, style: "cancel" });
    expect(state.moves).toEqual([{ to: "F-1" }]);
  });

  // The iPhone critique: Keep it owners only, Let them see it and Cancel looked the same.
  it("makes keeping it owners only the main choice when more people would see it", async () => {
    state.moveSays = [
      {
        _tag: "wider",
        canKeepNarrow: true,
        text: "Meera Iyer would see it.",
        gains: [{ personId: "p-meera", name: "Meera Iyer" }],
        planId: "plan-1",
      },
    ];
    const screen = await picker();
    await click(screen, "Move to Company");
    const buttons = state.alerts[0]!.buttons as ReadonlyArray<{
      readonly text: string;
      readonly isPreferred?: boolean;
      readonly onPress?: () => void;
    }>;
    expect(buttons.map((one) => [one.text, one.isPreferred === true])).toEqual(
      choices.map((text) => [text, text === "Keep it owners only"]),
    );
    // Cancel does nothing; only its own button widens.
    expect(buttons.find((one) => one.text === "Cancel")!.onPress).toBeUndefined();
    await act(async () => buttons.find((one) => one.text === "Keep it owners only")!.onPress!());
    expect(state.moves).toEqual([{ to: "F-1" }, { to: "F-1", whenWider: "keepNarrow" }]);
  });

  // The iPhone critique: "already on Avalon Flow's computer there".
  it("says a name clash in plain words, naming the folder and the file", async () => {
    state.moveSays = [
      {
        _tag: "refused",
        text: "Something of that name is already on Avalon Flow's computer there, so nothing was changed.",
      },
    ];
    const screen = await picker();
    await click(screen, "Move to Company");
    expect(screen.textContent).toContain(
      "Company already has something called Assigning work.md, so nothing was changed.",
    );
    expect(screen.textContent).not.toContain("computer");
  });
});
