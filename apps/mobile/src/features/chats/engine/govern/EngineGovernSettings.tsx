import { EngineNewerReady } from "./EngineNewerReady";
import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  AVALON_ENGINE_MANAGE_COPY,
  avalonAdjustMovedSays,
  avalonAdjustReplaceAsk,
} from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useNavigation } from "@react-navigation/native";
import { avalonAdjustBlockKey } from "@t3tools/client-runtime/avalon/engine/adjustEdit";
import {
  useAvalonAdjustForm,
  type AvalonAdjustForm,
} from "@t3tools/client-runtime/avalon/engine/adjustForm";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonEngineAdjustView } from "@t3tools/contracts/avalonEngineAdjust";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Keyboard } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { AppText as Text } from "../../../../components/ui/AppText";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { Notice } from "../../../../components/ui/Notice";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { AvalonSpaceIconSheet } from "../../components/AvalonSpaceIconSheet";
import {
  AvalonWorkFrame,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "../../components/AvalonWorkPieces";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { engineIcon } from "../engineIcon";
import { EngineGovernBlock, EngineGovernKind } from "./EngineGovernKind";
import { GovernGap, GovernNotice, GovernPage } from "./EngineGovernParts";
import { governBlocked } from "./governState";
import {
  useAvalonEngineAdjust,
  useAvalonEngineVersions,
  useOpenEngineChange,
} from "./useAvalonEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

interface Saved {
  readonly version: number;
  readonly backTo: number;
  readonly summary: ReadonlyArray<string>;
}
type Adjust = ReturnType<typeof useAvalonEngineAdjust>;

/**
 * A Space's name, icon, words, stages, choices, rule numbers and fields shown. What only changes how
 * it looks is live at once with a way back; anything else is a change to read on the Space first.
 */
export function EngineGovernSettings(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly spaceName: string;
  readonly online: boolean;
  /** Opens with the icons to pick from. */
  readonly pickIcon: boolean;
  readonly onIconsClosed: () => void;
}) {
  const { target, space, spaceName, online } = props;
  const gt = useGT();
  const adjust = useAvalonEngineAdjust(target, space);
  const [saved, setSaved] = useState<Saved | null>(null);
  const { view } = adjust;
  if (view._tag !== "ready")
    return (
      <GovernPage title={gt`Settings`} spaceName={spaceName} refresh={adjust.refresh}>
        {() => <GovernGap target={target} state={view} online={online} onRetry={adjust.refresh} />}
      </GovernPage>
    );
  return (
    <Settings
      key={view.value.space}
      target={target}
      view={view.value}
      online={online}
      adjust={adjust}
      saved={saved}
      onSaved={setSaved}
      pickIcon={props.pickIcon}
      onIconsClosed={props.onIconsClosed}
    />
  );
}

function Settings(props: {
  readonly target: AvalonWorkTarget;
  readonly view: AvalonEngineAdjustView;
  readonly online: boolean;
  readonly adjust: Adjust;
  readonly saved: Saved | null;
  readonly onSaved: (saved: Saved | null) => void;
  readonly pickIcon: boolean;
  readonly onIconsClosed: () => void;
}) {
  const { view, online, adjust, saved } = props;
  const { may, busy, problem } = adjust;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const { versions } = useAvalonEngineVersions(props.target, view.space);
  /** Who put this version live, once that is read. */
  const by =
    versions._tag === "ready"
      ? (versions.value.versions.find((one) => one.version === view.version)?.by.name ?? null)
      : null;
  const openChange = useOpenEngineChange(props.target);
  const form = useAvalonAdjustForm({ view, online, preview: adjust.preview });
  const { edits, patch, preview, movedAt, replaces } = form;
  const moved = form.moved === null ? null : avalonAdjustMovedSays(form.moved, by, locale, m);
  const [reviewing, setReviewing] = useState(false);
  /** When the change just made was saved. */
  const [made, setMade] = useState<{ readonly savedAt: number } | null>(null);
  const opened = useRef<typeof made>(null);
  const openMade = useEffectEvent((change: NonNullable<typeof made>) => {
    // Once: typing more here and discarding it again leads nowhere.
    if (opened.current === change) return;
    opened.current = change;
    openChange(view.space, change.savedAt);
  });
  const [topTick, setTopTick] = useState(0);
  useAvalonAskBeforeDiscard(patch !== null);
  const blocked = governBlocked({ online, may, busy });
  const [icons, setIcons] = useState(props.pickIcon && !blocked);
  const closeIcons = () => {
    setIcons(false);
    props.onIconsClosed();
  };
  const looks = preview === null || preview.kind === "looks";
  /** One change waits at a time, and nobody's is written over from here. */
  const held = view.draftWaits && !looks;

  const save = async () => {
    if (patch === null) return;
    const done = await adjust.apply(view.version, patch);
    setTopTick((count) => count + 1);
    if (done === null) return avalonHaptics.error();
    avalonHaptics.success();
    form.saved();
    if (done._tag === "applied")
      return props.onSaved({
        version: done.version,
        backTo: done.undoFrom,
        summary: done.summary,
      });
    props.onSaved(null);
    setMade({ savedAt: done.draft.savedAt ?? 0 });
  };
  /** What someone else put live is never replaced before the owner has read what it is. */
  const askAndSave = () => {
    if (replaces === null) return void save();
    const ask = avalonAdjustReplaceAsk(replaces, by, locale, m);
    void Dialog.confirm({
      title: ask.title,
      message: ask.detail,
      confirmText: ask.action,
      cancelText: gt`Cancel`,
      onConfirm: () => void save(),
    });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaves for the change once what was typed no longer holds this page back
  useEffect(() => {
    if (made !== null && patch === null) openMade(made);
  }, [made, patch]);
  const undo = async ({ version, backTo }: Saved) => {
    const done = await adjust.undo(version, backTo);
    if (done === null) return avalonHaptics.error();
    if (done._tag === "asks") return;
    avalonHaptics.success();
    props.onSaved(null);
  };

  return (
    <AvalonWorkFrame
      title={gt`Settings`}
      form
      onBack={() => navigation.goBack()}
      guardBack={patch !== null}
      showTop={topTick === 0 && movedAt === null ? null : `${topTick}:${movedAt ?? ""}`}
      confirm={{
        label: looks ? gt`Save` : gt`Review`,
        disabled: blocked || preview === null || preview.kind === "none",
        loading: busy,
        onPress: () => {
          Keyboard.dismiss();
          if (preview?.canApply === true && !held) askAndSave();
          else setReviewing(true);
        },
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersOpenSpace(view.name))}
      </Text>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={adjust.clear} />
      {moved === null ? null : (
        <Notice
          tone="warning"
          icon="exclamationmark.triangle"
          title={moved.title}
          message={moved.detail}
          onDismiss={form.readMoved}
        />
      )}
      {form.unknown === null ? null : (
        <GovernNotice
          online
          may
          problem={form.unknown}
          problemAction={{ label: m(AVALON_RETRY), onPress: form.again }}
        />
      )}
      {saved === null || saved.version !== view.version || patch !== null ? null : (
        <Notice
          icon="checkmark.circle"
          message={[m(AVALON_ENGINE_MANAGE_COPY.updatedForEveryone), ...saved.summary].join("\n")}
          action={{ label: gt`Undo`, onPress: () => void undo(saved), pending: blocked }}
        />
      )}
      <EngineNewerReady target={props.target} space={view.space} online={online} />
      <ListSection title={m(AVALON_ENGINE_MANAGE_COPY.nameAndIcon)}>
        <AvalonWorkTextField
          label={gt`Space name`}
          value={edits.name}
          maxLength={80}
          disabled={blocked}
          onChangeText={(name) => form.set({ name })}
        />
        <ListRow
          icon={engineIcon(edits.icon)}
          label={gt`Change the icon`}
          disabled={blocked}
          onPress={() => setIcons(true)}
        />
      </ListSection>
      {view.kinds.map((kind) => {
        const mine = edits.kinds[kind.kind];
        return mine === undefined ? null : (
          <EngineGovernKind
            key={kind.kind}
            kind={kind}
            edits={mine}
            disabled={blocked}
            onChange={(next) => form.setKind(kind.kind, next)}
          />
        );
      })}
      <Blocks view={view} form={form} disabled={blocked} />
      {icons ? (
        <AvalonSpaceIconSheet
          title={gt`Icon for ${{ name: view.name }}`}
          icon={edits.icon}
          onPick={(icon) => {
            closeIcons();
            form.set({ icon });
          }}
          onClose={closeIcons}
        />
      ) : null}
      {reviewing ? (
        <InTheWay preview={preview} held={held} onClose={() => setReviewing(false)} />
      ) : null}
    </AvalonWorkFrame>
  );
}

function Blocks(props: {
  readonly view: AvalonEngineAdjustView;
  readonly form: AvalonAdjustForm;
  readonly disabled: boolean;
}) {
  const { view, form } = props;
  const gt = useGT();
  const blocks = view.screens.flatMap((screen) =>
    screen.blocks.map((block) => ({ screen, block })),
  );
  if (blocks.length === 0) return null;
  return (
    <ListSection title={gt`Fields shown`}>
      {blocks.map(({ screen, block }) => {
        const key = avalonAdjustBlockKey(screen.screen, block.id);
        const mine = form.edits.blocks[key];
        return mine === undefined ? null : (
          <EngineGovernBlock
            key={key}
            screenLabel={screen.label}
            block={block}
            edits={mine}
            disabled={props.disabled}
            onChange={(next) => form.setBlock(screen.screen, block.id, next)}
          />
        );
      })}
    </ListSection>
  );
}

/** Why these edits can't be saved yet. */
function InTheWay(props: {
  readonly preview: AvalonAdjustForm["preview"];
  /** Another change waits. */
  readonly held: boolean;
  readonly onClose: () => void;
}) {
  const { preview } = props;
  const gt = useGT();
  const m = useMessages();
  const impact = preview?.impact ?? [];
  const problems = (preview?.problems ?? []).filter(
    ({ say }) => !impact.some((one) => one.say === say),
  );
  return (
    <Sheet title={gt`Not saved yet`} open onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        {props.held ? <Notice message={m(AVALON_ENGINE_CHANGE_COPY.waitsStopsSaving)} /> : null}
        {impact.map((one) => (
          <Notice
            key={`${one.kind}:${one.say}`}
            message={one.say}
            tone={one.severity === "block" ? "danger" : "default"}
            icon={one.severity === "move" ? "arrow.right" : "exclamationmark.triangle"}
          />
        ))}
        {problems.map(({ place, say }) => (
          <Notice
            key={`${place}:${say}`}
            tone="danger"
            icon="exclamationmark.triangle"
            message={say}
          />
        ))}
      </SheetScrollView>
    </Sheet>
  );
}
