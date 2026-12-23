import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  KIN_WHAT_WE_SELL,
  kinWhatWeSellWays,
  type KinWhatWeSellWay,
} from "@t3tools/client-runtime/kin/kinDocs";
import {
  KIN_FILES,
  KIN_FILES_SORTS,
  kinFileActions,
  kinFileOwnersOnlySwitch,
  kinFileMoreLabel,
  kinFileRow,
  kinFilesBrowse,
  kinFilesCrumbs,
  kinFilesEmptyTrashDetail,
  kinFilesEmptyTrashTitle,
  kinFilesRefusal,
  kinFilesTrail,
  kinFilesWhere,
  kinFilesWidenLabel,
  kinFilesWiderTitle,
  type KinFileIcon,
  type KinFilesOutcome,
} from "@t3tools/client-runtime/kin/kinFiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  KinFileId,
  KinOrgId,
  type KinFileItem,
  type KinFilePlanId,
  type KinFilesListInput,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { kinFilesAskAgain } from "./kinFilesAskAgain";
import { AppBar } from "./components/KinAppBar";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinUndoToast } from "./components/KinUndoToast";
import { KinFilesPath } from "./components/KinFilesPath";
import { KinLoading } from "./components/KinScreenState";
import { KinWorkRowSkeletons } from "./components/KinSkeletons";
import { KinWorkLoading, KinWorkStaleNotice } from "./components/KinWorkPieces";
import { kinLines, useKinTextGrows, useKinTimeStacks } from "./components/kinTextGrows";
import { kinFileMenuActions } from "./state/kinFilesMenu";
import {
  kinFiles,
  kinFilesDoneAtom,
  kinFilesPick,
  kinFilesReleaseUploads,
  kinFilesReportDone,
  kinFilesShare,
  kinFilesUploadDrafts,
  useKinFilesChanges,
  useKinFilesDisplay,
  useKinFilesSearch,
} from "./state/useKinFiles";
import { useKinHostAt } from "./state/useKinHost";
import { useKinRetry } from "./state/useKinReconnect";
import { useKinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";
import { useKinBottomInset } from "./components/KinScrollView";
import { useKinListPull } from "./components/useKinListPull";
import { kinTabBar, kinTabFoot, useKinTab } from "./components/KinTab";
import { useKinWhatWeSellStart } from "./state/useKinDocs";

const KinFileSendSheet = lazy(() =>
  import("./components/KinSendToChatSheet").then((mod) => ({ default: mod.KinFileSendSheet })),
);

export type KinFilesParams = {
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
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeFileId = Schema.decodeUnknownOption(KinFileId);

const ICON: Record<KinFileIcon, AppSymbolName> = {
  folder: "folder",
  doc: "doc.text",
  pdf: "doc.text",
  image: "photo",
  file: "doc",
};

const quiet = { reportFailure: false } as const;

/** The folder a Files page shows, or null for Trash, Recent and pages handing over to a file. */
function kinFilesRouteFolder(params: object | undefined): string | undefined | null {
  if (params === undefined) return undefined;
  const other = ["trash", "view", "file", "doc"].some(
    (key) => key in params && params[key as keyof typeof params] !== undefined,
  );
  if (other) return null;
  return "folder" in params && typeof params.folder === "string" ? params.folder : undefined;
}

/**
 * Files on the phone: one folder per page, so Back walks up; Trash is a page of its own. The top
 * folder is also the Files tab of the dock (`KinFilesPage` inside a `KinTabContext`).
 */
export function KinFilesScreen({ route }: StaticScreenProps<KinFilesParams>) {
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
        StackActions.replace("KinDoc", {
          environmentId,
          orgId,
          doc,
          ...(section === undefined ? {} : { section }),
        }),
      );
    else if (file !== undefined)
      navigation.dispatch(StackActions.replace("KinFile", { environmentId, orgId, file }));
  }, [doc, section, file, environmentId, orgId, navigation]);
  if (environmentId === null || orgId === null || (route.params.folder !== undefined && !folderId))
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={m(KIN_FILES.title)} onBack={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <Text textRole="body" className="p-5 text-foreground-muted">
            {m(KIN_FILES.loadFailed)}
          </Text>
        </ScreenContent>
      </View>
    );
  return (
    <KinFilesPage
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

export function KinFilesPage(
  props: KinWorkTarget & {
    readonly folderId: KinFileId | null;
    readonly trash: boolean;
    readonly recent?: boolean;
    /** The bar until the folder is read. */
    readonly known?: { readonly name: string; readonly above: ReadonlyArray<string> };
  },
) {
  const bottomInset = useKinBottomInset();
  const tab = useKinTab();
  const starter = useKinWhatWeSellStart(props);
  const { environmentId, orgId, trash } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const view = trash ? "trash" : props.recent ? "recent" : undefined;
  const recent = view === "recent";
  const input: KinFilesListInput =
    view !== undefined
      ? { orgId, view }
      : props.folderId === null
        ? { orgId }
        : { orgId, folderId: props.folderId };
  const listAtom = kinFiles.list({ environmentId, input });
  const result = useAtomValue(listAtom);
  // Recent spans many folders. A refused refresh must not keep their previous names on screen.
  const listed =
    recent && AsyncResult.isFailure(result) ? null : Option.getOrNull(AsyncResult.value(result));
  const { names } = useKinWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  const host = useKinHostAt(environmentId);
  const connected = host._tag === "host" && host.connected;
  const changes = useKinFilesChanges(props, m);
  const { canChange, canEmpty, canLabel, canPost } = changes;
  const found = useKinFilesSearch(props, m, { focused, viewer: names.me });
  const getFile = useAtomCommand(kinFiles.get, quiet);
  const done = useAtomValue(kinFilesDoneAtom);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState<KinFileItem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const scope = useRef(new AbortController());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the screen cancels its downloads
  useEffect(() => {
    if (scope.current.signal.aborted) scope.current = new AbortController();
    const current = scope.current;
    return () => current.abort();
  }, []);

  const folder = view === undefined ? (listed?.folder ?? null) : null;
  const display = useKinFilesDisplay();
  const { width } = useWindowDimensions();
  const columns = useKinTimeStacks() ? 1 : width >= 700 ? 3 : 2;
  const items =
    listed === null
      ? []
      : recent
        ? listed.items
        : kinFilesBrowse(listed.items, trash ? "nameAsc" : display.sort);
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
  const steps = listed === null || view !== undefined ? [] : kinFilesCrumbs(listed, m);
  const crumbs = steps.map((step) => step.name);
  // A read that failed keeps no name from the link: the page says only what the host confirmed.
  const known =
    view !== undefined || (AsyncResult.isFailure(result) && listed === null)
      ? undefined
      : props.known;
  const title =
    view !== undefined ? m(KIN_FILES[view]) : (crumbs.at(-1) ?? known?.name ?? m(KIN_FILES.title));
  const above = recent
    ? [m(KIN_FILES.top)]
    : listed === null
      ? (known?.above ?? [])
      : crumbs.slice(0, -1);
  const toast =
    focused && done !== null && done.environmentId === environmentId && done.orgId === orgId
      ? done
      : null;
  const [undoing, setUndoing] = useState<typeof toast>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Undo belongs to the folder it showed in: leaving it (Back, another folder, a sheet over it) ends it, so it never follows into another
  useEffect(() => {
    if (toast === null) return;
    return () => {
      if (appAtomRegistry.get(kinFilesDoneAtom) === toast)
        appAtomRegistry.set(kinFilesDoneAtom, null);
    };
  }, [toast]);

  const { retry, reconnecting } = useKinRetry(environmentId);
  const refresh = () =>
    retry(() => {
      appAtomRegistry.refresh(listAtom);
      if (searching) found.refresh();
    });
  const pull = useKinListPull(
    reconnecting || result.waiting || (searching && found.hits === null),
    refresh,
  );
  const report = (outcome: KinFilesOutcome) => setProblem(kinFilesReportDone(props, outcome));
  const push = (params: Omit<KinFilesParams, "environmentId" | "orgId">) => {
    setProblem(null);
    navigation.dispatch(
      StackActions.push("KinFiles", {
        environmentId: String(environmentId),
        orgId: String(orgId),
        ...params,
      }),
    );
  };

  const shareFile = async (item: KinFileItem) => {
    setProblem(null);
    setBusy(m(KIN_FILES.opening));
    const answer = await getFile({ environmentId, input: { orgId, id: item.id } });
    const opened = AsyncResult.isSuccess(answer) ? answer.value.open : undefined;
    if (opened === undefined) {
      setBusy(null);
      return setProblem(
        kinFilesRefusal(
          AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
          m(KIN_FILES.openFailed),
        ),
      );
    }
    const file = { name: opened.name, mimeType: opened.mimeType };
    const said = await kinFilesShare({
      environmentId,
      path: opened.url,
      file,
      signal: scope.current.signal,
    });
    setBusy(null);
    setProblem(said);
  };

  // A folder above is usually a page under this one: go back to it, as Back would, else open it.
  const openAbove = (index: number) => {
    const step = steps[index];
    if (step === undefined) return;
    const folder = step.top ? undefined : String(step.id);
    const routes = navigation.getState()?.routes ?? [];
    const at = routes.findLastIndex(
      (route, at) =>
        at < routes.length - 1 &&
        route.name === "KinFiles" &&
        kinFilesRouteFolder(route.params) === folder,
    );
    if (at >= 0) return navigation.dispatch(StackActions.pop(routes.length - 1 - at));
    push(step.top ? {} : { folder: step.id, name: step.name, above: crumbs.slice(0, index) });
  };

  // A doc or a file opens as a page over this folder, so Back returns here as it was left.
  // `path`: the names above the item, a search hit's own.
  const open = (item: KinFileItem, path: ReadonlyArray<string> = crumbs) => {
    if (item.kind === "folder") return push({ folder: item.id, name: item.name, above: path });
    setProblem(null);
    navigation.dispatch(
      item.doc === undefined
        ? StackActions.push("KinFile", {
            environmentId: String(environmentId),
            orgId: String(orgId),
            file: item.id,
            name: item.name,
          })
        : StackActions.push("KinDoc", {
            environmentId: String(environmentId),
            orgId: String(orgId),
            doc: item.doc.key,
          }),
    );
  };

  const add = async (from: "file" | "photo") => {
    if (folder === null || busy !== null) return;
    setProblem(null);
    const picked = await kinFilesPick(from);
    if (picked.error !== null) return setProblem(picked.error);
    if (picked.drafts.length === 0) return;
    setBusy(m(KIN_FILES.uploading));
    const sent = await kinFilesUploadDrafts(environmentId, picked.drafts);
    if (sent._tag === "failed") {
      setBusy(null);
      return setProblem(sent.text);
    }
    const outcome = await changes.upload(folder.id, sent.attachments, (names) =>
      kinFilesAskAgain(names, m),
    );
    setBusy(null);
    if (outcome === null) return kinFilesReleaseUploads(environmentId, sent.attachments);
    if (outcome._tag !== "done") await kinFilesReleaseUploads(environmentId, sent.attachments);
    report(outcome);
  };

  const act = async (action: string, item: KinFileItem, path?: ReadonlyArray<string>) => {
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
        return navigation.navigate("KinFileName", {
          ...base,
          parent: item.parentId ?? "",
          id: item.id,
          name: item.name,
          kind: item.kind,
        });
      case "move":
      case "copy":
        return navigation.navigate("KinFileMove", {
          ...base,
          mode: action,
          id: item.id,
          name: item.name,
          parent: item.parentId ?? "",
        });
      case "trash":
        return report(await changes.trash([item.id]));
      case "restore":
        return report(await changes.restore([item.id]));
      case "ownersOnly": {
        const sight = kinFileOwnersOnlySwitch(item, m);
        if (sight !== null && sight.off === null) return ownersOnly(item, !sight.checked);
      }
    }
  };

  // Sharing back with the team asks first when it would let people see it, as on the web.
  const ownersOnly = async (item: KinFileItem, on: boolean, plan?: KinFilePlanId) => {
    const outcome = await changes.ownersOnly(item, on, plan);
    if (outcome._tag !== "wider") return report(outcome);
    Dialog.alert(
      kinFilesWiderTitle(outcome.gains, m),
      outcome.text,
      [
        { text: m(KIN_FILES.cancel), style: "cancel" },
        {
          text: kinFilesWidenLabel(outcome.gains, m),
          onPress: () => void ownersOnly(item, on, outcome.planId),
        },
      ],
      { cancelable: true },
    );
  };

  const undo = async (change: NonNullable<typeof toast>, plan?: KinFilePlanId) => {
    const { batchId } = change;
    if (batchId === null || appAtomRegistry.get(kinFilesDoneAtom) !== change) return;
    setUndoing(change);
    const resume = () => setUndoing((held) => (held === change ? null : held));
    const outcome = await changes.undo(batchId, plan);
    if (appAtomRegistry.get(kinFilesDoneAtom) !== change) return resume();
    // Undo puts back what was: it widens or it doesn't happen, nothing to keep narrow. Its
    // toast stays while the question is up, so Cancel leaves Undo where it was.
    if (outcome._tag === "wider")
      return Dialog.alert(
        kinFilesWiderTitle(outcome.gains, m),
        outcome.text,
        [
          { text: m(KIN_FILES.cancel), style: "cancel", onPress: resume },
          {
            text: kinFilesWidenLabel(outcome.gains, m),
            onPress: () => void undo(change, outcome.planId),
          },
          // Android's Back is Cancel here; without this it does nothing at all.
        ],
        { cancelable: true, onDismiss: resume },
      );
    resume();
    appAtomRegistry.set(kinFilesDoneAtom, null);
    report(outcome);
  };

  const trashRevision = listed?.trashRevision;
  const emptyTrash = (revision: string) =>
    Dialog.confirm({
      title: kinFilesEmptyTrashTitle(items.length, m),
      message: kinFilesEmptyTrashDetail(
        items.map((item) => item.name),
        m,
      ),
      cancelText: m(KIN_FILES.cancel),
      confirmText: m(KIN_FILES.emptyTrashConfirm),
      destructive: true,
      onConfirm: () => void changes.emptyTrash(items.length, revision).then(report),
    });

  type Entry = {
    readonly key: string;
    readonly item: KinFileItem | "recent" | NonNullable<typeof sellsStarter>;
    readonly where?: string;
    readonly path?: ReadonlyArray<string>;
  };
  const entries: Entry[] = [];
  if (searching) {
    for (const hit of found.hits?.items ?? []) {
      entries.push({
        key: hit.item.id,
        item: hit.item,
        where: kinFilesWhere(hit.path, m),
        path: kinFilesCrumbs({ path: hit.path }, m).map((step) => step.name),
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
          <KinWhatWeSellEmpty {...item} grid={grid} />
        </View>
      );
    return (
      <KinFileRow
        key={key}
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
        busy={busy !== null}
        onAct={(action) =>
          item === "recent" ? push({ view: "recent" }) : void act(action, item, path)
        }
      />
    );
  };

  const failed = AsyncResult.isFailure(result) && listed === null;
  const empty =
    listed === null && !connected ? (
      <EmptyState
        variant="plain"
        title={m(KIN_FILES.offline.title)}
        detail={m(KIN_FILES.offline.detail)}
      />
    ) : failed ? (
      <KinLoadFailed
        title={m(trash ? KIN_FILES.trashLoadFailed : KIN_FILES.loadFailed)}
        cause={result.cause}
        onRetry={refresh}
        retrying={reconnecting}
      />
    ) : listed === null ? (
      <KinLoading
        label={m(KIN_FILES.loading)}
        onRetry={refresh}
        skeleton={<KinWorkRowSkeletons />}
      />
    ) : searching ? (
      found.hits === null ? (
        <KinWorkLoading label={m(KIN_FILES.searching)} />
      ) : (
        <Text textRole="body" className="px-1 py-6 text-foreground-muted">
          {found.hits.problem ?? m(KIN_FILES.searchNothing)}
        </Text>
      )
    ) : trash ? (
      <EmptyState
        variant="plain"
        title={m(KIN_FILES.emptyTrashView)}
        detail={m(KIN_FILES.emptyTrashViewDetail)}
      />
    ) : (
      <EmptyState
        variant="plain"
        title={m(KIN_FILES.emptyFolder)}
        detail={canAdd ? m(KIN_FILES.emptyFolderPhone) : m(KIN_FILES.emptyFolderReadOnly)}
        action={
          canAdd && folder !== null ? (
            <View className="flex-row flex-wrap justify-center gap-2">
              <Button
                tone="primary"
                label={m(KIN_FILES.addFile)}
                onPress={() => void add("file")}
              />
              <Button
                tone="secondary"
                label={m(KIN_FILES.newFolder)}
                onPress={() =>
                  navigation.navigate("KinFileName", {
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
        subtitle={above.length === 0 ? null : kinFilesTrail(above)}
        refresh={{ accessibilityLabel: "Refresh", onPress: refresh }}
        actions={
          trash || (recent && (searching || entries.length === 0))
            ? []
            : recent
              ? [
                  {
                    accessibilityLabel: m(grid ? KIN_FILES.listView : KIN_FILES.gridView),
                    icon: grid ? "list.bullet" : "square.grid.2x2",
                    primary: true,
                    onPress: () => display.setView(grid ? "list" : "grid"),
                  },
                ]
              : [
                  {
                    accessibilityLabel: m(KIN_FILES.trash),
                    icon: "trash",
                    onPress: () => push({ trash: "1" }),
                  },
                ]
        }
        menus={
          canAdd
            ? [
                {
                  title: m(KIN_FILES.add),
                  icon: "plus",
                  primary: true,
                  items: [
                    {
                      id: "file",
                      title: m(KIN_FILES.addFile),
                      icon: "doc",
                      disabled: busy !== null,
                      onPress: () => void add("file"),
                    },
                    {
                      id: "photo",
                      title: m(KIN_FILES.addPhoto),
                      icon: "photo",
                      disabled: busy !== null,
                      onPress: () => void add("photo"),
                    },
                    {
                      id: "folder",
                      title: m(KIN_FILES.newFolder),
                      icon: "folder.badge.plus",
                      onPress: () =>
                        navigation.navigate("KinFileName", {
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
          : kinTabBar(atTop ? tab : null, {
              onBack: () => navigation.goBack(),
              search: {
                value: found.query,
                onChangeText: found.setQuery,
                placeholder: m(KIN_FILES.search),
                closeAccessibilityLabel: "Close search",
                clearAccessibilityLabel: "Clear search",
                compactToolbar: false,
                placement: "top",
              },
            }))}
      />
      <ScreenContent surface="screen">
        <LegendList<(typeof rows)[number]>
          renderScrollComponent={NativeScrollView}
          {...pull}
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingBottom:
              atTop && tab !== null ? kinTabFoot(tab.bottomClearance) : 96 + bottomInset,
          }}
          data={rows}
          keyExtractor={(row) => row.key}
          getItemType={(row) => ("tiles" in row ? "grid" : "item")}
          extraData={[
            names,
            canChange,
            canLabel,
            canPost,
            busy,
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
                  <KinWorkStaleNotice environmentId={environmentId} onRetry={refresh} />
                </View>
              )}
              {problem === null ? null : (
                <View className="px-4">
                  <Notice tone="danger" message={problem} onDismiss={() => setProblem(null)} />
                </View>
              )}
              {busy === null ? null : (
                <View
                  className="flex-row items-center gap-2 px-5"
                  accessible
                  accessibilityRole="progressbar"
                  accessibilityLabel={busy}
                >
                  <AppActivityIndicator />
                  <Text textRole="footnote" className="text-foreground-muted">
                    {busy}
                  </Text>
                </View>
              )}
              {view !== undefined || searching || crumbs.length < 2 ? null : (
                <KinFilesPath names={crumbs} onOpen={openAbove} />
              )}
              {view !== undefined || searching || entries.length === 0 ? null : (
                <KinFilesDisplayControls {...display} />
              )}
              {trash && items.length > 0 ? (
                <View className="gap-2 px-5">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {m(KIN_FILES.trashKept)}
                  </Text>
                  {canEmpty && trashRevision !== undefined ? (
                    <View className="items-start">
                      <Button
                        tone="danger"
                        size="compact"
                        label={m(KIN_FILES.emptyTrash)}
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
              renderEntry(row)
            )
          }
        />
      </ScreenContent>
      {sending === null ? null : (
        <Suspense fallback={null}>
          <KinFileSendSheet
            environmentId={environmentId}
            orgId={orgId}
            item={sending}
            onClose={() => setSending(null)}
          />
        </Suspense>
      )}
      {toast === null ? null : (
        <KinUndoToast
          key={toast.at}
          paused={undoing === toast}
          text={toast.text}
          bottom={atTop && tab !== null ? tab.bottomClearance : insets.bottom + 8}
          onUndo={toast.batchId === null || undoing === toast ? null : () => void undo(toast)}
          onDismiss={dismissKinFilesDone}
        />
      )}
    </View>
  );
}

// One function for every draw, so a redraw of the folder never restarts the toast's eight seconds.
const dismissKinFilesDone = () => appAtomRegistry.set(kinFilesDoneAtom, null);

function KinFilesDisplayControls({
  view,
  sort,
  setView,
  setSort,
}: ReturnType<typeof useKinFilesDisplay>) {
  const m = useMessages();
  const current = m(KIN_FILES.sortLabels[sort]);
  const grid = view === "grid";
  return (
    <View className="min-w-0 flex-row items-center pl-3 pr-2">
      <View className="min-w-0 flex-1 items-start">
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${m(KIN_FILES.sortBy)}, ${current}`}
          title={m(KIN_FILES.sortBy)}
          actions={KIN_FILES_SORTS.map((id) => ({
            id,
            title: m(KIN_FILES.sortLabels[id]),
            state: id === sort ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent: { event } }) => {
            const next = KIN_FILES_SORTS.find((id) => id === event);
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
        accessibilityLabel={m(grid ? KIN_FILES.listView : KIN_FILES.gridView)}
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
function KinFileRow(props: {
  readonly grid: boolean;
  readonly showDate: boolean;
  readonly openOnly: boolean;
  readonly atRoot: boolean;
  readonly item: KinFileItem | "recent";
  readonly where: string | null;
  readonly names: Parameters<typeof kinFileRow>[1];
  readonly now: Date;
  readonly canChange: boolean;
  readonly canLabel: boolean;
  readonly canPost: boolean;
  readonly busy: boolean;
  readonly onAct: (action: string) => void;
}) {
  const m = useMessages();
  const grows = useKinTextGrows();
  const { item } = props;
  const row = item === "recent" ? null : kinFileRow(item, props.names, props.now, m);
  const icon = row?.icon ?? "folder";
  const name = row?.name ?? m(KIN_FILES.recent);
  const inTrash = item !== "recent" && item.trashed !== undefined;
  const restore =
    inTrash && props.canChange && !props.openOnly
      ? kinFileActions(item).find((one) => one.action === "restore")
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
      : kinFileMenuActions(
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
  const menu =
    actions.length === 0 ? null : (
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={kinFileMoreLabel(name, m)}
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
            {m(KIN_FILES.ownersOnly)}
          </Text>
        </View>
      ) : null}
      {row?.untrusted ? (
        <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
          {m(KIN_FILES.fromOutside)}
        </Text>
      ) : null}
    </>
  );
  const label = [
    row?.accessibilityLabel ?? name,
    row?.ownersOnly && m(KIN_FILES.ownersOnly),
    row?.untrusted && m(KIN_FILES.fromOutside),
  ]
    .filter(Boolean)
    .join(", ");
  const open = () => {
    if (!props.busy) props.onAct("open");
  };
  const opener = {
    accessibilityRole: "button" as const,
    accessibilityLabel: label,
    accessibilityActions: props.busy ? [] : [{ name: "activate", label: m(KIN_FILES.open) }],
    accessibilityState: { disabled: props.busy },
    disabled: props.busy,
    onAccessibilityAction: open,
    onPress: open,
  };
  if (props.grid) {
    const tile = (
      <Pressable {...opener} className="grow items-center gap-1.5 px-2 py-3.5 active:opacity-60">
        <SymbolView
          name={item === "recent" ? "clock" : icon === "folder" ? "folder.fill" : ICON[icon]}
          size={56}
          tintColorClassName={icon === "folder" ? "accent-primary-text" : "accent-icon-muted"}
          type="monochrome"
        />
        <Text
          textRole="footnote"
          numberOfLines={kinLines(3, grows)}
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
              accessibilityLabel={kinFileMoreLabel(name, m)}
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
  const nameLines = kinLines(1, grows);
  const body = (
    <>
      <SymbolView
        name={item === "recent" ? "clock" : ICON[icon]}
        size={20}
        tintColorClassName={icon === "folder" ? "accent-icon" : "accent-icon-muted"}
        type="monochrome"
      />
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
            numberOfLines={kinLines(1, grows)}
            className="text-foreground-muted"
          >
            {props.where}
          </Text>
        )}
        {meta === null ? null : (
          <Text
            textRole="footnote"
            numberOfLines={kinLines(2, grows)}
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
      <View className="flex-row items-center gap-1 pr-2 pl-5">
        {inTrash ? (
          <View
            accessible
            accessibilityLabel={row?.accessibilityLabel ?? name}
            className="min-w-0 flex-1 flex-row items-center gap-3 py-3"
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
              label={m(KIN_FILES.restore)}
              accessibilityLabel={`${m(KIN_FILES.restore)} ${name}`}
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

const WAY_ICON: Record<KinWhatWeSellWay, "arrow.right" | "doc.text" | "bubble.left"> = {
  website: "arrow.right",
  brochure: "doc.text",
  talk: "bubble.left",
};

/** The starter sits where the finished document will go. */
function KinWhatWeSellEmpty(props: {
  readonly grid: boolean;
  readonly agent: string;
  readonly start: (draft: string) => Promise<boolean>;
}) {
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ways = kinWhatWeSellWays(props.agent);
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
        accessibilityLabel={`${m(KIN_FILES.whatWeSell)}, ${m(KIN_FILES.whatWeSellUnwritten)}`}
        title={KIN_WHAT_WE_SELL.empty.title}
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
              {m(KIN_FILES.whatWeSell)}
            </Text>
            <Text
              textRole={props.grid ? "caption" : "footnote"}
              className={props.grid ? "text-center text-foreground-muted" : "text-foreground-muted"}
            >
              {busy ? m(KIN_FILES.opening) : m(KIN_FILES.whatWeSellUnwritten)}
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
            message={KIN_WHAT_WE_SELL.startFailed}
            onDismiss={() => setFailed(false)}
          />
        </View>
      ) : null}
    </View>
  );
}
