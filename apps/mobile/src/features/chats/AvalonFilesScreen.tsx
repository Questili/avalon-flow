import { AVALON_RETRY, avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  AVALON_WHAT_WE_SELL,
  avalonWhatWeSellWays,
  type AvalonWhatWeSellWay,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  AVALON_FILES,
  AVALON_FILES_SORTS,
  avalonFileActions,
  avalonFileOwnersOnlySwitch,
  avalonFileMoreLabel,
  avalonFileRow,
  avalonFileTilePath,
  avalonFilesBrowse,
  avalonFilesCrumbs,
  avalonFilesEmptyTrashDetail,
  avalonFilesEmptyTrashTitle,
  avalonFilesRefusal,
  avalonFilesTrail,
  avalonFilesWhere,
  type AvalonFilesOutcome,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { useAvalonOfflinePage } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AvalonFileId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonFileItem,
  AvalonFilePlanId,
  AvalonFilesListInput,
} from "@t3tools/contracts/avalonFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "./components/AvalonAppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "./components/AvalonMenu";
import { Notice } from "../../components/ui/Notice";
import { Progress } from "../../components/ui/Progress";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonFileMark } from "./components/AvalonFileMark";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonUndoToast } from "./components/AvalonUndoToast";
import { askAvalonWider } from "./state/useAvalonDocOpening";
import { AvalonFilesPath } from "./components/AvalonFilesPath";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import { AvalonWorkLoading, AvalonWorkStaleNotice } from "./components/AvalonWorkPieces";
import { cn } from "../../lib/cn";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./components/avalonTextGrows";
import type { AvalonCapture } from "./state/avalonFilesLocal";
import { avalonFileMenuActions } from "./state/avalonFilesMenu";
import { avalonFilesRouteBelow } from "./state/avalonFilesRoutes";
import {
  avalonFiles,
  avalonFilesDoneAtom,
  avalonFilesReportDone,
  avalonFilesShare,
  avalonFilesUndoingAtom,
  useAvalonFileClosed,
  useAvalonFilesChanges,
  useAvalonFilesDisplay,
  useAvalonFilesSearch,
} from "./state/useAvalonFiles";
import { useAvalonCamera } from "./state/useAvalonCamera";
import { useAvalonFilesUploads } from "./state/useAvalonFilesUploads";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonRetry } from "./state/useAvalonReconnect";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./state/useAvalonWork";
import { useAvalonBottomInset } from "./components/AvalonScrollView";
import { AvalonRow, AvalonRowList, avalonRowsMove } from "./components/avalonRowMotion";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { avalonTabBar, avalonTabFoot, useAvalonTab } from "./components/AvalonTab";
import { useAvalonWhatWeSellStart } from "./state/useAvalonDocs";

const AvalonFileSendSheet = lazy(() =>
  import("./components/AvalonSendToChatSheet").then((mod) => ({
    default: mod.AvalonFileSendSheet,
  })),
);

export type AvalonFilesParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The folder open; the top of Files when unset. */
  readonly folder?: string;
  /** The folder's name and the names above it, as the tap knew them: the bar shows them at once. */
  readonly name?: string;
  readonly above?: ReadonlyArray<string>;
  /** "1" opens Trash, as does the web's `view=trash`. */
  readonly trash?: string;
  readonly view?: string;
  /** A file's id, as the web's Files links name one: that file opens in place of the folder. */
  readonly file?: string;
  /** A doc's key, as the web's Files links name one: that doc opens in place of the folder. */
  readonly doc?: string;
  readonly section?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeFileId = Schema.decodeUnknownOption(AvalonFileId);

const quiet = { reportFailure: false } as const;

/**
 * Files on the phone: one folder per page, so Back walks up; Trash is a page of its own. The top
 * folder is also the Files tab of the dock (`AvalonFilesPage` inside an `AvalonTabContext`).
 */
export function AvalonFilesScreen({ route }: StaticScreenProps<AvalonFilesParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const folderId =
    route.params.folder === undefined ? null : Option.getOrNull(decodeFileId(route.params.folder));
  const { doc, section, file } = route.params;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a link naming a doc or file (`files?doc=`, `files?file=`, the web's forms) hands over to its own screen
  useEffect(() => {
    if (environmentId === null || orgId === null) return;
    if (doc !== undefined)
      navigation.dispatch(
        StackActions.replace("AvalonDoc", {
          environmentId,
          orgId,
          doc,
          ...(section === undefined ? {} : { section }),
        }),
      );
    else if (file !== undefined)
      navigation.dispatch(StackActions.replace("AvalonFile", { environmentId, orgId, file }));
  }, [doc, section, file, environmentId, orgId, navigation]);
  if (environmentId === null || orgId === null || (route.params.folder !== undefined && !folderId))
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={m(AVALON_FILES.title)} onBack={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <Text textRole="body" className="p-5 text-foreground-muted">
            {m(AVALON_FILES.loadFailed)}
          </Text>
        </ScreenContent>
      </View>
    );
  return (
    <AvalonFilesPage
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId}
      orgId={orgId}
      folderId={folderId}
      trash={route.params.trash === "1" || route.params.view === "trash"}
      recent={route.params.view === "recent"}
      {...(route.params.name === undefined
        ? {}
        : {
            known: {
              name: route.params.name,
              above: Array.isArray(route.params.above) ? route.params.above : [],
            },
          })}
    />
  );
}

export function AvalonFilesPage(
  props: AvalonWorkTarget & {
    readonly folderId: AvalonFileId | null;
    readonly trash: boolean;
    readonly recent?: boolean;
    /** The bar until the folder is read. */
    readonly known?: { readonly name: string; readonly above: ReadonlyArray<string> };
  },
) {
  const bottomInset = useAvalonBottomInset();
  const tab = useAvalonTab();
  const starter = useAvalonWhatWeSellStart(props);
  const { environmentId, orgId, trash } = props;
  const navigation = useNavigation();
  const grows = useAvalonTextGrows();
  const m = useMessages();
  const offlinePage = useAvalonOfflinePage();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const view = trash ? "trash" : props.recent ? "recent" : undefined;
  const recent = view === "recent";
  const input: AvalonFilesListInput =
    view !== undefined
      ? { orgId, view }
      : props.folderId === null
        ? { orgId }
        : { orgId, folderId: props.folderId };
  const listAtom = avalonFiles.list({ environmentId, input });
  const result = useAtomValue(listAtom);
  // Recent spans many folders. A refused refresh must not keep their previous names on screen.
  const listed =
    recent && AsyncResult.isFailure(result) ? null : Option.getOrNull(AsyncResult.value(result));
  const { names } = useAvalonWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  const host = useAvalonHostAt(environmentId);
  const connected = host._tag === "host" && host.connected;
  const changes = useAvalonFilesChanges(props, m);
  const { canChange, canEmpty, canLabel, canPost } = changes;
  const closedWords = useAvalonFileClosed(environmentId);
  const found = useAvalonFilesSearch(props, m, { focused, viewer: names.me });
  const getFile = useAtomCommand(avalonFiles.get, quiet);
  const done = useAtomValue(avalonFilesDoneAtom);
  const [problem, setProblem] = useState<string | null>(null);
  const report = (outcome: AvalonFilesOutcome) => setProblem(avalonFilesReportDone(props, outcome));
  const [sending, setSending] = useState<AvalonFileItem | null>(null);
  const uploads = useAvalonFilesUploads(props, changes.upload, report, m);
  const [opening, setOpening] = useState<string | null>(null);
  const { camera, captureMedia } = useAvalonCamera();
  const busy = opening !== null || uploads.sending !== null;
  const scope = useRef(new AbortController());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the screen cancels its downloads
  useEffect(() => {
    if (scope.current.signal.aborted) scope.current = new AbortController();
    const current = scope.current;
    return () => current.abort();
  }, []);

  const folder = view === undefined ? (listed?.folder ?? null) : null;
  const display = useAvalonFilesDisplay();
  const { width } = useWindowDimensions();
  const columns = useAvalonTextStacks() ? 1 : width >= 700 ? 3 : 2;
  const items =
    listed === null
      ? []
      : recent
        ? listed.items
        : avalonFilesBrowse(listed.items, trash ? "nameAsc" : display.sort);
  const sellsStarter =
    folder?.role === "company" &&
    starter !== null &&
    !items.some((item) => item.doc?.whatWeSell === true)
      ? starter
      : null;
  const searching = !trash && found.searching;
  const atTop = props.folderId === null && view === undefined;
  const grid = !trash && !searching && display.view === "grid";
  const canAdd = canChange && folder !== null;
  const steps = listed === null || view !== undefined ? [] : avalonFilesCrumbs(listed, m);
  const crumbs = steps.map((step) => step.name);
  // A read that failed keeps no name from the link: the page says only what the host confirmed.
  const known =
    view !== undefined || (AsyncResult.isFailure(result) && listed === null)
      ? undefined
      : props.known;
  const title =
    view !== undefined
      ? m(AVALON_FILES[view])
      : (crumbs.at(-1) ?? known?.name ?? m(AVALON_FILES.title));
  const above = recent
    ? [m(AVALON_FILES.top)]
    : listed === null
      ? (known?.above ?? [])
      : crumbs.slice(0, -1);
  const toast =
    focused && done !== null && done.environmentId === environmentId && done.orgId === orgId
      ? done
      : null;
  const undoing = useAtomValue(avalonFilesUndoingAtom);
  // Another company's Files is on screen: its people never see, or take back, this one's change.
  const elsewhere = focused && done !== null && toast === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the app-wide Undo once another company's Files opens; within one company it stays through folders and sheets until it is used, dismissed, replaced or timed out
  useEffect(() => {
    if (elsewhere) dismissAvalonFilesDone();
  }, [elsewhere]);

  const { retry, reconnecting } = useAvalonRetry(environmentId);
  const refresh = () =>
    retry(() => {
      appAtomRegistry.refresh(listAtom);
      if (searching) found.refresh();
    });
  const pull = useAvalonListPull(
    reconnecting || result.waiting || (searching && found.hits === null),
    refresh,
  );
  const push = (params: Omit<AvalonFilesParams, "environmentId" | "orgId">) => {
    setProblem(null);
    navigation.dispatch(
      StackActions.push("AvalonFiles", {
        environmentId: String(environmentId),
        orgId: String(orgId),
        ...params,
      }),
    );
  };

  const shareFile = async (item: AvalonFileItem) => {
    setProblem(null);
    setOpening(m(AVALON_FILES.opening));
    const answer = await getFile({ environmentId, input: { orgId, id: item.id } });
    const opened = AsyncResult.isSuccess(answer) ? answer.value.open : undefined;
    if (opened === undefined) {
      setOpening(null);
      return setProblem(
        avalonFilesRefusal(
          AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
          m(AVALON_FILES.openFailed),
        ),
      );
    }
    const file = { name: opened.name, mimeType: opened.mimeType };
    const said = await avalonFilesShare({
      environmentId,
      path: opened.url,
      file,
      signal: scope.current.signal,
    });
    setOpening(null);
    setProblem(said);
  };

  // A folder above is usually a page under this one: go back to it, as Back would, else open it.
  const openAbove = (index: number) => {
    const step = steps[index];
    if (step === undefined) return;
    const routes = navigation.getState()?.routes ?? [];
    const at = avalonFilesRouteBelow(routes, {
      environmentId: String(environmentId),
      orgId: String(orgId),
      ...(step.top ? {} : { folder: String(step.id) }),
    });
    if (at >= 0) return navigation.dispatch(StackActions.pop(routes.length - 1 - at));
    push(step.top ? {} : { folder: step.id, name: step.name, above: crumbs.slice(0, index) });
  };

  // A doc or a file opens as a page over this folder, so Back returns here as it was left.
  // `path`: the names above the item, a search hit's own.
  const open = (item: AvalonFileItem, path: ReadonlyArray<string> = crumbs) => {
    if (item.kind === "folder") return push({ folder: item.id, name: item.name, above: path });
    setProblem(null);
    navigation.dispatch(
      item.doc === undefined
        ? StackActions.push("AvalonFile", {
            environmentId: String(environmentId),
            orgId: String(orgId),
            file: item.id,
            name: item.name,
          })
        : StackActions.push("AvalonDoc", {
            environmentId: String(environmentId),
            orgId: String(orgId),
            doc: item.doc.key,
          }),
    );
  };

  const add = async (from: "file" | "photo" | AvalonCapture) => {
    if (folder === null || busy) return;
    setProblem(null);
    const refused = await uploads.add(folder.id, from);
    if (refused !== null) setProblem(refused);
  };

  const takePhoto = () => void add({ capture: captureMedia });

  const act = async (action: string, item: AvalonFileItem, path?: ReadonlyArray<string>) => {
    setProblem(null);
    const base = { environmentId: String(environmentId), orgId: String(orgId) };
    switch (action) {
      case "open":
        return open(item, path);
      case "share":
        return shareFile(item);
      case "sendToChat":
        return setSending(item);
      case "rename":
        return navigation.navigate("AvalonFileName", {
          ...base,
          parent: item.parentId ?? "",
          id: item.id,
          name: item.name,
          kind: item.kind,
        });
      case "move":
      case "copy":
        return navigation.navigate("AvalonFileMove", {
          ...base,
          mode: action,
          id: item.id,
          name: item.name,
          parent: item.parentId ?? "",
        });
      case "trash":
        avalonRowsMove({ leave: [item.id] });
        return report(await changes.trash([item.id]));
      case "restore":
        avalonRowsMove({ leave: [item.id] });
        return report(await changes.restore([item.id]));
      case "ownersOnly": {
        const sight = avalonFileOwnersOnlySwitch(item, m);
        if (sight !== null && sight.off === null) return ownersOnly(item, !sight.checked);
      }
    }
  };

  // Sharing back with the team asks first when it would let people see it, as on the web.
  const ownersOnly = async (item: AvalonFileItem, on: boolean, plan?: AvalonFilePlanId) => {
    const outcome = await changes.ownersOnly(item, on, plan);
    if (outcome._tag !== "wider") return report(outcome);
    askAvalonWider(outcome, m, () => void ownersOnly(item, on, outcome.planId));
  };

  const undo = async (change: NonNullable<typeof toast>, plan?: AvalonFilePlanId) => {
    const { batchId } = change;
    if (batchId === null || appAtomRegistry.get(avalonFilesDoneAtom) !== change) return;
    appAtomRegistry.set(avalonFilesUndoingAtom, change);
    avalonRowsMove();
    const resume = () => {
      if (appAtomRegistry.get(avalonFilesUndoingAtom) === change)
        appAtomRegistry.set(avalonFilesUndoingAtom, null);
    };
    const outcome = await changes.undo(batchId, plan);
    if (appAtomRegistry.get(avalonFilesDoneAtom) !== change) return resume();
    // Undo puts back what was: it widens or it doesn't happen, nothing to keep narrow. Its
    // toast stays while the question is up, so Cancel leaves Undo where it was.
    if (outcome._tag === "wider")
      return askAvalonWider(outcome, m, () => void undo(change, outcome.planId), resume);
    resume();
    appAtomRegistry.set(avalonFilesDoneAtom, null);
    // Another folder may be in front by now: the toast says a refusal there, with nothing to undo.
    report(
      outcome._tag === "refused" && !navigation.isFocused()
        ? { _tag: "done", text: outcome.text, batchId: null }
        : outcome,
    );
  };

  const trashRevision = listed?.trashRevision;
  const emptyTrash = (revision: string) =>
    Dialog.confirm({
      title: avalonFilesEmptyTrashTitle(items.length, m),
      message: avalonFilesEmptyTrashDetail(
        items.map((item) => item.name),
        m,
      ),
      cancelText: m(AVALON_FILES.cancel),
      confirmText: m(AVALON_FILES.emptyTrashConfirm),
      destructive: true,
      onConfirm: () => void changes.emptyTrash(items.length, revision).then(report),
    });

  type Entry = {
    readonly key: string;
    readonly item: AvalonFileItem | "recent" | NonNullable<typeof sellsStarter>;
    readonly where?: string;
    readonly path?: ReadonlyArray<string>;
  };
  const entries: Entry[] = [];
  if (searching) {
    for (const hit of found.hits?.items ?? []) {
      entries.push({
        key: hit.item.id,
        item: hit.item,
        where: avalonFilesWhere(hit.path, m),
        path: avalonFilesCrumbs({ path: hit.path }, m).map((step) => step.name),
      });
    }
  } else {
    if (atTop && folder !== null && AsyncResult.isSuccess(result))
      entries.push({ key: "recent", item: "recent" });
    if (sellsStarter !== null) entries.push({ key: "starter", item: sellsStarter });
    for (const item of items) entries.push({ key: item.id, item });
  }
  const grids: Array<{ readonly key: string; readonly tiles: ReadonlyArray<Entry> }> = [];
  if (grid) {
    for (let index = 0; index < entries.length; index += columns) {
      const tiles = entries.slice(index, index + columns);
      grids.push({ key: `grid:${tiles.map((entry) => entry.key).join(":")}`, tiles });
    }
  }
  const rows = grid ? grids : entries;
  const renderEntry = ({ key, item, where, path }: Entry) => {
    if (item !== "recent" && "start" in item)
      return (
        <View key={key} className={grid ? "min-w-0 flex-1" : undefined}>
          <AvalonWhatWeSellEmpty {...item} grid={grid} />
        </View>
      );
    return (
      <AvalonFileRow
        key={key}
        environmentId={environmentId}
        orgId={orgId}
        grid={grid}
        item={item}
        openOnly={recent}
        showDate={!searching && (recent || display.byDate)}
        atRoot={atTop && !searching}
        where={where ?? null}
        names={names}
        now={now}
        canChange={canChange}
        canLabel={canLabel}
        canPost={canPost}
        busy={opening !== null}
        onAct={(action) =>
          item === "recent" ? push({ view: "recent" }) : void act(action, item, path)
        }
      />
    );
  };

  const failed = AsyncResult.isFailure(result) && listed === null;
  const closed =
    failed && !trash && ["gone", "refused"].includes(avalonFailure(result.cause, "").kind);
  const empty =
    listed === null && !connected ? (
      <EmptyState variant="plain" title={m(offlinePage.title)} detail={m(offlinePage.detail)} />
    ) : closed ? (
      <EmptyState variant="plain" {...closedWords(AVALON_FILES.folderGone)} />
    ) : failed ? (
      <AvalonLoadFailed
        title={m(trash ? AVALON_FILES.trashLoadFailed : AVALON_FILES.loadFailed)}
        cause={result.cause}
        onRetry={refresh}
        retrying={reconnecting}
      />
    ) : listed === null ? (
      <AvalonLoading
        label={m(AVALON_FILES.loading)}
        onRetry={refresh}
        skeleton={<AvalonWorkRowSkeletons />}
      />
    ) : searching ? (
      found.hits === null ? (
        <AvalonWorkLoading label={m(AVALON_FILES.searching)} />
      ) : (
        <Text textRole="body" className="px-1 py-6 text-foreground-muted">
          {found.hits.problem ?? m(AVALON_FILES.searchNothing)}
        </Text>
      )
    ) : trash ? (
      <EmptyState
        variant="plain"
        title={m(AVALON_FILES.emptyTrashView)}
        detail={m(AVALON_FILES.emptyTrashViewDetail)}
      />
    ) : (
      <EmptyState
        variant="plain"
        title={m(AVALON_FILES.emptyFolder)}
        detail={canAdd ? m(AVALON_FILES.emptyFolderPhone) : m(AVALON_FILES.emptyFolderReadOnly)}
        action={
          canAdd && folder !== null ? (
            <View className="flex-row flex-wrap justify-center gap-2">
              <Button
                tone="primary"
                icon="camera"
                label={m(AVALON_FILES.takePhoto)}
                onPress={takePhoto}
              />
              <Button
                tone="secondary"
                label={m(AVALON_FILES.addFile)}
                onPress={() => void add("file")}
              />
              <Button
                tone="secondary"
                label={m(AVALON_FILES.newFolder)}
                onPress={() =>
                  navigation.navigate("AvalonFileName", {
                    environmentId: String(environmentId),
                    orgId: String(orgId),
                    parent: folder.id,
                  })
                }
              />
            </View>
          ) : undefined
        }
      />
    );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={title}
        subtitle={above.length === 0 ? null : avalonFilesTrail(above)}
        refresh={{ accessibilityLabel: "Refresh", onPress: refresh }}
        actions={
          trash || (recent && (searching || entries.length === 0))
            ? []
            : recent
              ? [
                  {
                    accessibilityLabel: m(grid ? AVALON_FILES.listView : AVALON_FILES.gridView),
                    icon: grid ? "list.bullet" : "square.grid.2x2",
                    primary: true,
                    onPress: () => display.setView(grid ? "list" : "grid"),
                  },
                ]
              : [
                  {
                    accessibilityLabel: m(AVALON_FILES.trash),
                    icon: "trash",
                    onPress: () => push({ trash: "1" }),
                  },
                ]
        }
        menus={
          canAdd
            ? [
                {
                  title: m(AVALON_FILES.add),
                  icon: "plus",
                  primary: true,
                  items: [
                    {
                      id: "camera",
                      title: m(AVALON_FILES.takePhoto),
                      icon: "camera",
                      disabled: busy,
                      onPress: takePhoto,
                    },
                    {
                      id: "file",
                      title: m(AVALON_FILES.addFile),
                      icon: "doc",
                      disabled: busy,
                      onPress: () => void add("file"),
                    },
                    {
                      id: "photo",
                      title: m(AVALON_FILES.addPhoto),
                      icon: "photo",
                      disabled: busy,
                      onPress: () => void add("photo"),
                    },
                    {
                      id: "folder",
                      title: m(AVALON_FILES.newFolder),
                      icon: "folder.badge.plus",
                      onPress: () =>
                        navigation.navigate("AvalonFileName", {
                          environmentId: String(environmentId),
                          orgId: String(orgId),
                          parent: folder.id,
                        }),
                    },
                  ],
                },
              ]
            : []
        }
        {...(trash || !found.allowed
          ? atTop && tab
            ? {}
            : { onBack: () => navigation.goBack() }
          : avalonTabBar(atTop ? tab : null, {
              onBack: () => navigation.goBack(),
              search: {
                value: found.query,
                onChangeText: found.setQuery,
                placeholder: m(AVALON_FILES.search),
                closeAccessibilityLabel: "Close search",
                clearAccessibilityLabel: "Clear search",
                compactToolbar: false,
                placement: "top",
              },
            }))}
      />
      <ScreenContent surface="screen">
        {uploads.sending === null ? null : (
          <View className="gap-1.5 border-b border-border-subtle bg-subtle px-5 py-2.5">
            <View className="flex-row items-center gap-2">
              <SymbolView
                name="arrow.up"
                size={14}
                tintColorClassName="accent-primary-text"
                type="monochrome"
              />
              <Text
                textRole="footnote"
                numberOfLines={avalonLines(1, grows)}
                ellipsizeMode="middle"
                className="min-w-0 flex-1 font-t3-medium text-foreground"
              >
                {uploads.sending.text}
              </Text>
              {uploads.sending.count === null ? null : (
                <Text textRole="footnote" className="text-foreground-muted">
                  {uploads.sending.count}
                </Text>
              )}
            </View>
            <Progress
              label={uploads.sending.text}
              {...(uploads.sending.value === 0 ? {} : { value: uploads.sending.value })}
            />
          </View>
        )}
        <AvalonRowList<(typeof rows)[number]>
          {...pull}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingBottom:
              atTop && tab !== null ? avalonTabFoot(tab.bottomClearance) : 96 + bottomInset,
          }}
          data={rows}
          keyExtractor={(row) => row.key}
          getItemType={(row) => ("tiles" in row ? "grid" : "item")}
          extraData={[
            names,
            canChange,
            canLabel,
            canPost,
            opening,
            now.getTime(),
            display.sort,
            display.view,
            columns,
          ]}
          estimatedItemSize={72}
          recycleItems
          ListHeaderComponent={
            <View className="gap-2 pt-2">
              {listed === null || connected ? null : (
                <View className="px-4">
                  <AvalonWorkStaleNotice environmentId={environmentId} onRetry={refresh} />
                </View>
              )}
              {problem === null ? null : (
                <View className="px-4">
                  <Notice tone="danger" message={problem} onDismiss={() => setProblem(null)} />
                </View>
              )}
              {uploads.failed === null ? null : (
                <View className="px-4">
                  <Notice
                    tone="danger"
                    message={uploads.failed}
                    action={{ label: m(AVALON_RETRY), onPress: uploads.retry }}
                    onDismiss={uploads.dismiss}
                  />
                </View>
              )}
              {opening === null ? null : (
                <View
                  className="flex-row items-center gap-2 px-5"
                  accessible
                  accessibilityRole="progressbar"
                  accessibilityLabel={opening}
                >
                  <AppActivityIndicator />
                  <Text textRole="footnote" className="min-w-0 shrink text-foreground-muted">
                    {opening}
                  </Text>
                </View>
              )}
              {view !== undefined || searching || crumbs.length < 2 ? null : (
                <AvalonFilesPath names={crumbs} onOpen={openAbove} />
              )}
              {view !== undefined || searching || entries.length === 0 ? null : (
                <AvalonFilesDisplayControls {...display} />
              )}
              {trash && items.length > 0 ? (
                <View className="gap-2 px-5">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {m(AVALON_FILES.trashKept)}
                  </Text>
                  {canEmpty && trashRevision !== undefined ? (
                    <View className="items-start">
                      <Button
                        tone="danger"
                        size="compact"
                        label={m(AVALON_FILES.emptyTrash)}
                        onPress={() => emptyTrash(trashRevision)}
                      />
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={<View className="px-4 pt-4">{empty}</View>}
          renderItem={({ item: row }) =>
            "tiles" in row ? (
              <View className="flex-row px-2">
                {row.tiles.map(renderEntry)}
                {row.tiles.length < columns ? (
                  <View style={{ flex: columns - row.tiles.length }} />
                ) : null}
              </View>
            ) : (
              <AvalonRow id={row.item === "recent" || "start" in row.item ? row.key : row.item.id}>
                {renderEntry(row)}
              </AvalonRow>
            )
          }
        />
      </ScreenContent>
      {camera}
      {sending === null ? null : (
        <Suspense fallback={null}>
          <AvalonFileSendSheet
            environmentId={environmentId}
            orgId={orgId}
            item={sending}
            onClose={() => setSending(null)}
          />
        </Suspense>
      )}
      {toast === null ? null : (
        <AvalonUndoToast
          id={toast.at}
          paused={undoing === toast}
          text={toast.text}
          bottom={atTop && tab !== null ? tab.bottomClearance : insets.bottom + 8}
          onUndo={toast.batchId === null || undoing === toast ? null : () => void undo(toast)}
          onDismiss={dismissAvalonFilesDone}
        />
      )}
    </View>
  );
}

// One function for every draw, so a redraw of the folder never restarts the toast's eight seconds.
const dismissAvalonFilesDone = () => appAtomRegistry.set(avalonFilesDoneAtom, null);

function AvalonFilesDisplayControls({
  view,
  sort,
  setView,
  setSort,
}: ReturnType<typeof useAvalonFilesDisplay>) {
  const m = useMessages();
  const current = m(AVALON_FILES.sortLabels[sort]);
  const grid = view === "grid";
  return (
    <View className="min-w-0 flex-row items-center pl-3 pr-2">
      <View className="min-w-0 flex-1 items-start">
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${m(AVALON_FILES.sortBy)}, ${current}`}
          title={m(AVALON_FILES.sortBy)}
          actions={AVALON_FILES_SORTS.map((id) => ({
            id,
            title: m(AVALON_FILES.sortLabels[id]),
            state: id === sort ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent: { event } }) => {
            const next = AVALON_FILES_SORTS.find((id) => id === event);
            if (next !== undefined) setSort(next);
          }}
        >
          <View className="min-h-[44px] min-w-[44px] flex-row items-center justify-center gap-1.5 px-2 android:min-h-[48px]">
            <Text textRole="footnote" className="shrink font-t3-medium text-foreground">
              {current}
            </Text>
            <SymbolView
              name="chevron.down"
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </View>
        </Menu>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={m(grid ? AVALON_FILES.listView : AVALON_FILES.gridView)}
        className="size-[44px] items-center justify-center active:opacity-60 android:size-[48px]"
        onPress={() => setView(grid ? "list" : "grid")}
      >
        <SymbolView
          name={grid ? "list.bullet" : "square.grid.2x2"}
          size={20}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}

/** One item: a tap opens it, ⋯ holds the rest; in Trash, Restore sits on the row. */
function AvalonFileRow(
  props: AvalonWorkTarget & {
    readonly grid: boolean;
    readonly showDate: boolean;
    readonly openOnly: boolean;
    readonly atRoot: boolean;
    readonly item: AvalonFileItem | "recent";
    readonly where: string | null;
    readonly names: Parameters<typeof avalonFileRow>[1];
    readonly now: Date;
    readonly canChange: boolean;
    readonly canLabel: boolean;
    readonly canPost: boolean;
    readonly busy: boolean;
    readonly onAct: (action: string) => void;
  },
) {
  const m = useMessages();
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const { item } = props;
  const row = item === "recent" ? null : avalonFileRow(item, props.names, props.now, m);
  const name = row?.name ?? m(AVALON_FILES.recent);
  const inTrash = item !== "recent" && item.trashed !== undefined;
  const mark = (
    <AvalonFileMark
      icon={row?.icon ?? "file"}
      size={props.grid ? "tile" : "row"}
      environmentId={props.environmentId}
      tile={item === "recent" || inTrash ? null : avalonFileTilePath(props.orgId, item)}
      {...(item === "recent" ? { symbol: "clock" as const } : {})}
    />
  );
  const restore =
    inTrash && props.canChange && !props.openOnly
      ? avalonFileActions(item).find((one) => one.action === "restore")
      : undefined;
  const meta =
    item === "recent" || row === null
      ? null
      : inTrash
        ? (row.trashed ?? "")
        : props.atRoot && item.kind === "folder" && item.changedBy._tag === "system"
          ? props.showDate
            ? row.when
            : null
          : props.atRoot && item.doc !== undefined
            ? row.changed
            : [row.kind, row.size, row.changed].filter((one) => one !== "").join(" · ");
  const actions =
    item === "recent" || inTrash || props.openOnly
      ? []
      : avalonFileMenuActions(
          item,
          {
            change: props.canChange,
            label: props.canLabel,
            post: props.canPost,
            busy: props.busy,
          },
          m,
        );
  const onMenuAction = ({ nativeEvent: { event } }: { nativeEvent: { event: string } }) => {
    if (actions.some((one) => one.id === event && !one.attributes.disabled)) props.onAct(event);
  };
  // A file in Trash has no menu: its one button goes under its name.
  const under = stacks && restore !== undefined;
  const menu =
    actions.length === 0 ? null : (
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={avalonFileMoreLabel(name, m)}
        title={name}
        actions={actions}
        onPressAction={onMenuAction}
      >
        <View className="size-[44px] items-center justify-center android:size-[48px]">
          <SymbolView
            name="ellipsis"
            size={17}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </View>
      </Menu>
    );
  const badges = (
    <>
      {row?.ownersOnly ? (
        <View className="shrink flex-row items-center gap-1">
          <SymbolView
            name="lock"
            size={11}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
            {m(AVALON_FILES.ownersOnly)}
          </Text>
        </View>
      ) : null}
      {row?.untrusted ? (
        <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
          {m(AVALON_FILES.fromOutside)}
        </Text>
      ) : null}
    </>
  );
  const label = [
    row?.accessibilityLabel ?? name,
    row?.ownersOnly && m(AVALON_FILES.ownersOnly),
    row?.untrusted && m(AVALON_FILES.fromOutside),
  ]
    .filter(Boolean)
    .join(", ");
  const open = () => {
    if (!props.busy) props.onAct("open");
  };
  const opener = {
    accessibilityRole: "button" as const,
    accessibilityLabel: label,
    accessibilityActions: props.busy ? [] : [{ name: "activate", label: m(AVALON_FILES.open) }],
    accessibilityState: { disabled: props.busy },
    disabled: props.busy,
    onAccessibilityAction: open,
    onPress: open,
  };
  if (props.grid) {
    const tile = (
      <Pressable {...opener} className="grow items-center gap-1.5 px-2 py-3.5 active:opacity-60">
        {mark}
        <Text
          textRole="footnote"
          numberOfLines={avalonLines(3, grows)}
          className="text-center text-foreground"
        >
          {name}
        </Text>
        {props.showDate && row?.when ? (
          <Text textRole="caption" className="text-center text-foreground-muted">
            {row.when}
          </Text>
        ) : null}
        {badges}
      </Pressable>
    );
    return (
      <View className="min-w-0 flex-1">
        {actions.length > 0 ? (
          <Menu shouldOpenOnLongPress title={name} actions={actions} onPressAction={onMenuAction}>
            {tile}
          </Menu>
        ) : (
          tile
        )}
        {actions.length === 0 ? null : (
          <View className="absolute top-1 right-0.5">
            <Menu
              accessible
              accessibilityRole="button"
              accessibilityLabel={avalonFileMoreLabel(name, m)}
              title={name}
              actions={actions}
              onPressAction={onMenuAction}
            >
              <View className="h-8 w-7 items-center justify-center">
                <View style={{ transform: [{ rotate: "90deg" }] }}>
                  <SymbolView
                    name="ellipsis"
                    size={15}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </View>
              </View>
            </Menu>
          </View>
        )}
      </View>
    );
  }
  const nameLines = avalonLines(1, grows);
  const body = (
    <>
      {mark}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
          <Text
            textRole="body"
            numberOfLines={nameLines}
            ellipsizeMode={nameLines === 1 ? "middle" : "tail"}
            className="min-w-0 shrink text-foreground"
          >
            {name}
          </Text>
          {badges}
        </View>
        {props.where === null ? null : (
          <Text
            textRole="footnote"
            numberOfLines={avalonLines(1, grows)}
            className="text-foreground-muted"
          >
            {props.where}
          </Text>
        )}
        {meta === null ? null : (
          <Text
            textRole="footnote"
            numberOfLines={avalonLines(2, grows)}
            className="text-foreground-muted"
          >
            {meta}
          </Text>
        )}
      </View>
    </>
  );
  return (
    <>
      <View className={cn("pr-2 pl-5", under ? "pb-3" : "flex-row items-center gap-1")}>
        {inTrash ? (
          <View
            accessible
            accessibilityLabel={row?.accessibilityLabel ?? name}
            className={cn("flex-row items-center gap-3 py-3", !under && "min-w-0 flex-1")}
          >
            {body}
          </View>
        ) : (
          <Pressable
            {...opener}
            className="min-h-[48px] min-w-0 flex-1 flex-row items-center gap-3 py-3 active:opacity-60"
          >
            {body}
          </Pressable>
        )}
        {restore === undefined ? null : (
          <View className="pr-3">
            <Button
              tone="secondary"
              size="compact"
              label={m(AVALON_FILES.restore)}
              accessibilityLabel={`${m(AVALON_FILES.restore)} ${name}`}
              disabled={restore.off !== null}
              onPress={() => props.onAct("restore")}
            />
          </View>
        )}
        {menu}
      </View>
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

const WAY_ICON: Record<AvalonWhatWeSellWay, "arrow.right" | "doc.text" | "bubble.left"> = {
  website: "arrow.right",
  brochure: "doc.text",
  talk: "bubble.left",
};

/** The starter sits where the finished document will go. */
function AvalonWhatWeSellEmpty(props: {
  readonly grid: boolean;
  readonly agent: string;
  readonly start: (draft: string) => Promise<boolean>;
}) {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ways = avalonWhatWeSellWays(props.agent);
  const start = async (id: string) => {
    const way = ways.find((one) => one.way === id);
    if (way === undefined || busy) return;
    setBusy(true);
    setFailed(false);
    const started = await props.start(way.draft);
    setBusy(false);
    setFailed(!started);
  };
  return (
    <View>
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${m(AVALON_FILES.whatWeSell)}, ${m(AVALON_FILES.whatWeSellUnwritten)}`}
        title={AVALON_WHAT_WE_SELL.empty.title}
        actions={ways.map((way) => ({
          id: way.way,
          title: way.label,
          image: WAY_ICON[way.way],
          attributes: { disabled: busy },
        }))}
        onPressAction={({ nativeEvent: { event } }) => void start(event)}
      >
        <View
          className={
            props.grid
              ? "items-center gap-1 px-1.5 py-3"
              : "min-h-16 flex-row items-center gap-3 py-3 pr-4 pl-5"
          }
        >
          <SymbolView
            name="doc.text"
            size={props.grid ? 56 : 20}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <View className={props.grid ? "items-center gap-1" : "min-w-0 flex-1 gap-0.5"}>
            <Text
              textRole={props.grid ? "footnote" : "body"}
              className={props.grid ? "text-center" : "text-foreground"}
            >
              {m(AVALON_FILES.whatWeSell)}
            </Text>
            <Text
              textRole={props.grid ? "caption" : "footnote"}
              className={props.grid ? "text-center text-foreground-muted" : "text-foreground-muted"}
            >
              {busy ? m(AVALON_FILES.opening) : m(AVALON_FILES.whatWeSellUnwritten)}
            </Text>
          </View>
          {busy ? <AppActivityIndicator /> : null}
        </View>
      </Menu>
      {props.grid ? null : <View className="ml-5 h-px bg-border-subtle" />}
      {failed ? (
        <View className="px-4 pt-2">
          <Notice
            tone="danger"
            message={AVALON_WHAT_WE_SELL.startFailed}
            onDismiss={() => setFailed(false)}
          />
        </View>
      ) : null}
    </View>
  );
}
