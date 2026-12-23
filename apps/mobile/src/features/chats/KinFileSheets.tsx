import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_FILES,
  KIN_FILES_MAX_BYTES,
  kinFilesClashText,
  kinFilesNameTaken,
  kinFilesPickerProblem,
  kinFilesPutLabel,
  kinFilesSorted,
  kinFilesStemEnd,
  kinFilesWidenLabel,
  kinFilesWiderTitle,
  type KinFilesOutcome,
} from "@t3tools/client-runtime/kin/kinFiles";
import {
  EnvironmentId,
  KinFileId,
  KinOrgId,
  type KinFileItem,
  type KinFilePlanId,
  type KinFileStep,
  type KinFilesWhenWider,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Platform, Pressable, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { kinFilesAskAgain } from "./kinFilesAskAgain";
import { KinScrollView } from "./components/KinScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinWorkFieldBox, KinWorkLoading } from "./components/KinWorkPieces";
import { KIN_SHARED_FILE } from "./state/kinSharedFile";
import { forgetKinSharedFile } from "./state/kinSharedFileCopy";
import type { KinSharedFile } from "./state/kinSharedFile";
import {
  kinFiles,
  kinFilesReleaseUploads,
  kinFilesReportDone,
  kinFilesUploadDrafts,
  useKinFilesChanges,
} from "./state/useKinFiles";
import type { KinWorkTarget } from "./state/useKinWork";

/** A shared file copied as Files' Add file copies one, within Files' limit. */
async function sharedFileDraft(file: KinSharedFile) {
  // Loaded when saving: the copy needs the device's file system, which Files' other sheets don't.
  const { createComposerFileAttachment } = await import("../../lib/composerImages");
  return createComposerFileAttachment({
    uri: file.uri,
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: null,
    maxBytes: KIN_FILES_MAX_BYTES,
  });
}

export type KinFileNameParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The folder it is in, or is made in. */
  readonly parent: string;
  /** Set to rename this item; unset makes a folder. */
  readonly id?: string;
  readonly name?: string;
  readonly kind?: "folder" | "file";
};

export type KinFileMoveParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** `save` puts a file shared into Kin from another app (`file`) in the folder picked. */
  readonly mode: "move" | "copy" | "save";
  /** The item moved or copied; empty when saving. */
  readonly id: string;
  readonly name: string;
  /** Where it is now, and where the picker starts; empty at the top. */
  readonly parent: string;
  readonly file?: string;
  readonly fileType?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeFileId = Schema.decodeUnknownOption(KinFileId);

const targetOf = (params: { readonly environmentId: string; readonly orgId: string }) => {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
};

/** A change made in a sheet: its Undo shows on the list once the sheet closes. */
function settleInSheet(target: KinWorkTarget, outcome: KinFilesOutcome, close: () => void) {
  const refused = kinFilesReportDone(target, outcome);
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
        <KinScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
        >
          {props.children}
        </KinScrollView>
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
export function KinFileNameScreen({ route }: StaticScreenProps<KinFileNameParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  const parent = Option.getOrNull(decodeFileId(route.params.parent));
  const id = route.params.id === undefined ? null : Option.getOrNull(decodeFileId(route.params.id));
  if (target === null || parent === null || (route.params.id !== undefined && id === null))
    return (
      <SheetFrame title={m(KIN_FILES.title)} onClose={() => navigation.goBack()}>
        <Text textRole="body" className="px-1 text-foreground-muted">
          {m(KIN_FILES.changeFailed)}
        </Text>
      </SheetFrame>
    );
  return (
    <KinFileNameForm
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

function KinFileNameForm(
  props: KinWorkTarget & {
    readonly parent: KinFileId;
    readonly renaming: {
      readonly id: KinFileId;
      readonly name: string;
      readonly kind: "folder" | "file";
    } | null;
  },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { renaming } = props;
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const changes = useKinFilesChanges(target, m);
  const siblings = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        kinFiles.list({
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
  const close = () => navigation.goBack();
  const save = async () => {
    if (busy || trimmed === "") return;
    if (renaming !== null && trimmed === renaming.name) return close();
    const clash = kinFilesNameTaken(siblings?.items ?? [], trimmed, renaming?.id ?? null, m);
    if (clash !== null) return setProblem(clash);
    setBusy(true);
    const outcome =
      renaming === null
        ? await changes.makeFolder(props.parent, trimmed)
        : await changes.rename(renaming.id, trimmed);
    setBusy(false);
    setProblem(settleInSheet(target, outcome, close));
  };
  const label = renaming === null ? m(KIN_FILES.newFolderName) : m(KIN_FILES.name);
  return (
    <SheetFrame
      title={renaming === null ? m(KIN_FILES.newFolder) : m(KIN_FILES.renameTitle)}
      onClose={close}
      confirm={{
        label: renaming === null ? m(KIN_FILES.make) : m(KIN_FILES.renameSave),
        onPress: () => void save(),
        loading: busy,
        disabled: busy || trimmed === "",
      }}
    >
      <View className="gap-2">
        <ListSection>
          <KinWorkFieldBox label={label} input={field}>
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
                field.current?.setSelection(0, kinFilesStemEnd(renaming.name, renaming.kind));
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
          </KinWorkFieldBox>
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
export function KinFileMoveScreen({ route }: StaticScreenProps<KinFileMoveParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  const id = Option.getOrNull(decodeFileId(route.params.id));
  const parent =
    route.params.parent === "" ? null : Option.getOrNull(decodeFileId(route.params.parent));
  const { file, mode } = route.params;
  if (target !== null && mode === "save" && file !== undefined)
    return (
      <KinFilePicker
        {...target}
        copy={false}
        start={parent}
        moving={null}
        saving={{
          uri: file,
          name: route.params.name,
          mimeType: route.params.fileType ?? "application/octet-stream",
        }}
      />
    );
  if (target === null || id === null)
    return (
      <SheetFrame title={m(KIN_FILES.pickerTitle)} onClose={() => navigation.goBack()}>
        <Text textRole="body" className="px-1 text-foreground-muted">
          {m(KIN_FILES.changeFailed)}
        </Text>
      </SheetFrame>
    );
  return (
    <KinFilePicker
      {...target}
      copy={mode === "copy"}
      start={parent}
      moving={{ id, parentId: parent, name: route.params.name }}
    />
  );
}

function KinFilePicker(
  props: KinWorkTarget & {
    readonly copy: boolean;
    /** Where the picker opens. */
    readonly start: KinFileId | null;
    /** The item moved or copied; null when `saving`. */
    readonly moving: {
      readonly id: KinFileId;
      readonly parentId: KinFileId | null;
      readonly name: string;
    } | null;
    readonly saving?: KinSharedFile;
  },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { copy, moving, saving } = props;
  const name = moving?.name ?? saving?.name ?? "";
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const changes = useKinFilesChanges(target, m);
  const [at, setAt] = useState<KinFileId | null>(props.start);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the system's copy of a shared file goes when this picker closes, saved or not
  useEffect(() => {
    const uri = saving?.uri;
    return () => {
      if (uri !== undefined) void forgetKinSharedFile(uri);
    };
  }, [saving?.uri]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const listAtom = kinFiles.list({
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
      : kinFilesPickerProblem([moving], { id: here.id, path: listed.path }, copy, m);
  const hereName = here === null ? "" : here.parentId === null ? m(KIN_FILES.top) : here.name;
  const up = listed?.path.at(-1) ?? null;
  const upId = listed?.path.length === 1 ? null : (up?.id ?? null);
  const close = () => navigation.goBack();
  const walk = (next: KinFileId | null) => {
    if (busy) return;
    setProblem(null);
    setAt(next);
  };

  const save = async (to: KinFileStep, file: KinSharedFile) => {
    setBusy(true);
    setProblem(null);
    const draft = await sharedFileDraft(file).catch((cause: unknown) =>
      cause instanceof Error ? cause.message : m(KIN_FILES.uploadFailed),
    );
    if (typeof draft === "string") {
      setBusy(false);
      return setProblem(draft);
    }
    const sent = await kinFilesUploadDrafts(props.environmentId, [draft]);
    if (sent._tag === "failed") {
      setBusy(false);
      return setProblem(sent.text);
    }
    const outcome = await changes.upload(to.id, sent.attachments, (names) =>
      kinFilesAskAgain(names, m),
    );
    setBusy(false);
    if (outcome === null) return kinFilesReleaseUploads(props.environmentId, sent.attachments);
    if (outcome._tag !== "done")
      await kinFilesReleaseUploads(props.environmentId, sent.attachments);
    setProblem(settleInSheet(target, outcome, close));
  };

  const put = async (to: KinFileStep, whenWider?: KinFilesWhenWider, plan?: KinFilePlanId) => {
    if (busy || !changes.canChange || notHere !== null || here?.id !== to.id) return;
    if (saving !== undefined) return save(to, saving);
    if (moving === null) return;
    setBusy(true);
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
        text: kinFilesWidenLabel(outcome.gains, m),
        onPress: () => void put(to, "widen", outcome.planId),
      };
      // The safe choice is the main one: bold and first on iOS, filled as the last action on Android.
      const keep = {
        text: m(KIN_FILES.keepNarrow),
        isPreferred: true,
        onPress: () => void put(to, "keepNarrow"),
      };
      const cancel = {
        text: m(KIN_FILES.cancel),
        style: "cancel" as const,
        isPreferred: !outcome.canKeepNarrow,
      };
      const choices = outcome.canKeepNarrow
        ? [cancel, ...(Platform.OS === "ios" ? [keep, widen] : [widen, keep])]
        : Platform.OS === "ios"
          ? [cancel, widen]
          : [widen, cancel];
      return Dialog.alert(kinFilesWiderTitle(outcome.gains, m), outcome.text, choices, {
        cancelable: true,
      });
    }
    const refused = settleInSheet(target, outcome, close);
    setProblem(refused === null ? null : kinFilesClashText(refused, hereName, name, m));
  };

  return (
    <SheetFrame
      title={
        saving === undefined
          ? m(copy ? KIN_FILES.pickerCopyTitle : KIN_FILES.pickerTitle)
          : m(KIN_SHARED_FILE.save)
      }
      onClose={close}
      footer={
        <Button
          tone="primary"
          fullWidth
          label={
            saving !== undefined
              ? here === null
                ? m(KIN_SHARED_FILE.save)
                : m(KIN_SHARED_FILE.saveTo(hereName))
              : here === null
                ? m(copy ? KIN_FILES.copyHere : KIN_FILES.moveHere)
                : kinFilesPutLabel(copy, hereName, m)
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
        numberOfLines={2}
        ellipsizeMode="middle"
        className="px-4 text-foreground-muted"
      >
        {name}
      </Text>
      <ListSection title={hereName}>
        {up === null ? null : (
          <PickerRow icon="chevron.left" label={m(KIN_FILES.pickerUp)} onPress={() => walk(upId)} />
        )}
        {AsyncResult.isFailure(result) && listed === null ? (
          <KinLoadFailed
            title={m(KIN_FILES.loadFailed)}
            cause={result.cause}
            onRetry={() => appAtomRegistry.refresh(listAtom)}
            variant="plain"
          />
        ) : listed === null ? (
          <KinWorkLoading label={m(KIN_FILES.loading)} />
        ) : folders.length === 0 ? (
          <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
            {m(KIN_FILES.pickerEmpty)}
          </Text>
        ) : (
          pickerFolders(folders, walk)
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
      up !== null &&
      here !== null &&
      here.id === moving.parentId ? (
        <SiblingFolders {...target} parentId={upId} current={here.id} onWalk={walk} />
      ) : null}
    </SheetFrame>
  );
}

function SiblingFolders(
  props: KinWorkTarget & {
    readonly parentId: KinFileId | null;
    readonly current: KinFileId;
    readonly onWalk: (id: KinFileId) => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId, parentId, current } = props;
  const result = useAtomValue(
    kinFiles.list({
      environmentId,
      input: parentId === null ? { orgId } : { orgId, folderId: parentId },
    }),
  );
  if (!AsyncResult.isSuccess(result) || result.waiting) return null;
  const { folder, items } = result.value;
  if (!folder || !items.some((item) => item.id === current)) return null;
  const siblings = items.filter((item) => item.kind === "folder" && item.id !== current);
  if (siblings.length === 0) return null;
  const name = folder.parentId === null ? m(KIN_FILES.top) : folder.name;
  return (
    <ListSection title={gt`Other folders in ${{ name }}`}>
      {pickerFolders(siblings, props.onWalk)}
    </ListSection>
  );
}

function pickerFolders(folders: ReadonlyArray<KinFileItem>, walk: (id: KinFileId) => void) {
  return kinFilesSorted(folders).map((one) => (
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
        props.ownersOnly === true ? `${props.label}, ${m(KIN_FILES.ownersOnly)}` : props.label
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
