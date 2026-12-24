import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useNavigation } from "@react-navigation/native";
import { avalonAdjustBlockKey } from "@t3tools/client-runtime/avalon/engine/adjustEdit";
import {
  useAvalonAdjustForm,
  type AvalonAdjustForm,
} from "@t3tools/client-runtime/avalon/engine/adjustForm";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonEngineAdjustView } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Keyboard, View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { ListRow } from "../../../../components/ui/ListRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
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
import { useAvalonEngineAdjust, useOpenEngineDraft } from "./useAvalonEngineGovern";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

interface Saved {
  readonly version: number;
  readonly backTo: number;
  readonly summary: ReadonlyArray<string>;
}
type Adjust = ReturnType<typeof useAvalonEngineAdjust>;

/**
 * A Space's name, icon, words, steps, choices, rule numbers and fields shown. What only changes how
 * it looks is live at once with a way back; anything else becomes a draft that is checked.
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
      key={view.value.version}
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
  const navigation = useNavigation();
  const openDraft = useOpenEngineDraft(props.target);
  const form = useAvalonAdjustForm({ view, online, preview: adjust.preview });
  const { edits, patch, preview } = form;
  const [reviewing, setReviewing] = useState(false);
  const [topTick, setTopTick] = useState(0);
  useAvalonAskBeforeDiscard(patch !== null);
  const blocked = governBlocked({ online, may, busy });
  const [icons, setIcons] = useState(props.pickIcon && !blocked);
  const closeIcons = () => {
    setIcons(false);
    props.onIconsClosed();
  };
  const looks = preview === null || (preview.kind === "looks" && preview.canApply);

  /** The revision of the draft it made, or null when it is live or was refused. */
  const save = async (overDraft: boolean): Promise<number | null> => {
    if (patch === null) return null;
    const done = await adjust.apply(view.version, patch, overDraft);
    setTopTick((count) => count + 1);
    if (done === null) {
      avalonHaptics.error();
      return null;
    }
    avalonHaptics.success();
    if (done._tag === "draft") {
      props.onSaved(null);
      form.reset();
      return done.draft.rev;
    }
    form.saved();
    props.onSaved({ version: done.version, backTo: done.undoFrom, summary: done.summary });
    return null;
  };
  const undo = async ({ version, backTo }: Saved) => {
    const done = await adjust.undo(version, backTo);
    if (done === null) return avalonHaptics.error();
    avalonHaptics.success();
    props.onSaved(null);
  };

  return (
    <AvalonWorkFrame
      title={gt`Settings`}
      form
      onBack={() => navigation.goBack()}
      guardBack={patch !== null}
      showTop={topTick === 0 ? null : String(topTick)}
      confirm={{
        label: looks ? gt`Save` : gt`Review`,
        disabled: blocked || preview === null || preview.kind === "none",
        loading: busy,
        onPress: () => {
          Keyboard.dismiss();
          if (looks) void save(false);
          else setReviewing(true);
        },
      }}
    >
      <GovernNotice online={online} may={may} problem={problem} onDismiss={adjust.clear} />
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
          message={[m(AVALON_ENGINE_MANAGE_COPY.updatedRightAway), ...saved.summary].join("\n")}
          action={{ label: gt`Undo`, onPress: () => void undo(saved), pending: blocked }}
        />
      )}
      {view.draftWaits ? (
        <Notice
          icon="pencil"
          message={m(AVALON_ENGINE_MANAGE_COPY.draftWaitsLiveShown)}
          action={{
            label: m(AVALON_ENGINE_MANAGE_COPY.openTheDraft),
            onPress: () => openDraft(view.space),
          }}
        />
      ) : null}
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
        <Review
          view={view}
          preview={preview}
          busy={busy}
          blocked={blocked}
          save={() => save(view.draftWaits)}
          onClose={(made) => {
            setReviewing(false);
            if (made !== null) openDraft(view.space, view.space, "push", made);
          }}
        />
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

/** What a change to rules or steps does, read before it becomes a draft. */
function Review(props: {
  readonly view: AvalonEngineAdjustView;
  readonly preview: AvalonAdjustForm["preview"];
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly save: () => Promise<number | null>;
  /** The draft's revision once it was made. */
  readonly onClose: (made: number | null) => void;
}) {
  const { view, preview, busy } = props;
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(true);
  const [made, setMade] = useState<number | null>(null);
  const impact = preview?.impact ?? [];
  const problems = (preview?.problems ?? []).filter(
    ({ say }) => !impact.some((one) => one.say === say),
  );
  const meaning = preview?.kind === "meaning";
  return (
    <Sheet
      title={gt`What this changes`}
      open={open}
      onClose={() => props.onClose(made)}
      dismissDisabled={busy}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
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
        {preview === null || preview.summary.length === 0 ? null : (
          <ListSection>
            {preview.summary.map((line) => (
              <ListRowLayout key={line} label={line} />
            ))}
          </ListSection>
        )}
        <View className="gap-3">
          {meaning && preview.canApply ? (
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {view.draftWaits
                ? m(AVALON_ENGINE_MANAGE_COPY.replacesDraft(view.name))
                : gt`This changes rules or steps, so it is checked first. Nothing is live until you publish it.`}
            </Text>
          ) : null}
          <Button
            fullWidth
            tone="primary"
            label={
              view.draftWaits && meaning
                ? gt`Replace draft`
                : m(AVALON_ENGINE_MANAGE_COPY.makeDraftAndCheck)
            }
            loading={busy}
            disabled={props.blocked || preview === null || !preview.canApply}
            onPress={() =>
              void props.save().then((rev) => {
                setMade(rev);
                setOpen(false);
              })
            }
          />
        </View>
      </SheetScrollView>
    </Sheet>
  );
}
