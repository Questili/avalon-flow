import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_FILES,
  AVALON_FILES_MAX_BYTES,
  avalonFilesClashText,
  avalonFilesNameTaken,
  avalonFilesPickerProblem,
  avalonFilesPutLabel,
  avalonFilesSorted,
  avalonFilesStemEnd,
  avalonFilesWidenLabel,
  avalonFilesWiderTitle,
  type AvalonFilesOutcome,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { AvalonFileId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonFileItem,
  AvalonFilePlanId,
  AvalonFileStep,
  AvalonFilesWhenWider,
} from "@t3tools/contracts/avalonFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import { Platform, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { avalonFilesAskAgain } from "./avalonFilesAskAgain";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { avalonRowsMove } from "./components/avalonRowMotion";
import {
  AvalonWorkFieldBox,
  AvalonWorkLoading,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import {
  AVALON_SHARED_FILE,
  avalonSharedCopies,
  type AvalonSharedBatch,
} from "./state/avalonSharedFile";
import { useAvalonSharedFileExit } from "./state/avalonSharedFileCopy";
import {
  avalonFiles,
  avalonFilesReleaseUploads,
  avalonFilesReportDone,
  avalonFilesUploadDrafts,
  useAvalonFilesChanges,
} from "./state/useAvalonFiles";
import { useAvalonRetry } from "./state/useAvalonReconnect";
import type { AvalonWorkTarget } from "./state/useAvalonWork";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";

async function sharedFileDrafts(batch: AvalonSharedBatch) {
  // Loaded when saving: the copy needs the device's file system, which Files' other sheets don't.
  const { createComposerFileAttachment, removePersistedComposerAttachmentFile } =
    await import("../../lib/composerImages");
  return avalonSharedCopies(
    batch.files,
    (file) =>
      createComposerFileAttachment({
        ...file,
        sizeBytes: null,
        maxBytes: AVALON_FILES_MAX_BYTES,
      }),
    (draft) => removePersistedComposerAttachmentFile(draft.fileUri),
  );
}

export type AvalonFileNameParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The folder it is in, or is made in. */
  readonly parent: string;
  /** Set to rename this item; unset makes a folder. */
  readonly id?: string;
  readonly name?: string;
  readonly kind?: "folder" | "file";
};

export type AvalonFileMoveParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** `save` puts a file shared into Avalon from another app (`batch`) in the folder picked. */
  readonly mode: "move" | "copy" | "save";
  /** The item moved or copied; empty when saving. */
  readonly id: string;
  readonly name: string;
  /** Where it is now, and where the picker starts; empty at the top. */
  readonly parent: string;
  readonly batch?: AvalonSharedBatch;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeFileId = Schema.decodeUnknownOption(AvalonFileId);

const targetOf = (params: { readonly environmentId: string; readonly orgId: string }) => {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
};

/** A change made in a sheet: its Undo shows on the list once the sheet closes. */
function settleInSheet(target: AvalonWorkTarget, outcome: AvalonFilesOutcome, close: () => void) {
  const refused = avalonFilesReportDone(target, outcome);
  if (refused === null) close();
  return refused;
}

function SheetFrame(props: {
  readonly title: string;
  readonly onClose: () => void;
  readonly confirm?: React.ComponentProps<typeof AppBar>["confirm"];
  readonly children: React.ReactNode;
  /** Held under the list, so it stays in reach however long the list is. */
  readonly footer?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        onClose={props.onClose}
        {...(props.confirm === undefined ? {} : { confirm: props.confirm })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
      {props.footer === undefined ? null : (
        <View className="px-4 pt-2" style={{ paddingBottom: insets.bottom + 12 }}>
          {props.footer}
        </View>
      )}
    </View>
  );
}

/** New folder, or Rename: one name, with the host's refusal under it. */
export function AvalonFileNameScreen({ route }: StaticScreenProps<AvalonFileNameParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  const parent = Option.getOrNull(decodeFileId(route.params.parent));
  const id = route.params.id === undefined ? null : Option.getOrNull(decodeFileId(route.params.id));
  if (target === null || parent === null || (route.params.id !== undefined && id === null))
    return (
      <SheetFrame title={m(AVALON_FILES.title)} onClose={() => navigation.goBack()}>
        <Text textRole="body" className="px-1 text-foreground-muted">
          {m(AVALON_FILES.changeFailed)}
        </Text>
      </SheetFrame>
    );
  return (
    <AvalonFileNameForm
      {...target}
      parent={parent}
      renaming={
        id === null
          ? null
          : { id, name: route.params.name ?? "", kind: route.params.kind ?? "file" }
      }
    />
  );
}

function AvalonFileNameForm(
  props: AvalonWorkTarget & {
    readonly parent: AvalonFileId;
    readonly renaming: {
      readonly id: AvalonFileId;
      readonly name: string;
      readonly kind: "folder" | "file";
    } | null;
  },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { renaming } = props;
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const changes = useAvalonFilesChanges(target, m);
  const siblings = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        avalonFiles.list({
          environmentId: props.environmentId,
          input: { orgId: props.orgId, folderId: props.parent },
        }),
      ),
    ),
  );
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const selected = useRef(false);
  const [name, setName] = useState(renaming?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const trimmed = name.trim();
  const leave = useAvalonAskBeforeDiscard(trimmed !== (renaming?.name ?? ""), undefined, busy);
  const close = () => navigation.goBack();
  const closeSaved = () => {
    leave();
    close();
  };
  const save = async () => {
    if (busy || trimmed === "") return;
    if (renaming !== null && trimmed === renaming.name) return close();
    const clash = avalonFilesNameTaken(siblings?.items ?? [], trimmed, renaming?.id ?? null, m);
    if (clash !== null) return setProblem(clash);
    setBusy(true);
    const outcome =
      renaming === null
        ? await changes.makeFolder(props.parent, trimmed)
        : await changes.rename(renaming.id, trimmed);
    setBusy(false);
    setProblem(settleInSheet(target, outcome, closeSaved));
  };
  const label = renaming === null ? m(AVALON_FILES.newFolderName) : m(AVALON_FILES.name);
  return (
    <SheetFrame
      title={renaming === null ? m(AVALON_FILES.newFolder) : m(AVALON_FILES.renameTitle)}
      onClose={close}
      confirm={{
        label: renaming === null ? m(AVALON_FILES.make) : m(AVALON_FILES.renameSave),
        onPress: () => void save(),
        loading: busy,
        disabled: busy || trimmed === "",
      }}
    >
      <View className="gap-2">
        <ListSection>
          <AvalonWorkFieldBox label={label} input={field}>
            <TextInput
              ref={field}
              accessibilityLabel={label}
              value={name}
              editable={!busy}
              autoFocus
              autoCapitalize="sentences"
              autoCorrect={false}
              maxLength={255}
              returnKeyType="done"
              onFocus={() => {
                if (selected.current || renaming === null) return;
                selected.current = true;
                field.current?.setSelection(0, avalonFilesStemEnd(renaming.name, renaming.kind));
              }}
              onChangeText={(text) => {
                setName(text);
                setProblem(null);
              }}
              onSubmitEditing={() => void save()}
              textAlignVertical="center"
              placeholderTextColorClassName="accent-placeholder"
              className="min-h-8 font-sans text-base text-foreground"
            />
          </AvalonWorkFieldBox>
        </ListSection>
        {problem === null ? null : (
          <Text
            textRole="footnote"
            accessibilityLiveRegion="polite"
            className="px-4 text-danger-foreground"
          >
            {problem}
          </Text>
        )}
      </View>
    </SheetFrame>
  );
}

/** "Move to…" and "Make a copy": walk the folders, then put it here. */
export function AvalonFileMoveScreen({ route }: StaticScreenProps<AvalonFileMoveParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  const id = Option.getOrNull(decodeFileId(route.params.id));
  const parent =
    route.params.parent === "" ? null : Option.getOrNull(decodeFileId(route.params.parent));
  const { batch, mode } = route.params;
  if (target !== null && mode === "save" && batch !== undefined)
    return <SaveSharedFiles {...target} start={parent} batch={batch} />;
  if (target === null || id === null)
    return (
      <SheetFrame title={m(AVALON_FILES.pickerTitle)} onClose={() => navigation.goBack()}>
        <Text textRole="body" className="px-1 text-foreground-muted">
          {m(AVALON_FILES.changeFailed)}
        </Text>
      </SheetFrame>
    );
  return (
    <AvalonFilePicker
      {...target}
      copy={mode === "copy"}
      start={parent}
      moving={{ id, parentId: parent, name: route.params.name }}
    />
  );
}

function SaveSharedFiles(
  props: AvalonWorkTarget & {
    readonly start: AvalonFileId | null;
    readonly batch: AvalonSharedBatch;
  },
) {
  const exit = useAvalonSharedFileExit(props.batch, props);
  return (
    <AvalonFilePicker {...props} copy={false} moving={null} saving={{ ...props.batch, exit }} />
  );
}

function AvalonFilePicker(
  props: AvalonWorkTarget & {
    readonly copy: boolean;
    /** Where the picker opens. */
    readonly start: AvalonFileId | null;
    /** The item moved or copied; null when `saving`. */
    readonly moving: {
      readonly id: AvalonFileId;
      readonly parentId: AvalonFileId | null;
      readonly name: string;
    } | null;
    readonly saving?: AvalonSharedBatch & {
      readonly exit: ReturnType<typeof useAvalonSharedFileExit>;
    };
  },
) {
  const grows = useAvalonTextGrows();
  const navigation = useNavigation();
  const m = useMessages();
  const { copy, moving, saving } = props;
  const name = moving?.name ?? saving?.files.map((file) => file.name).join(", ") ?? "";
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const changes = useAvalonFilesChanges(target, m);
  const { retry, reconnecting } = useAvalonRetry(props.environmentId);
  // `above`: the folders over `at` as the last read knew them, top (null) first, so a folder that
  // won't open still has a way back up.
  const [{ at, above }, setPlace] = useState<{
    readonly at: AvalonFileId | null;
    readonly above: ReadonlyArray<AvalonFileId | null>;
  }>({ at: props.start, above: [] });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const listAtom = avalonFiles.list({
    environmentId: props.environmentId,
    input: at === null ? { orgId: props.orgId } : { orgId: props.orgId, folderId: at },
  });
  const result = useAtomValue(listAtom);
  const listed = AsyncResult.isSuccess(result) ? result.value : null;
  const here = listed?.folder ?? null;
  const folders = listed === null ? [] : listed.items.filter((item) => item.kind === "folder");
  const notHere =
    here === null || listed === null || moving === null
      ? null
      : avalonFilesPickerProblem([moving], { id: here.id, path: listed.path }, copy, m);
  const hereName = here === null ? "" : here.parentId === null ? m(AVALON_FILES.top) : here.name;
  const known = Option.getOrNull(AsyncResult.value(result));
  const over =
    known === null ? above : known.path.map((step, index) => (index === 0 ? null : step.id));
  /** The folder over this one: null the top, undefined when there is none or none is known. */
  const upId = over.at(-1);
  const close = () => navigation.goBack();
  const walk = (next: AvalonFileId | null, over: ReadonlyArray<AvalonFileId | null>) => {
    if (busy) return;
    setProblem(null);
    setPlace({ at: next, above: over });
  };
  const walkIn = (next: AvalonFileId) => walk(next, [...over, at]);

  const save = async (to: AvalonFileStep, batch: NonNullable<typeof saving>) => {
    setBusy(true);
    setProblem(null);
    try {
      const saved = await batch.exit.save(async () => {
        const drafts = await sharedFileDrafts(batch);
        const sent = await avalonFilesUploadDrafts(props.environmentId, drafts);
        if (sent._tag === "failed") {
          setProblem(sent.text);
          return false;
        }
        const outcome = await changes.upload(to.id, sent.attachments, (names) =>
          avalonFilesAskAgain(names, m),
        );
        if (outcome?._tag !== "done")
          await avalonFilesReleaseUploads(props.environmentId, sent.attachments);
        if (outcome === null) return false;
        setProblem(avalonFilesReportDone(target, outcome));
        return outcome._tag === "done";
      });
      if (saved) {
        batch.exit.forward();
        close();
      }
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : m(AVALON_FILES.uploadFailed));
    }
    setBusy(false);
  };

  const put = async (
    to: AvalonFileStep,
    whenWider?: AvalonFilesWhenWider,
    plan?: AvalonFilePlanId,
  ) => {
    if (busy || !changes.canChange || notHere !== null || here?.id !== to.id) return;
    if (saving !== undefined) return save(to, saving);
    if (moving === null) return;
    setBusy(true);
    avalonRowsMove(copy ? {} : { leave: [moving.id] });
    const outcome = await changes.moveOrCopy(
      copy ? "copy" : "move",
      [moving.id],
      to,
      whenWider,
      plan,
    );
    setBusy(false);
    if (outcome._tag === "wider") {
      const widen = {
        text: avalonFilesWidenLabel(outcome.gains, m),
        onPress: () => void put(to, "widen", outcome.planId),
      };
      // The safe choice is the main one: bold and first on iOS, filled as the last action on Android.
      const keep = {
        text: m(AVALON_FILES.keepNarrow),
        isPreferred: true,
        onPress: () => void put(to, "keepNarrow"),
      };
      const cancel = {
        text: m(AVALON_FILES.cancel),
        style: "cancel" as const,
        isPreferred: !outcome.canKeepNarrow,
      };
      const choices = outcome.canKeepNarrow
        ? [cancel, ...(Platform.OS === "ios" ? [keep, widen] : [widen, keep])]
        : Platform.OS === "ios"
          ? [cancel, widen]
          : [widen, cancel];
      return Dialog.alert(avalonFilesWiderTitle(outcome.gains, m), outcome.text, choices, {
        cancelable: true,
      });
    }
    const refused = settleInSheet(target, outcome, close);
    setProblem(refused === null ? null : avalonFilesClashText(refused, hereName, name, m));
  };

  return (
    <SheetFrame
      title={
        saving === undefined
          ? m(copy ? AVALON_FILES.pickerCopyTitle : AVALON_FILES.pickerTitle)
          : m(AVALON_SHARED_FILE.save)
      }
      onClose={close}
      footer={
        <Button
          tone="primary"
          fullWidth
          label={
            saving !== undefined
              ? here === null
                ? m(AVALON_SHARED_FILE.save)
                : m(AVALON_SHARED_FILE.saveTo(hereName))
              : here === null
                ? m(copy ? AVALON_FILES.copyHere : AVALON_FILES.moveHere)
                : avalonFilesPutLabel(copy, hereName, m)
          }
          loading={busy}
          disabled={busy || !changes.canChange || here === null || notHere !== null}
          onPress={() => {
            if (here !== null) void put({ id: here.id, name: here.name });
          }}
        />
      }
    >
      <Text
        textRole="footnote"
        numberOfLines={avalonLines(2, grows)}
        ellipsizeMode="middle"
        className="px-4 text-foreground-muted"
      >
        {name}
      </Text>
      <ListSection title={hereName}>
        {upId === undefined ? null : (
          <PickerRow
            icon="chevron.left"
            label={m(AVALON_FILES.pickerUp)}
            onPress={() => walk(upId, over.slice(0, -1))}
          />
        )}
        {listed !== null || at === null || upId === null ? null : (
          <PickerRow
            icon="chevron.left"
            label={m(AVALON_FILES.toFiles)}
            onPress={() => walk(null, [])}
          />
        )}
        {AsyncResult.isFailure(result) && listed === null ? (
          <AvalonLoadFailed
            title={m(AVALON_FILES.loadFailed)}
            cause={result.cause}
            onRetry={() => retry(() => appAtomRegistry.refresh(listAtom))}
            retrying={reconnecting || result.waiting}
            variant="plain"
          />
        ) : listed === null ? (
          <AvalonWorkLoading label={m(AVALON_FILES.loading)} />
        ) : folders.length === 0 ? (
          <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
            {m(AVALON_FILES.pickerEmpty)}
          </Text>
        ) : (
          pickerFolders(folders, walkIn)
        )}
      </ListSection>
      {problem !== null ? (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className="px-4 text-danger-foreground"
        >
          {problem}
        </Text>
      ) : notHere !== null ? (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {notHere}
        </Text>
      ) : null}
      {!copy &&
      moving !== null &&
      changes.canChange &&
      upId !== undefined &&
      here !== null &&
      here.id === moving.parentId ? (
        <SiblingFolders
          {...target}
          parentId={upId}
          current={here.id}
          onWalk={(next) => walk(next, over)}
        />
      ) : null}
    </SheetFrame>
  );
}

function SiblingFolders(
  props: AvalonWorkTarget & {
    readonly parentId: AvalonFileId | null;
    readonly current: AvalonFileId;
    readonly onWalk: (id: AvalonFileId) => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId, parentId, current } = props;
  const result = useAtomValue(
    avalonFiles.list({
      environmentId,
      input: parentId === null ? { orgId } : { orgId, folderId: parentId },
    }),
  );
  if (!AsyncResult.isSuccess(result) || result.waiting) return null;
  const { folder, items } = result.value;
  if (!folder || !items.some((item) => item.id === current)) return null;
  const siblings = items.filter((item) => item.kind === "folder" && item.id !== current);
  if (siblings.length === 0) return null;
  const name = folder.parentId === null ? m(AVALON_FILES.top) : folder.name;
  return (
    <ListSection title={gt`Other folders in ${{ name }}`}>
      {pickerFolders(siblings, props.onWalk)}
    </ListSection>
  );
}

function pickerFolders(folders: ReadonlyArray<AvalonFileItem>, walk: (id: AvalonFileId) => void) {
  return avalonFilesSorted(folders).map((one) => (
    <PickerRow
      key={one.id}
      icon="folder"
      label={one.name}
      ownersOnly={one.narrower === true}
      onPress={() => walk(one.id)}
    />
  ));
}

function PickerRow(props: {
  readonly icon: "folder" | "chevron.left";
  readonly label: string;
  /** The mark Files' own rows carry, so a move into an owners-only folder is seen first. */
  readonly ownersOnly?: boolean;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.ownersOnly === true ? `${props.label}, ${m(AVALON_FILES.ownersOnly)}` : props.label
      }
      onPress={props.onPress}
      className="min-h-12 flex-row items-center gap-3 bg-grouped-card px-4 py-2.5 active:opacity-60"
    >
      <SymbolView
        name={props.icon}
        size={18}
        tintColorClassName={props.icon === "folder" ? "accent-icon" : "text-foreground-muted"}
        type="monochrome"
      />
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
        <Text textRole="body" className="min-w-0 shrink text-foreground">
          {props.label}
        </Text>
        {props.ownersOnly === true ? (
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
      </View>
      {props.icon === "folder" ? (
        <SymbolView
          name="chevron.right"
          size={13}
          tintColorClassName="text-foreground-muted"
          type="monochrome"
        />
      ) : null}
    </Pressable>
  );
}
