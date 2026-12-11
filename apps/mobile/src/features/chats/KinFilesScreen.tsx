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
  kinFileActions,
  kinFileMoreLabel,
  kinFileRow,
  kinFilesCrumbs,
  kinFilesEmptyTrashDetail,
  kinFilesEmptyTrashTitle,
  kinFilesRefusal,
  kinFilesSorted,
  kinFilesTrail,
  kinFilesUploadRefused,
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
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type KinFileItem,
  type KinFilePlanId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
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
import { KinFilesUndoToast } from "./components/KinFilesUndoToast";
import { KinLoading } from "./components/KinScreenState";
import { KinWorkRowSkeletons } from "./components/KinSkeletons";
import { KinWorkLoading, KinWorkStaleNotice } from "./components/KinWorkPieces";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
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
  useKinFilesSearch,
} from "./state/useKinFiles";
import { useKinHostAt } from "./state/useKinHost";
import { useKinRetry } from "./state/useKinReconnect";
import { useKinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";
import { useKinBottomInset } from "./components/KinScrollView";
import { kinTabActions, kinTabBar, kinTabFoot, useKinTab } from "./components/KinTab";
import { useKinWhatWeSellStart } from "./state/useKinDocs";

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
  const input = trash
    ? { orgId, view: "trash" as const }
    : props.folderId === null
      ? { orgId }
      : { orgId, folderId: props.folderId };
  const listAtom = kinFiles.list({ environmentId, input });
  const result = useAtomValue(listAtom);
  const listed = Option.getOrNull(AsyncResult.value(result));
  const { names } = useKinWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  const host = useKinHostAt(environmentId);
  const connected = host._tag === "host" && host.connected;
  const changes = useKinFilesChanges(props, m);
  const { canChange, canEmpty } = changes;
  const found = useKinFilesSearch(props, m);
  const getFile = useAtomCommand(kinFiles.get, quiet);
  const done = useAtomValue(kinFilesDoneAtom);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const scope = useRef(new AbortController());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the screen cancels its downloads
  useEffect(() => {
    if (scope.current.signal.aborted) scope.current = new AbortController();
    const current = scope.current;
    return () => current.abort();
  }, []);

  const folder = listed?.folder ?? null;
  // What we sell leads the company's own folder, as it did Docs.
  const items =
    listed === null
      ? []
      : [...kinFilesSorted(listed.items)].sort(
          (a, b) => Number(b.doc?.whatWeSell === true) - Number(a.doc?.whatWeSell === true),
        );
  const sellsStarter =
    !trash &&
    folder?.role === "company" &&
    starter !== null &&
    !items.some((item) => item.doc?.whatWeSell === true)
      ? starter
      : null;
  const searching = !trash && found.searching;
  const canAdd = canChange && !trash && folder !== null;
  const crumbs = listed === null || trash ? [] : kinFilesCrumbs(listed, m).map((step) => step.name);
  // A read that failed keeps no name from the link: the page says only what the host confirmed.
  const known =
    trash || (AsyncResult.isFailure(result) && listed === null) ? undefined : props.known;
  const title = trash ? m(KIN_FILES.trash) : (crumbs.at(-1) ?? known?.name ?? m(KIN_FILES.title));
  const above = listed === null ? (known?.above ?? []) : crumbs.slice(0, -1);
  const toast =
    focused && done !== null && done.environmentId === environmentId && done.orgId === orgId
      ? done
      : null;
  const shownAt = toast?.at ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Undo belongs to the folder it showed in: leaving it (Back, another folder, a sheet over it) ends it, so it never follows into another
  useEffect(() => {
    if (shownAt === null) return;
    return () => {
      if (appAtomRegistry.get(kinFilesDoneAtom)?.at === shownAt)
        appAtomRegistry.set(kinFilesDoneAtom, null);
    };
  }, [shownAt]);

  const { retry, reconnecting } = useKinRetry(environmentId);
  const refresh = () => retry(() => appAtomRegistry.refresh(listAtom));
  const report = (outcome: KinFilesOutcome) => setProblem(kinFilesReportDone(props, outcome));
  const push = (params: Omit<KinFilesParams, "environmentId" | "orgId">) => {
    found.clear();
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

  // A doc or a file opens as a page over this folder, so Back returns here as it was left.
  // `path`: the names above the item, a search hit's own.
  const open = (item: KinFileItem, path: ReadonlyArray<string> = crumbs) => {
    if (item.kind === "folder") return push({ folder: item.id, name: item.name, above: path });
    found.clear();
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
    if (picked.error !== null) setProblem(picked.error);
    if (picked.drafts.length === 0) return;
    const local = kinFilesUploadRefused(
      picked.drafts.map((draft) => ({ name: draft.name, size: draft.sizeBytes })),
      m,
    );
    if (local !== null) return setProblem(local);
    setBusy(m(KIN_FILES.uploading));
    const drafts = picked.drafts.slice(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS);
    const sent = await kinFilesUploadDrafts(environmentId, drafts);
    if (sent._tag === "failed") {
      setBusy(null);
      return setProblem(sent.text);
    }
    const outcome = await changes.upload(folder.id, sent.attachments);
    setBusy(null);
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
    }
  };

  const undo = async (change: { readonly batchId: string | null }, plan?: KinFilePlanId) => {
    const { batchId } = change;
    if (batchId === null) return appAtomRegistry.set(kinFilesDoneAtom, null);
    const outcome = await changes.undo(batchId, plan);
    // Undo puts back what was: it widens or it doesn't happen, nothing to keep narrow. Its
    // toast stays while the question is up, so Cancel leaves Undo where it was.
    if (outcome._tag !== "wider") appAtomRegistry.set(kinFilesDoneAtom, null);
    if (outcome._tag === "wider")
      return Dialog.alert(
        kinFilesWiderTitle(outcome.gains, m),
        outcome.text,
        [
          { text: m(KIN_FILES.cancel), style: "cancel" },
          {
            text: kinFilesWidenLabel(outcome.gains, m),
            onPress: () => void undo(change, outcome.planId),
          },
          // Android's Back is Cancel here; without this it does nothing at all.
        ],
        { cancelable: true },
      );
    report(outcome);
  };

  const emptyTrash = () =>
    Dialog.confirm({
      title: kinFilesEmptyTrashTitle(items.length, m),
      message: kinFilesEmptyTrashDetail(
        items.map((item) => item.name),
        m,
      ),
      cancelText: m(KIN_FILES.cancel),
      confirmText: m(KIN_FILES.emptyTrashConfirm),
      destructive: true,
      onConfirm: () => void changes.emptyTrash(items.length).then(report),
    });

  const rows: ReadonlyArray<{
    readonly item: KinFileItem;
    readonly where: string | null;
    readonly path?: ReadonlyArray<string>;
  }> = searching
    ? (found.hits?.items ?? []).map((hit) => ({
        item: hit.item,
        where: kinFilesWhere(hit.path, m),
        path: kinFilesCrumbs({ path: hit.path }, m).map((step) => step.name),
      }))
    : items.map((item) => ({ item, where: null }));

  const failed = AsyncResult.isFailure(result) && listed === null;
  const atTop = props.folderId === null && !trash;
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
        actions={kinTabActions(
          atTop ? tab : null,
          trash
            ? []
            : [
                {
                  accessibilityLabel: m(KIN_FILES.trash),
                  icon: "trash",
                  onPress: () => push({ trash: "1" }),
                },
              ],
        )}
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
        {...(trash
          ? { onBack: () => navigation.goBack() }
          : kinTabBar(atTop ? tab : null, {
              onBack: () => navigation.goBack(),
              // Under the title at every level, so search and + stay put and nothing covers the last row.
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
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingBottom:
              atTop && tab !== null ? kinTabFoot(tab.bottomClearance) : 96 + bottomInset,
          }}
          data={rows}
          keyExtractor={(row) => row.item.id}
          extraData={[names, canChange, busy, now.getTime()]}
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
              {sellsStarter === null || searching ? null : (
                <KinWhatWeSellEmpty agent={sellsStarter.agent} start={sellsStarter.start} />
              )}
              {trash && items.length > 0 ? (
                <View className="gap-2 px-5">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {m(KIN_FILES.trashKept)}
                  </Text>
                  {canEmpty ? (
                    <View className="items-start">
                      <Button
                        tone="danger"
                        size="compact"
                        label={m(KIN_FILES.emptyTrash)}
                        onPress={emptyTrash}
                      />
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={<View className="px-4 pt-4">{empty}</View>}
          renderItem={({ item: row }) => (
            <KinFileRow
              item={row.item}
              where={row.where}
              names={names}
              now={now}
              canChange={canChange}
              busy={busy !== null}
              onAct={(action) => void act(action, row.item, row.path)}
            />
          )}
        />
      </ScreenContent>
      {toast === null ? null : (
        <KinFilesUndoToast
          key={toast.at}
          text={toast.text}
          bottom={atTop && tab !== null ? tab.bottomClearance : insets.bottom + 8}
          onUndo={toast.batchId === null ? null : () => void undo(toast)}
          onDismiss={dismissKinFilesDone}
        />
      )}
    </View>
  );
}

// One function for every draw, so a redraw of the folder never restarts the toast's eight seconds.
const dismissKinFilesDone = () => appAtomRegistry.set(kinFilesDoneAtom, null);

/** One item: a tap opens it, ⋯ holds the rest; in Trash, Restore sits on the row. */
function KinFileRow(props: {
  readonly item: KinFileItem;
  readonly where: string | null;
  readonly names: Parameters<typeof kinFileRow>[1];
  readonly now: Date;
  readonly canChange: boolean;
  readonly busy: boolean;
  readonly onAct: (action: string) => void;
}) {
  const m = useMessages();
  const grows = useKinTextGrows();
  const { item } = props;
  const row = kinFileRow(item, props.names, props.now, m);
  const inTrash = item.trashed !== undefined;
  const restore = props.canChange
    ? kinFileActions(item).find((one) => one.action === "restore")
    : undefined;
  const meta = inTrash
    ? (row.trashed ?? "")
    : [row.kind, row.size, row.changed].filter((one) => one !== "").join(" · ");
  const nameLines = kinLines(1, grows);
  const body = (
    <>
      <SymbolView
        name={ICON[row.icon]}
        size={20}
        tintColorClassName={row.icon === "folder" ? "accent-icon" : "accent-icon-muted"}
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
            {row.name}
          </Text>
          {row.ownersOnly ? (
            <View className="flex-row items-center gap-1">
              <SymbolView
                name="lock"
                size={11}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {m(KIN_FILES.ownersOnly)}
              </Text>
            </View>
          ) : null}
          {row.untrusted ? (
            <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
              {m(KIN_FILES.fromOutside)}
            </Text>
          ) : null}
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
        <Text
          textRole="footnote"
          numberOfLines={kinLines(2, grows)}
          className="text-foreground-muted"
        >
          {meta}
        </Text>
      </View>
    </>
  );
  return (
    <>
      <View className="min-h-16 flex-row items-center gap-1 pr-2 pl-5">
        {inTrash ? (
          <View
            accessible
            accessibilityLabel={row.accessibilityLabel}
            className="min-w-0 flex-1 flex-row items-center gap-3 py-3"
          >
            {body}
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={row.accessibilityLabel}
            onPress={() => props.onAct("open")}
            className="min-w-0 flex-1 flex-row items-center gap-3 py-3 active:opacity-60"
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
              accessibilityLabel={`${m(KIN_FILES.restore)} ${item.name}`}
              disabled={restore.off !== null}
              onPress={() => props.onAct("restore")}
            />
          </View>
        )}
        {inTrash ? null : (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={kinFileMoreLabel(item.name, m)}
            title={item.name}
            actions={kinFileMenuActions(item, { change: props.canChange, busy: props.busy }, m)}
            onPressAction={({ nativeEvent: { event } }) => props.onAct(event)}
          >
            <View className="size-11 items-center justify-center">
              <SymbolView
                name="ellipsis"
                size={17}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </View>
          </Menu>
        )}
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

/**
 * No What we sell yet: one row where it will sit, whose menu holds the three ways in, each starting
 * it and opening the sales agent's chat. A row, not a card, so the folder's files stay in view.
 */
function KinWhatWeSellEmpty(props: {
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
        <View className="min-h-16 flex-row items-center gap-3 py-3 pr-4 pl-5">
          <SymbolView
            name="doc.text"
            size={20}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text textRole="body" className="text-foreground">
              {m(KIN_FILES.whatWeSell)}
            </Text>
            <Text textRole="footnote" className="text-foreground-muted">
              {busy ? m(KIN_FILES.opening) : m(KIN_FILES.whatWeSellUnwritten)}
            </Text>
          </View>
          {busy ? <AppActivityIndicator /> : null}
        </View>
      </Menu>
      <View className="ml-5 h-px bg-border-subtle" />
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
