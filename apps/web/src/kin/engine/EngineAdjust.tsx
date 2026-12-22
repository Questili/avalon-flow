import { makeKinEngineAdjustHooks } from "@t3tools/client-runtime/kin/engine/adjustHooks";
import type {
  KinEngineAdjustBlock,
  KinEngineAdjustChoiceEdit,
  KinEngineAdjustChoiceMove,
  KinEngineAdjustKind,
  KinEngineAdjustKindPatch,
  KinEngineAdjustNumberEdit,
  KinEngineAdjustPatch,
  KinEngineAdjustPreview,
  KinEngineAdjustStageEdit,
  KinEngineAdjustStageMove,
  KinEngineAdjustView,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { KinConfirm } from "../KinConfirm";
import { kinHookApp } from "../kinHookApp";
import { useKinAskChief } from "../kinNavSpaces";
import { SPACE_VARS, SpaceHeading, SpaceSurface } from "../space/surfaces";
import { EngineDraftFrame } from "./EngineDraft";
import type { EngineManagePartProps } from "./engineHost";
import { intoView, ManageGap, ManageNotice } from "./engineManageParts";
import { useOpenEngineDraft } from "./EngineManageVersions";
import { kinEngineHooks, useKinEngineDraft } from "./kinEngineHooks";

const { useKinEngineAdjust } = makeKinEngineAdjustHooks(kinHookApp, kinEngineHooks);

type StageItem = { readonly key: string; readonly id?: string; readonly label: string };
type ChoiceState = { readonly options: ReadonlyArray<string> };
type NumberState = { readonly value: string; readonly say: string | undefined };

interface KindDraft {
  readonly one: string;
  readonly many: string;
  readonly add: string;
  readonly fieldLabels: Readonly<Record<string, string>>;
  readonly moveLabels: Readonly<Record<string, string>>;
  readonly stages: ReadonlyArray<StageItem>;
  readonly stageMoves: Readonly<Record<string, string>>;
  readonly choices: Readonly<Record<string, ChoiceState>>;
  readonly choiceMoves: Readonly<Record<string, string | null>>;
  readonly numbers: Readonly<Record<string, NumberState>>;
}

interface BlockDraft {
  readonly label: string;
  readonly shown: ReadonlyArray<string>;
}

interface FormDraft {
  readonly version: number;
  readonly name: string;
  readonly kinds: Readonly<Record<string, KindDraft>>;
  readonly blocks: Readonly<Record<string, BlockDraft>>;
}

const blockKey = (screen: string, block: string) => `${screen}\0${block}`;
const choiceMoveKey = (field: string, option: string) => `${field}\0${option}`;

function initialDraft(view: KinEngineAdjustView): FormDraft {
  const kinds: Record<string, KindDraft> = {};
  for (const kind of view.kinds) {
    const fieldLabels: Record<string, string> = {};
    const choices: Record<string, ChoiceState> = {};
    for (const field of kind.fields) {
      fieldLabels[field.name] = field.label;
      if (field.choices !== undefined) {
        choices[field.name] = { options: field.choices.map((c) => c.id) };
      }
    }
    const moveLabels: Record<string, string> = {};
    for (const move of kind.moves) moveLabels[move.id] = move.label;
    const numbers: Record<string, NumberState> = {};
    for (const num of kind.numbers) {
      numbers[num.id] = { value: String(num.value), say: num.say };
    }
    kinds[kind.kind] = {
      one: kind.one,
      many: kind.many,
      add: kind.add,
      fieldLabels,
      moveLabels,
      stages: kind.stages.map((s) => ({ key: `id:${s.id}`, id: s.id, label: s.label })),
      stageMoves: {},
      choices,
      choiceMoves: {},
      numbers,
    };
  }
  const blocks: Record<string, BlockDraft> = {};
  for (const screen of view.screens) {
    for (const block of screen.blocks) {
      blocks[blockKey(screen.screen, block.id)] = {
        label: block.label,
        shown: [...block.shown],
      };
    }
  }
  return { version: view.version, name: view.name, kinds, blocks };
}

function buildPatch(view: KinEngineAdjustView, draft: FormDraft): KinEngineAdjustPatch | null {
  let dirty = false;
  const patch: {
    name?: string;
    kinds?: Array<KinEngineAdjustKindPatch>;
    blocks?: Array<{
      screen: string;
      block: string;
      label?: string;
      shown?: ReadonlyArray<string>;
    }>;
  } = {};

  const trimmedName = draft.name.trim();
  if (trimmedName && trimmedName !== view.name) {
    patch.name = trimmedName;
    dirty = true;
  }

  const kindPatches: Array<KinEngineAdjustKindPatch> = [];
  for (const kind of view.kinds) {
    const kd = draft.kinds[kind.kind];
    if (kd === undefined) continue;
    let kindDirty = false;
    const kp: {
      kind: string;
      one?: string;
      many?: string;
      add?: string;
      fieldLabels?: Record<string, string>;
      moveLabels?: Record<string, string>;
      stages?: Array<KinEngineAdjustStageEdit>;
      stageMoves?: Array<KinEngineAdjustStageMove>;
      choices?: Array<KinEngineAdjustChoiceEdit>;
      choiceMoves?: Array<KinEngineAdjustChoiceMove>;
      numbers?: Array<KinEngineAdjustNumberEdit>;
    } = { kind: kind.kind };

    if (kd.one.trim() && kd.one.trim() !== kind.one) {
      kp.one = kd.one.trim();
      kindDirty = true;
    }
    if (kd.many.trim() && kd.many.trim() !== kind.many) {
      kp.many = kd.many.trim();
      kindDirty = true;
    }
    if (kd.add.trim() && kd.add.trim() !== kind.add) {
      kp.add = kd.add.trim();
      kindDirty = true;
    }

    const fieldLabels: Record<string, string> = {};
    for (const field of kind.fields) {
      const next = (kd.fieldLabels[field.name] ?? field.label).trim();
      if (next && next !== field.label) fieldLabels[field.name] = next;
    }
    if (Object.keys(fieldLabels).length > 0) {
      kp.fieldLabels = fieldLabels;
      kindDirty = true;
    }

    const moveLabels: Record<string, string> = {};
    for (const move of kind.moves) {
      const next = (kd.moveLabels[move.id] ?? move.label).trim();
      if (next && next !== move.label) moveLabels[move.id] = next;
    }
    if (Object.keys(moveLabels).length > 0) {
      kp.moveLabels = moveLabels;
      kindDirty = true;
    }

    if (kind.stages.length > 0) {
      const sameStages =
        kd.stages.length === kind.stages.length &&
        kd.stages.every(
          (item, idx) =>
            item.id === kind.stages[idx]!.id && item.label.trim() === kind.stages[idx]!.label,
        );
      if (!sameStages) {
        kp.stages = kd.stages
          .filter((item) => item.label.trim().length > 0)
          .map((item) => ({
            ...(item.id === undefined ? {} : { id: item.id }),
            label: item.label.trim(),
          }));
        const kept = new Set(kd.stages.flatMap((s) => (s.id === undefined ? [] : [s.id])));
        const moves: Array<KinEngineAdjustStageMove> = [];
        for (const orig of kind.stages) {
          if (kept.has(orig.id)) continue;
          const to = kd.stageMoves[orig.id];
          if (to && kept.has(to)) moves.push({ from: orig.id, to });
        }
        if (moves.length > 0) kp.stageMoves = moves;
        kindDirty = true;
      }
    }

    const choiceEdits: Array<KinEngineAdjustChoiceEdit> = [];
    const choiceMoves: Array<KinEngineAdjustChoiceMove> = [];
    for (const field of kind.fields) {
      if (field.choices === undefined) continue;
      const orig = field.choices.map((c) => c.id);
      const next = (kd.choices[field.name]?.options ?? orig).map((o) => o.trim()).filter(Boolean);
      if (next.join("\0") !== orig.join("\0") && next.length > 0) {
        choiceEdits.push({ field: field.name, options: next });
        const kept = new Set(next);
        for (const opt of orig) {
          if (kept.has(opt)) continue;
          const key = choiceMoveKey(field.name, opt);
          if (key in kd.choiceMoves) {
            const to = kd.choiceMoves[key] ?? null;
            if (to === null || kept.has(to)) {
              choiceMoves.push({ field: field.name, from: opt, to });
            }
          }
        }
        kindDirty = true;
      }
    }
    if (choiceEdits.length > 0) kp.choices = choiceEdits;
    if (choiceMoves.length > 0) kp.choiceMoves = choiceMoves;

    const numberEdits: Array<KinEngineAdjustNumberEdit> = [];
    for (const num of kind.numbers) {
      const state = kd.numbers[num.id];
      if (state === undefined) continue;
      const parsed = Number(state.value);
      const sayChanged =
        num.say !== undefined && state.say !== undefined && state.say.trim() !== num.say;
      if ((Number.isFinite(parsed) && parsed !== num.value) || sayChanged) {
        numberEdits.push({
          id: num.id,
          value: Number.isFinite(parsed) ? parsed : num.value,
          ...(state.say !== undefined && state.say.trim() ? { say: state.say.trim() } : {}),
        });
        kindDirty = true;
      }
    }
    if (numberEdits.length > 0) kp.numbers = numberEdits;

    if (kindDirty) {
      kindPatches.push(kp);
      dirty = true;
    }
  }
  if (kindPatches.length > 0) patch.kinds = kindPatches;

  const blockPatches: Array<{
    screen: string;
    block: string;
    label?: string;
    shown?: ReadonlyArray<string>;
  }> = [];
  for (const screen of view.screens) {
    for (const block of screen.blocks) {
      const bd = draft.blocks[blockKey(screen.screen, block.id)];
      if (bd === undefined) continue;
      const labelChanged = bd.label.trim().length > 0 && bd.label.trim() !== block.label;
      const shownChanged = bd.shown.join(",") !== block.shown.join(",") && bd.shown.length > 0;
      if (labelChanged || shownChanged) {
        blockPatches.push({
          screen: screen.screen,
          block: block.id,
          ...(labelChanged ? { label: bd.label.trim() } : {}),
          ...(shownChanged ? { shown: bd.shown } : {}),
        });
        dirty = true;
      }
    }
  }
  if (blockPatches.length > 0) patch.blocks = blockPatches;

  return dirty ? patch : null;
}

const reorder = <T,>(items: ReadonlyArray<T>, index: number, delta: -1 | 1): ReadonlyArray<T> => {
  const next = index + delta;
  if (next < 0 || next >= items.length) return items;
  const copy = [...items];
  const [moved] = copy.splice(index, 1);
  copy.splice(next, 0, moved!);
  return copy;
};

/** Hand-editing a Space's words, steps, choices, rule numbers, and fields shown. */
export function EngineAdjust(props: EngineManagePartProps) {
  const { target, space, online } = props;
  const gt = useGT();
  const adjust = useKinEngineAdjust(target, space.space);
  const openDraft = useOpenEngineDraft(target);
  const [checkingDraft, setCheckingDraft] = useState(false);
  const [lastUndo, setLastUndo] = useState<{
    readonly version: number;
    readonly backTo: number;
    readonly summary: ReadonlyArray<string>;
  } | null>(null);

  if (adjust.view._tag !== "ready")
    return (
      <ManageGap target={target} state={adjust.view} online={online} onRetry={adjust.refresh} />
    );

  if (checkingDraft) {
    return (
      <AdjustDraftCheck
        target={target}
        space={space.space}
        online={online}
        onBack={() => {
          setCheckingDraft(false);
          adjust.refresh();
        }}
        onOpenFull={() => openDraft(space.space)}
      />
    );
  }

  return (
    <EngineAdjustEditor
      key={adjust.view.value.version}
      view={adjust.view.value}
      online={online}
      may={adjust.may}
      busy={adjust.busy}
      problem={adjust.problem}
      lastUndo={lastUndo}
      onClearUndo={() => setLastUndo(null)}
      onUndo={async (version, backTo) => {
        const done = await adjust.undo(version, backTo);
        if (done !== null) {
          setLastUndo(null);
          toastManager.add({ type: "success", title: gt`Undid display changes` });
        }
      }}
      onPreview={adjust.preview}
      onApply={async (version, patch, overDraft) => {
        const done = await adjust.apply(version, patch, overDraft);
        if (done === null) return false;
        if (done._tag === "applied") {
          setLastUndo({ version: done.version, backTo: done.undoFrom, summary: done.summary });
          return true;
        }
        setLastUndo(null);
        setCheckingDraft(true);
        return true;
      }}
    />
  );
}

/** Runs the exact same check and publish card for a meaning change saved from Settings. */
function AdjustDraftCheck(props: {
  readonly target: EngineManagePartProps["target"];
  readonly space: string;
  readonly online: boolean;
  readonly onBack: () => void;
  readonly onOpenFull: () => void;
}) {
  const gt = useGT();
  const read = useKinEngineDraft(props.target, {
    draftId: props.space,
    screen: undefined,
    record: null,
  });
  const askChief = useKinAskChief(props.target);
  const startedKey = useRef<string | null>(null);
  const [asking, setAsking] = useState(false);

  const view = read.draft._tag === "ready" ? read.draft.value : null;
  const autoKey = view === null ? null : `${view.draftId}@${view.rev}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers the server check stream once when Settings hands off a freshly saved draft
  useEffect(() => {
    if (
      view === null ||
      autoKey === null ||
      autoKey === startedKey.current ||
      view.live === true ||
      view.card !== null ||
      view.report !== undefined ||
      view.checking === true ||
      read.checking
    ) {
      return;
    }
    startedKey.current = autoKey;
    read.check();
  }, [autoKey, read, view]);

  if (read.draft._tag !== "ready") {
    return (
      <ManageGap
        target={props.target}
        state={read.draft}
        online={props.online}
        onRetry={read.refresh}
      />
    );
  }

  const draft = read.draft.value;
  const fix = async () => {
    if (askChief === null) return;
    setAsking(true);
    const problem = await askChief(
      gt`Please fix the draft of ${draft.name ?? props.space}, then check it again.`,
    );
    setAsking(false);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };

  return (
    <div className="flex flex-col gap-4" data-engine-adjust-draft>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="xs" variant="ghost" onClick={props.onBack}>
          {gt`Back to settings`}
        </Button>
        <Button size="xs" variant="outline" onClick={props.onOpenFull}>
          {gt`Preview draft`}
        </Button>
      </div>
      <EngineDraftFrame
        draft={draft}
        progress={read.progress}
        checking={read.checking}
        busy={read.busy}
        online={props.online}
        problem={read.problem}
        onCheck={read.check}
        onFix={askChief === null || asking ? null : () => void fix()}
        onOpenLive={props.onBack}
        onPublish={(card, answer) => void read.publish(card, answer)}
      />
    </div>
  );
}

export function EngineAdjustEditor(props: {
  readonly view: KinEngineAdjustView;
  readonly online: boolean;
  readonly may: boolean;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly lastUndo: {
    readonly version: number;
    readonly backTo: number;
    readonly summary: ReadonlyArray<string>;
  } | null;
  readonly onClearUndo: () => void;
  readonly onUndo: (version: number, backTo: number) => Promise<void>;
  readonly onPreview: (
    version: number,
    patch: KinEngineAdjustPatch,
  ) => Promise<KinEngineAdjustPreview | null>;
  readonly onApply: (
    version: number,
    patch: KinEngineAdjustPatch,
    overDraft: boolean,
  ) => Promise<boolean>;
}) {
  const { view, online, may, busy, problem, lastUndo, onPreview } = props;
  const gt = useGT();
  const [draft, setDraft] = useState<FormDraft>(() => initialDraft(view));
  const [previewState, setPreviewState] = useState<{
    readonly key: string;
    readonly value: KinEngineAdjustPreview | null;
  } | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  const patch = buildPatch(view, draft);
  const patchKey = patch === null ? null : JSON.stringify(patch);
  const preview = patchKey !== null && previewState?.key === patchKey ? previewState.value : null;
  const previewing = patchKey !== null && online && previewState?.key !== patchKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounced server impact preview for the current hand-edited patch
  useEffect(() => {
    if (patch === null || patchKey === null || !online) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onPreview(view.version, patch).then((next) => {
        if (cancelled) return;
        setPreviewState({ key: patchKey, value: next });
      });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [onPreview, online, patch, patchKey, view.version]);

  const blocked = busy || !online || !may;
  const updateKind = (kindName: string, fn: (current: KindDraft) => KindDraft) => {
    setDraft((prev) => {
      const current = prev.kinds[kindName];
      if (current === undefined) return prev;
      return { ...prev, kinds: { ...prev.kinds, [kindName]: fn(current) } };
    });
  };
  const updateBlock = (key: string, fn: (current: BlockDraft) => BlockDraft) => {
    setDraft((prev) => {
      const current = prev.blocks[key];
      if (current === undefined) return prev;
      return { ...prev, blocks: { ...prev.blocks, [key]: fn(current) } };
    });
  };

  const submit = async (overDraft: boolean) => {
    if (patch === null) return;
    if (preview?.kind === "meaning" && view.draftWaits && !overDraft) {
      setConfirmOverwrite(true);
      return;
    }
    const ok = await props.onApply(view.version, patch, overDraft);
    if (ok) setPreviewState(null);
  };

  return (
    <div className="flex flex-col gap-5" style={SPACE_VARS} data-engine-adjust>
      <ManageNotice online={online} may={may} problem={problem} />

      {lastUndo !== null && lastUndo.version === view.version ? (
        <Alert ref={intoView} variant="success" data-engine-adjust-undo>
          <AlertTitle>{gt`Updated right away`}</AlertTitle>
          <AlertDescription>
            {lastUndo.summary[0] ?? gt`Display changes are live for everyone.`}
          </AlertDescription>
          <AlertAction>
            <Button
              size="xs"
              variant="outline"
              disabled={blocked}
              onClick={() => void props.onUndo(lastUndo.version, lastUndo.backTo)}
            >
              <RotateCcwIcon />
              {gt`Undo`}
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      <section className="flex flex-col gap-2">
        <SpaceHeading title={gt`Space name`} />
        <SpaceSurface className="flex flex-col gap-2 px-4 py-3.5">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="text-xs text-muted-foreground">{gt`Shown in the sidebar and page title`}</span>
            <Input
              value={draft.name}
              disabled={blocked}
              maxLength={80}
              aria-label={gt`Space name`}
              onChange={(event) => {
                props.onClearUndo();
                setDraft((prev) => ({ ...prev, name: event.target.value }));
              }}
            />
          </label>
        </SpaceSurface>
      </section>

      {view.kinds.map((kind) => {
        const kd = draft.kinds[kind.kind];
        if (kd === undefined) return null;
        return (
          <KindSection
            key={kind.kind}
            kind={kind}
            draft={kd}
            disabled={blocked}
            onChange={(fn) => {
              props.onClearUndo();
              updateKind(kind.kind, fn);
            }}
          />
        );
      })}

      {view.screens.length > 0 ? (
        <section className="flex flex-col gap-2.5">
          <SpaceHeading title={gt`Fields shown`} />
          <p className="text-xs text-muted-foreground">
            {gt`Pick which details appear on each list or page, and in what order.`}
          </p>
          {view.screens.map((screen) =>
            screen.blocks.map((block) => {
              const key = blockKey(screen.screen, block.id);
              const bd = draft.blocks[key];
              if (bd === undefined) return null;
              return (
                <BlockSection
                  key={key}
                  screenLabel={screen.label}
                  block={block}
                  draft={bd}
                  disabled={blocked}
                  onChange={(fn) => {
                    props.onClearUndo();
                    updateBlock(key, fn);
                  }}
                />
              );
            }),
          )}
        </section>
      ) : null}

      {patch !== null ? (
        <div
          className="sticky -bottom-8 z-10 -mx-6 -mb-8 flex flex-col gap-2.5 border-t border-border bg-card px-6 py-3.5 shadow-lg"
          data-engine-adjust-review
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SpaceHeading title={gt`Ready to save`} />
            {preview !== null ? (
              <Badge variant={preview.kind === "looks" ? "secondary" : "warning"}>
                {preview.kind === "looks"
                  ? gt`Display only: updates now`
                  : gt`Rules or steps: checks first`}
              </Badge>
            ) : null}
          </div>

          {preview !== null && preview.summary.length > 0 ? (
            <ul className="flex list-disc flex-col gap-1 ps-4 text-xs text-muted-foreground">
              {preview.summary.slice(0, 3).map((line) => (
                <li key={line} className="wrap-anywhere">
                  {line}
                </li>
              ))}
              {preview.summary.length > 3 ? (
                <li>{gt`${{ count: preview.summary.length - 3 }} more`}</li>
              ) : null}
            </ul>
          ) : null}

          {preview !== null && preview.impact.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {preview.impact.map((item) => (
                <Alert
                  key={`${item.kind}:${item.say}`}
                  variant={
                    item.severity === "block"
                      ? "error"
                      : item.severity === "warn"
                        ? "warning"
                        : "info"
                  }
                >
                  <AlertDescription>{item.say}</AlertDescription>
                </Alert>
              ))}
            </div>
          ) : null}

          {preview !== null && preview.problems.length > 0 && preview.impact.length === 0 ? (
            <Alert variant="error">
              <AlertDescription>{preview.problems[0]!.say}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setDraft(initialDraft(view));
                setPreviewState(null);
              }}
            >
              {gt`Discard`}
            </Button>
            <Button
              size="sm"
              disabled={blocked || previewing || preview === null || !preview.canApply}
              aria-busy={busy || previewing}
              onClick={() => void submit(false)}
            >
              {preview?.kind === "looks" ? gt`Save now` : gt`Make draft & check`}
            </Button>
          </div>
        </div>
      ) : null}

      <KinConfirm
        ask={
          confirmOverwrite
            ? {
                title: gt`Replace the waiting draft?`,
                detail: gt`There is already an unpublished draft of ${view.name}. Saving these settings replaces it.`,
                action: gt`Replace draft`,
              }
            : null
        }
        onConfirm={() => {
          setConfirmOverwrite(false);
          void submit(true);
        }}
        onClose={() => setConfirmOverwrite(false)}
      />
    </div>
  );
}

function KindSection(props: {
  readonly kind: KinEngineAdjustKind;
  readonly draft: KindDraft;
  readonly disabled: boolean;
  readonly onChange: (fn: (current: KindDraft) => KindDraft) => void;
}) {
  const { kind, draft, disabled, onChange } = props;
  const gt = useGT();
  const [newStep, setNewStep] = useState("");
  const [newChoices, setNewChoices] = useState<Readonly<Record<string, string>>>({});
  const [showLabels, setShowLabels] = useState(false);

  const keptStageIds = new Set(draft.stages.flatMap((s) => (s.id === undefined ? [] : [s.id])));
  const removedStagesWithRecords = kind.stages.filter(
    (s) => !keptStageIds.has(s.id) && s.records > 0,
  );
  const receivingStages = draft.stages.filter((s) => {
    if (s.id === undefined) return false;
    const orig = kind.stages.find((o) => o.id === s.id);
    return orig !== undefined && !orig.locks;
  });

  const editableChoiceFields = kind.fields.filter(
    (f) =>
      f.choices !== undefined &&
      !f.auto &&
      !(f.choices.length === 2 && f.choices.every((c) => c.id === "yes" || c.id === "no")),
  );

  return (
    <section className="flex flex-col gap-3" data-engine-adjust-kind={kind.kind}>
      <SpaceHeading title={kind.many} count={kind.records > 0 ? kind.records : null} />

      {/* Words */}
      <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5">
        <span className="text-xs font-medium text-muted-foreground">{gt`Words`}</span>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {gt`One`}
            <Input
              value={draft.one}
              disabled={disabled}
              maxLength={80}
              onChange={(e) => onChange((c) => ({ ...c, one: e.target.value }))}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {gt`Many`}
            <Input
              value={draft.many}
              disabled={disabled}
              maxLength={80}
              onChange={(e) => onChange((c) => ({ ...c, many: e.target.value }))}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {gt`Add button`}
            <Input
              value={draft.add}
              disabled={disabled}
              maxLength={80}
              onChange={(e) => onChange((c) => ({ ...c, add: e.target.value }))}
            />
          </label>
        </div>

        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          aria-expanded={showLabels}
          onClick={() => setShowLabels((open) => !open)}
        >
          {showLabels ? <ChevronDownIcon /> : <ChevronRightIcon />}
          {gt`Field and button labels`}
        </Button>

        {showLabels ? (
          <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3">
            {kind.fields.map((field) => (
              <div key={field.name} className="flex items-center gap-2">
                <span className="w-28 shrink-0 truncate text-xs text-muted-foreground">
                  {field.label}
                </span>
                <Input
                  value={draft.fieldLabels[field.name] ?? field.label}
                  disabled={disabled}
                  maxLength={80}
                  aria-label={gt`Label for ${field.label}`}
                  onChange={(e) =>
                    onChange((c) => ({
                      ...c,
                      fieldLabels: { ...c.fieldLabels, [field.name]: e.target.value },
                    }))
                  }
                />
              </div>
            ))}
            {kind.moves.map((move) => (
              <div key={move.id} className="flex items-center gap-2">
                <span className="w-28 shrink-0 truncate text-xs text-muted-foreground">
                  {move.label}
                </span>
                <Input
                  value={draft.moveLabels[move.id] ?? move.label}
                  disabled={disabled}
                  maxLength={80}
                  aria-label={gt`Button label for ${move.label}`}
                  onChange={(e) =>
                    onChange((c) => ({
                      ...c,
                      moveLabels: { ...c.moveLabels, [move.id]: e.target.value },
                    }))
                  }
                />
              </div>
            ))}
          </div>
        ) : null}
      </SpaceSurface>

      {/* Steps */}
      {kind.stages.length > 0 ? (
        <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-adjust-stages>
          <span className="text-xs font-medium text-muted-foreground">{gt`Steps`}</span>
          <ol className="flex flex-col gap-2">
            {draft.stages.map((stage, index) => {
              const orig = stage.id ? kind.stages.find((s) => s.id === stage.id) : undefined;
              const canRemove = draft.stages.length > 1 && (orig === undefined || !orig.pinned);
              return (
                <li key={stage.key} className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center">
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || index === 0}
                      aria-label={gt`Move ${stage.label} up`}
                      onClick={() =>
                        onChange((c) => ({ ...c, stages: reorder(c.stages, index, -1) }))
                      }
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || index === draft.stages.length - 1}
                      aria-label={gt`Move ${stage.label} down`}
                      onClick={() =>
                        onChange((c) => ({ ...c, stages: reorder(c.stages, index, 1) }))
                      }
                    >
                      <ArrowDownIcon />
                    </Button>
                  </div>
                  <Input
                    className="min-w-0 flex-1"
                    value={stage.label}
                    disabled={disabled}
                    maxLength={80}
                    aria-label={gt`Step name`}
                    onChange={(e) =>
                      onChange((c) => ({
                        ...c,
                        stages: c.stages.map((one, idx) =>
                          idx === index ? { ...one, label: e.target.value } : one,
                        ),
                      }))
                    }
                  />
                  {orig !== undefined && orig.records > 0 ? (
                    <Badge variant="secondary">{orig.records}</Badge>
                  ) : null}
                  {orig?.pinned ? (
                    orig.pinnedReason ? (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span className="cursor-default text-xs text-muted-foreground">
                              {gt`Stays`}
                            </span>
                          }
                        />
                        <TooltipPopup>{orig.pinnedReason}</TooltipPopup>
                      </Tooltip>
                    ) : (
                      <span className="text-xs text-muted-foreground">{gt`Stays`}</span>
                    )
                  ) : (
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || !canRemove}
                      aria-label={gt`Remove ${stage.label}`}
                      onClick={() => {
                        onChange((c) => {
                          const nextStages = c.stages.filter((_, idx) => idx !== index);
                          const nextMoves = { ...c.stageMoves };
                          if (orig && orig.records > 0) {
                            const defaultTo = nextStages.find((s) => {
                              if (!s.id) return false;
                              const info = kind.stages.find((k) => k.id === s.id);
                              return info?.canReceive === true;
                            })?.id;
                            if (defaultTo) nextMoves[orig.id] = defaultTo;
                          }
                          return { ...c, stages: nextStages, stageMoves: nextMoves };
                        });
                      }}
                    >
                      <XIcon />
                    </Button>
                  )}
                </li>
              );
            })}
          </ol>

          <div className="flex items-center gap-2">
            <Input
              value={newStep}
              disabled={disabled || draft.stages.length >= 20}
              maxLength={80}
              placeholder={gt`Add a step`}
              aria-label={gt`New step name`}
              onChange={(e) => setNewStep(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                const label = newStep.trim();
                if (!label) return;
                e.preventDefault();
                onChange((c) => {
                  const firstDone = c.stages.findIndex(
                    (s) => s.id !== undefined && kind.stages.find((o) => o.id === s.id)?.done,
                  );
                  const entry: StageItem = { key: `new:${Date.now()}:${label}`, label };
                  const next = [...c.stages];
                  if (firstDone === -1) next.push(entry);
                  else next.splice(firstDone, 0, entry);
                  return { ...c, stages: next };
                });
                setNewStep("");
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || !newStep.trim() || draft.stages.length >= 20}
              onClick={() => {
                const label = newStep.trim();
                if (!label) return;
                onChange((c) => {
                  const firstDone = c.stages.findIndex(
                    (s) => s.id !== undefined && kind.stages.find((o) => o.id === s.id)?.done,
                  );
                  const entry: StageItem = { key: `new:${Date.now()}:${label}`, label };
                  const next = [...c.stages];
                  if (firstDone === -1) next.push(entry);
                  else next.splice(firstDone, 0, entry);
                  return { ...c, stages: next };
                });
                setNewStep("");
              }}
            >
              <PlusIcon />
              {gt`Add`}
            </Button>
          </div>

          {removedStagesWithRecords.map((removed) => {
            const chosen = draft.stageMoves[removed.id] ?? "";
            const chosenLabel =
              receivingStages.find((s) => s.id === chosen)?.label ?? gt`Pick a step`;
            return (
              <div
                key={removed.id}
                className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3"
                data-engine-stage-move={removed.id}
              >
                <p className="text-xs text-foreground">
                  {gt`${{ count: removed.records }} ${{ what: (removed.records === 1 ? kind.one : kind.many).toLowerCase() }} at “${{ step: removed.label }}”. Move to:`}
                </p>
                <Select
                  value={chosen}
                  disabled={disabled}
                  onValueChange={(value) => {
                    if (typeof value !== "string") return;
                    onChange((c) => ({
                      ...c,
                      stageMoves: { ...c.stageMoves, [removed.id]: value },
                    }));
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Move records from ${removed.label} to`}>
                    <SelectValue>{chosenLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {receivingStages.map((target) => (
                      <SelectItem key={target.id!} value={target.id!}>
                        {target.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            );
          })}
        </SpaceSurface>
      ) : null}

      {/* Choices */}
      {editableChoiceFields.map((field) => {
        const state = draft.choices[field.name];
        const origChoices = field.choices ?? [];
        if (state === undefined) return null;
        const kept = new Set(state.options);
        const removedWithRecords = origChoices.filter((c) => !kept.has(c.id) && c.records > 0);
        const typed = newChoices[field.name] ?? "";
        return (
          <SpaceSurface
            key={field.name}
            className="flex flex-col gap-3 px-4 py-3.5"
            data-engine-adjust-choice={field.name}
          >
            <span className="text-xs font-medium text-muted-foreground">
              {gt`Choices: ${field.label}`}
            </span>
            <ul className="flex flex-col gap-1.5">
              {state.options.map((opt, index) => {
                const orig = origChoices.find((c) => c.id === opt);
                const canRemove = state.options.length > 1 && (orig === undefined || !orig.pinned);
                return (
                  <li key={opt} className="flex items-center gap-1.5">
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || index === 0}
                      aria-label={gt`Move ${opt} up`}
                      onClick={() =>
                        onChange((c) => ({
                          ...c,
                          choices: {
                            ...c.choices,
                            [field.name]: { options: reorder(state.options, index, -1) },
                          },
                        }))
                      }
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || index === state.options.length - 1}
                      aria-label={gt`Move ${opt} down`}
                      onClick={() =>
                        onChange((c) => ({
                          ...c,
                          choices: {
                            ...c.choices,
                            [field.name]: { options: reorder(state.options, index, 1) },
                          },
                        }))
                      }
                    >
                      <ArrowDownIcon />
                    </Button>
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">{opt}</span>
                    {orig !== undefined && orig.records > 0 ? (
                      <Badge variant="secondary">{orig.records}</Badge>
                    ) : null}
                    {orig?.pinned ? (
                      orig.pinnedReason ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="cursor-default text-xs text-muted-foreground">
                                {gt`Stays`}
                              </span>
                            }
                          />
                          <TooltipPopup>{orig.pinnedReason}</TooltipPopup>
                        </Tooltip>
                      ) : (
                        <span className="text-xs text-muted-foreground">{gt`Stays`}</span>
                      )
                    ) : (
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        disabled={disabled || !canRemove}
                        aria-label={gt`Remove ${opt}`}
                        onClick={() => {
                          onChange((c) => {
                            const nextOpts = state.options.filter((_, idx) => idx !== index);
                            const nextMoves = { ...c.choiceMoves };
                            if (orig && orig.records > 0) {
                              nextMoves[choiceMoveKey(field.name, opt)] = field.need
                                ? (nextOpts[0] ?? null)
                                : null;
                            }
                            return {
                              ...c,
                              choices: { ...c.choices, [field.name]: { options: nextOpts } },
                              choiceMoves: nextMoves,
                            };
                          });
                        }}
                      >
                        <XIcon />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="flex items-center gap-2">
              <Input
                value={typed}
                disabled={disabled || state.options.length >= 40}
                maxLength={80}
                placeholder={gt`Add a choice`}
                aria-label={gt`New choice for ${field.label}`}
                onChange={(e) =>
                  setNewChoices((prev) => ({ ...prev, [field.name]: e.target.value }))
                }
              />
              <Button
                size="sm"
                variant="outline"
                disabled={disabled || !typed.trim() || state.options.includes(typed.trim())}
                onClick={() => {
                  const next = typed.trim();
                  if (!next) return;
                  onChange((c) => ({
                    ...c,
                    choices: {
                      ...c.choices,
                      [field.name]: { options: [...state.options, next] },
                    },
                  }));
                  setNewChoices((prev) => ({ ...prev, [field.name]: "" }));
                }}
              >
                <PlusIcon />
                {gt`Add`}
              </Button>
            </div>

            {removedWithRecords.map((removed) => {
              const key = choiceMoveKey(field.name, removed.id);
              const chosen = draft.choiceMoves[key];
              const selectValue = chosen === null ? "__clear__" : (chosen ?? "");
              return (
                <div
                  key={removed.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3"
                >
                  <p className="text-xs text-foreground">
                    {gt`${{ count: removed.records }} ${{ what: (removed.records === 1 ? kind.one : kind.many).toLowerCase() }} have “${{ choice: removed.id }}”. Change to:`}
                  </p>
                  <Select
                    value={selectValue}
                    disabled={disabled}
                    onValueChange={(value) => {
                      if (typeof value !== "string") return;
                      onChange((c) => ({
                        ...c,
                        choiceMoves: {
                          ...c.choiceMoves,
                          [key]: value === "__clear__" ? null : value,
                        },
                      }));
                    }}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue>
                        {chosen === null ? gt`Leave blank` : (chosen ?? gt`Pick a choice`)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {!field.need ? (
                        <SelectItem value="__clear__">{gt`Leave blank`}</SelectItem>
                      ) : null}
                      {state.options.map((opt) => (
                        <SelectItem key={opt} value={opt}>
                          {opt}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              );
            })}
          </SpaceSurface>
        );
      })}

      {/* Numbers in rules */}
      {kind.numbers.length > 0 ? (
        <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-adjust-numbers>
          <span className="text-xs font-medium text-muted-foreground">{gt`Numbers in rules`}</span>
          {kind.numbers.map((num) => {
            const state = draft.numbers[num.id] ?? { value: String(num.value), say: num.say };
            return (
              <div
                key={num.id}
                className="flex flex-col gap-2 border-b border-border/50 pb-3 last:border-0 last:pb-0"
              >
                <p className="text-sm text-foreground wrap-anywhere">{num.label}</p>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    className="w-28"
                    value={state.value}
                    disabled={disabled}
                    aria-label={num.label}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      onChange((c) => {
                        const prevSay = c.numbers[num.id]?.say ?? num.say;
                        const autoSay =
                          prevSay !== undefined &&
                          num.say !== undefined &&
                          prevSay === num.say &&
                          new RegExp(`\\b${num.value}\\b`).test(num.say) &&
                          nextVal.trim() !== ""
                            ? num.say.replace(new RegExp(`\\b${num.value}\\b`), nextVal.trim())
                            : prevSay;
                        return {
                          ...c,
                          numbers: {
                            ...c.numbers,
                            [num.id]: { value: nextVal, say: autoSay },
                          },
                        };
                      });
                    }}
                  />
                  {num.unit ? (
                    <span className="text-xs text-muted-foreground">{num.unit}</span>
                  ) : null}
                </div>
                {num.say !== undefined ? (
                  <Input
                    value={state.say ?? ""}
                    disabled={disabled}
                    maxLength={200}
                    aria-label={gt`Message when this rule stops someone`}
                    onChange={(e) =>
                      onChange((c) => ({
                        ...c,
                        numbers: {
                          ...c.numbers,
                          [num.id]: { value: state.value, say: e.target.value },
                        },
                      }))
                    }
                  />
                ) : null}
              </div>
            );
          })}
        </SpaceSurface>
      ) : null}
    </section>
  );
}

function BlockSection(props: {
  readonly screenLabel: string;
  readonly block: KinEngineAdjustBlock;
  readonly draft: BlockDraft;
  readonly disabled: boolean;
  readonly onChange: (fn: (current: BlockDraft) => BlockDraft) => void;
}) {
  const { screenLabel, block, draft, disabled, onChange } = props;
  const gt = useGT();
  const labels = new Map(block.available.map((item) => [item.name, item.label]));
  const hidden = block.available.filter((item) => !draft.shown.includes(item.name));

  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-adjust-block={block.id}>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">
          {block.mode === "list" ? gt`${screenLabel} · list` : gt`${screenLabel} · details`}
        </span>
        <Input
          value={draft.label}
          disabled={disabled}
          maxLength={80}
          aria-label={gt`Section title`}
          onChange={(e) => onChange((c) => ({ ...c, label: e.target.value }))}
        />
      </div>

      <ol className="flex flex-col gap-1">
        {draft.shown.map((fieldName, index) => {
          const label = labels.get(fieldName) ?? fieldName;
          return (
            <li key={fieldName} className="flex items-center gap-1.5">
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={disabled || index === 0}
                aria-label={gt`Move ${label} up`}
                onClick={() => onChange((c) => ({ ...c, shown: reorder(c.shown, index, -1) }))}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={disabled || index === draft.shown.length - 1}
                aria-label={gt`Move ${label} down`}
                onClick={() => onChange((c) => ({ ...c, shown: reorder(c.shown, index, 1) }))}
              >
                <ArrowDownIcon />
              </Button>
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">{label}</span>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={disabled || draft.shown.length <= 1}
                aria-label={gt`Hide ${label}`}
                onClick={() =>
                  onChange((c) => ({ ...c, shown: c.shown.filter((one) => one !== fieldName) }))
                }
              >
                <XIcon />
              </Button>
            </li>
          );
        })}
      </ol>

      {hidden.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 border-t border-border/50 pt-2.5">
          {hidden.map((item) => (
            <Button
              key={item.name}
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => onChange((c) => ({ ...c, shown: [...c.shown, item.name] }))}
            >
              <PlusIcon />
              {item.label}
            </Button>
          ))}
        </div>
      ) : null}
    </SpaceSurface>
  );
}
