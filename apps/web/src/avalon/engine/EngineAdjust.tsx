import { EngineNewerReady } from "./EngineNewerReady";
import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  AVALON_ENGINE_MANAGE_COPY,
  avalonAdjustMovedSays,
  avalonAdjustReplaceAsk,
} from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  AVALON_ADJUST_CHOICES_MOST,
  AVALON_ADJUST_STEPS_MOST,
  avalonAddChoice,
  avalonAddStep,
  avalonAdjustBlockKey,
  avalonAdjustChoiceKey,
  avalonChoiceFields,
  avalonChoiceLabel,
  avalonChoicesLeft,
  avalonMayAddChoice,
  avalonNumberRule,
  avalonMoved,
  avalonRemoveChoice,
  avalonRemoveStep,
  avalonSetNumber,
  avalonStepsLeft,
  type AvalonAdjustBlockEdits,
  type AvalonAdjustKindEdits,
} from "@t3tools/client-runtime/avalon/engine/adjustEdit";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_CARD_BAR_COPY } from "@t3tools/client-runtime/avalon/avalonCardBar";
import {
  useAvalonAdjustForm,
  type AvalonAdjustUnknown,
} from "@t3tools/client-runtime/avalon/engine/adjustForm";
import { makeAvalonEngineAdjustHooks } from "@t3tools/client-runtime/avalon/engine/adjustHooks";
import type {
  AvalonEngineAdjustBlock,
  AvalonEngineAdjustKind,
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustPreview,
  AvalonEngineAdjustView,
} from "@t3tools/contracts/avalonEngineAdjust";
import { useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  LockIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { AvalonConfirm } from "../AvalonConfirm";
import { avalonHookApp } from "../avalonHookApp";
import { SPACE_VARS, SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { EngineManagePartProps } from "./engineHost";
import { EngineIconPick } from "./EngineIconPick";
import { intoView, ManageGap, ManageNotice } from "./engineManageParts";
import { useAvalonEngineVersions } from "./avalonEngineGovernHooks";
import { avalonEngineHooks } from "./avalonEngineHooks";
import { mayShowAgain } from "./mayShowAgain";

const { useAvalonEngineAdjust } = makeAvalonEngineAdjustHooks(avalonHookApp, {
  ...avalonEngineHooks,
  mayShow: mayShowAgain,
});

/** Hand-editing a Space's words, stages, choices, rule numbers, and fields shown. */
export function EngineAdjust(
  props: EngineManagePartProps & {
    /** Opens the change that waits, at the revision just made or 0. */
    readonly onReview: (made: number) => void;
    readonly onTyped?: ((typed: boolean) => void) | undefined;
  },
) {
  const { target, space, online } = props;
  const adjust = useAvalonEngineAdjust(target, space.space);
  const { versions } = useAvalonEngineVersions(target, space.space);
  const [lastUndo, setLastUndo] = useState<{
    readonly version: number;
    readonly backTo: number;
    readonly summary: ReadonlyArray<string>;
  } | null>(null);

  if (adjust.view._tag !== "ready")
    return (
      <ManageGap target={target} state={adjust.view} online={online} onRetry={adjust.refresh} />
    );

  const view = adjust.view.value;
  return (
    <EngineAdjustEditor
      key={view.space}
      view={view}
      by={
        versions._tag === "ready"
          ? versions.value.versions.find((one) => one.version === view.version)?.by.name
          : undefined
      }
      online={online}
      may={adjust.may}
      busy={adjust.busy}
      problem={adjust.problem}
      lastUndo={lastUndo}
      onClearUndo={() => setLastUndo(null)}
      onUndo={async (version, backTo) => {
        const done = await adjust.undo(version, backTo);
        if (done?._tag === "live") setLastUndo(null);
      }}
      review={<EngineNewerReady {...props} />}
      onTyped={props.onTyped}
      onPreview={adjust.preview}
      onApply={async (version, patch) => {
        const done = await adjust.apply(version, patch);
        if (done === null) return false;
        props.onTyped?.(false);
        if (done._tag === "applied") {
          setLastUndo({ version: done.version, backTo: done.undoFrom, summary: done.summary });
          return true;
        }
        setLastUndo(null);
        props.onReview(done.draft.savedAt ?? 0);
        return true;
      }}
    />
  );
}

export function EngineAdjustEditor(props: {
  readonly view: AvalonEngineAdjustView;
  /** Who put the version in `view` live, once that is read. */
  readonly by?: string | undefined;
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
  readonly review?: React.ReactNode;
  readonly onTyped?: ((typed: boolean) => void) | undefined;
  readonly onUndo: (version: number, backTo: number) => Promise<void>;
  readonly onPreview: (
    version: number,
    patch: AvalonEngineAdjustPatch,
  ) => Promise<AvalonEngineAdjustPreview | AvalonAdjustUnknown>;
  readonly onApply: (version: number, patch: AvalonEngineAdjustPatch) => Promise<boolean>;
}) {
  const { view, online, may, busy, problem, lastUndo, onPreview } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const form = useAvalonAdjustForm({ view, online, preview: onPreview });
  const { edits: draft, patch, preview, asking: previewing, replaces } = form;
  /** The version they were asked about. Another one since is asked about anew. */
  const [asking, setAsking] = useState<number | null>(null);
  const dirty = patch !== null;
  const reportTyped = useEffectEvent((next: boolean) => props.onTyped?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- informs the enclosing sheet whether closing would lose unsaved Space settings
  useEffect(() => {
    reportTyped(dirty);
    return () => reportTyped(false);
  }, [dirty]);

  const blocked = busy || !online || !may;
  const moved =
    form.moved === null ? null : avalonAdjustMovedSays(form.moved, props.by ?? null, locale, m);

  /** One change waits at a time, and nobody's is written over from here. */
  const held = preview?.kind === "meaning" && view.draftWaits;

  const submit = async () => {
    if (patch !== null && (await props.onApply(view.version, patch))) form.saved();
  };

  return (
    <div className="flex flex-col gap-5" style={SPACE_VARS} data-engine-adjust>
      <ManageNotice online={online} may={may} problem={problem} />

      {moved === null ? null : (
        <Alert ref={intoView} variant="warning" role="alert" data-engine-adjust-moved>
          <AlertTitle>{moved.title}</AlertTitle>
          <AlertDescription>{moved.detail}</AlertDescription>
          <AlertAction>
            <Button size="xs" variant="outline" onClick={form.readMoved}>
              {m(AVALON_CARD_BAR_COPY.dismiss)}
            </Button>
          </AlertAction>
        </Alert>
      )}
      {props.review}
      {lastUndo !== null && lastUndo.version === view.version ? (
        <Alert ref={intoView} variant="success" data-engine-adjust-undo>
          <AlertTitle>{m(AVALON_ENGINE_MANAGE_COPY.updatedForEveryone)}</AlertTitle>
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
        <SpaceHeading title={m(AVALON_ENGINE_MANAGE_COPY.nameAndIcon)} />
        <SpaceSurface className="flex flex-col gap-2 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <EngineIconPick
              icon={draft.icon}
              disabled={blocked}
              onPick={(icon) => {
                props.onClearUndo();
                form.set({ icon });
              }}
            />
            <Input
              value={draft.name}
              disabled={blocked}
              maxLength={80}
              aria-label={gt`Space name`}
              onChange={(event) => {
                props.onClearUndo();
                form.set({ name: event.target.value });
              }}
            />
          </div>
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
              form.setKind(kind.kind, fn);
            }}
          />
        );
      })}

      {view.screens.length > 0 ? (
        <section className="flex flex-col gap-2.5">
          <SpaceHeading title={gt`Fields shown`} />
          {view.screens.map((screen) =>
            screen.blocks.map((block) => {
              const key = avalonAdjustBlockKey(screen.screen, block.id);
              const bd = draft.blocks[key];
              if (bd === undefined) return null;
              return (
                <BlockSection
                  key={key}
                  screenLabel={screen.label}
                  block={block}
                  draft={bd}
                  disabled={blocked}
                  onChange={(next) => {
                    props.onClearUndo();
                    form.setBlock(screen.screen, block.id, next);
                  }}
                />
              );
            }),
          )}
        </section>
      ) : null}

      {patch !== null ? (
        <div
          className="sticky -bottom-8 z-10 -mx-6 -mb-8 flex max-h-[60dvh] flex-col gap-2.5 overflow-y-auto border-t border-border bg-card px-6 py-3.5 shadow-lg"
          data-engine-adjust-review
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SpaceHeading title={gt`Ready to save`} />
            {preview !== null ? (
              <Badge variant={preview.kind === "looks" ? "secondary" : "warning"}>
                {preview.kind === "looks"
                  ? gt`Display only: updates for everyone now`
                  : gt`Changes how it works: read it first`}
              </Badge>
            ) : null}
          </div>

          {preview !== null && preview.summary.length > 0 ? (
            <ul className="flex list-disc flex-col gap-1 ps-4 text-xs text-muted-foreground">
              {preview.summary.map((line) => (
                <li key={line} className="wrap-anywhere">
                  {line}
                </li>
              ))}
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

          {(preview?.problems ?? [])
            .filter(({ say }) => !preview?.impact.some((item) => item.say === say))
            .map(({ place, say }) => (
              <Alert key={`${place}:${say}`} variant="error">
                <AlertDescription>{say}</AlertDescription>
              </Alert>
            ))}

          {form.unknown !== null ? (
            <Alert variant="warning">
              <AlertDescription>{form.unknown}</AlertDescription>
              <AlertAction>
                <Button size="xs" variant="outline" onClick={form.again}>
                  {m(AVALON_RETRY)}
                </Button>
              </AlertAction>
            </Alert>
          ) : null}

          {held ? (
            <Alert variant="info">
              <AlertDescription>{m(AVALON_ENGINE_CHANGE_COPY.waitsStopsSaving)}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={form.reset}>
              {gt`Discard`}
            </Button>
            <Button
              size="sm"
              disabled={blocked || held || previewing || preview === null || !preview.canApply}
              aria-busy={busy || previewing}
              onClick={() => (replaces === null ? void submit() : setAsking(view.version))}
            >
              {preview?.kind === "looks" ? gt`Save` : m(AVALON_ENGINE_CHANGE_COPY.review)}
            </Button>
          </div>
        </div>
      ) : null}
      <AvalonConfirm
        ask={
          asking !== view.version || replaces === null
            ? null
            : avalonAdjustReplaceAsk(replaces, props.by ?? null, locale, m)
        }
        onConfirm={() => void submit()}
        onClose={() => setAsking(null)}
      />
    </div>
  );
}

function KindSection(props: {
  readonly kind: AvalonEngineAdjustKind;
  readonly draft: AvalonAdjustKindEdits;
  readonly disabled: boolean;
  readonly onChange: (fn: (current: AvalonAdjustKindEdits) => AvalonAdjustKindEdits) => void;
}) {
  const { kind, draft, disabled, onChange } = props;
  const gt = useGT();
  const m = useMessages();
  const [showLabels, setShowLabels] = useState(false);

  const { removed: removedStages, takes } = avalonStepsLeft(kind, draft);
  const { newStep } = draft;
  const addStep = () => onChange((c) => avalonAddStep(kind, c));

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
          {m(AVALON_ENGINE_MANAGE_COPY.fieldAndButtonLabels)}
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
          <span className="text-xs font-medium text-muted-foreground">{gt`Stages`}</span>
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
                        onChange((c) => ({ ...c, stages: avalonMoved(c.stages, index, index - 1) }))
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
                        onChange((c) => ({ ...c, stages: avalonMoved(c.stages, index, index + 1) }))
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
                    aria-label={gt`${{ kind: kind.many }}, stage ${{ number: index + 1 }}`}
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
                    <Stays reason={orig.pinnedReason} />
                  ) : (
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || !canRemove}
                      aria-label={gt`Remove ${stage.label}`}
                      onClick={() => onChange((c) => avalonRemoveStep(kind, c, stage.key))}
                    >
                      <XIcon />
                    </Button>
                  )}
                </li>
              );
            })}
          </ol>

          <WhyStays all={kind.stages} />

          <div className="flex items-center gap-2">
            <Input
              value={newStep}
              disabled={disabled || draft.stages.length >= AVALON_ADJUST_STEPS_MOST}
              maxLength={80}
              placeholder={gt`Add a stage`}
              aria-label={gt`${{ kind: kind.many }}, new stage`}
              onChange={(e) => {
                const words = e.target.value;
                onChange((c) => ({ ...c, newStep: words }));
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || !newStep.trim()) return;
                e.preventDefault();
                addStep();
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={
                disabled || !newStep.trim() || draft.stages.length >= AVALON_ADJUST_STEPS_MOST
              }
              onClick={addStep}
            >
              <PlusIcon />
              {gt`Add`}
            </Button>
          </div>

          {removedStages.map((removed) => {
            const chosen = draft.stageMoves[removed.id] ?? "";
            const chosenLabel = takes.find((s) => s.id === chosen)?.label ?? gt`Pick a stage`;
            return (
              <div
                key={removed.id}
                className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3"
                data-engine-stage-move={removed.id}
              >
                <p className="text-xs text-foreground">
                  {gt`${{ count: removed.records }} ${{ what: (removed.records === 1 ? kind.one : kind.many).toLowerCase() }} at “${{ stage: removed.label }}”. Move to:`}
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
                    {takes.map((target) => (
                      <SelectItem key={target.id} value={target.id}>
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
      {avalonChoiceFields(kind).map((field) => {
        const options = draft.choices[field.name];
        const origChoices = field.choices ?? [];
        if (options === undefined) return null;
        const setOptions = (next: ReadonlyArray<string>) =>
          onChange((c) => ({ ...c, choices: { ...c.choices, [field.name]: next } }));
        const typed = draft.newChoices[field.name] ?? "";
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
              {options.map((opt, index) => {
                const orig = origChoices.find((c) => c.id === opt);
                const canRemove = options.length > 1 && (orig === undefined || !orig.pinned);
                return (
                  <li key={opt} className="flex items-center gap-1.5">
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || index === 0}
                      aria-label={gt`Move ${avalonChoiceLabel(field, opt)} up`}
                      onClick={() => setOptions(avalonMoved(options, index, index - 1))}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || index === options.length - 1}
                      aria-label={gt`Move ${avalonChoiceLabel(field, opt)} down`}
                      onClick={() => setOptions(avalonMoved(options, index, index + 1))}
                    >
                      <ArrowDownIcon />
                    </Button>
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                      {avalonChoiceLabel(field, opt)}
                    </span>
                    {orig !== undefined && orig.records > 0 ? (
                      <Badge variant="secondary">{orig.records}</Badge>
                    ) : null}
                    {orig?.pinned ? (
                      <Stays reason={orig.pinnedReason} />
                    ) : (
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        disabled={disabled || !canRemove}
                        aria-label={gt`Remove ${avalonChoiceLabel(field, opt)}`}
                        onClick={() => onChange((c) => avalonRemoveChoice(field, c, opt))}
                      >
                        <XIcon />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>

            <WhyStays all={origChoices} />

            <div className="flex items-center gap-2">
              <Input
                value={typed}
                disabled={disabled || options.length >= AVALON_ADJUST_CHOICES_MOST}
                maxLength={80}
                placeholder={gt`Add a choice`}
                aria-label={gt`New choice for ${field.label}`}
                onChange={(e) => {
                  const words = e.target.value;
                  onChange((c) => ({
                    ...c,
                    newChoices: { ...c.newChoices, [field.name]: words },
                  }));
                }}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={disabled || !avalonMayAddChoice(options, typed)}
                onClick={() => onChange((c) => avalonAddChoice(field, c))}
              >
                <PlusIcon />
                {gt`Add`}
              </Button>
            </div>

            {avalonChoicesLeft(field, draft).map((removed) => {
              const key = avalonAdjustChoiceKey(field.name, removed.id);
              const chosen = draft.choiceMoves[key];
              const selectValue = chosen === null ? "__clear__" : (chosen ?? "");
              return (
                <div
                  key={removed.id}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3"
                >
                  <p className="text-xs text-foreground">
                    {gt`${{ count: removed.records }} ${{ what: (removed.records === 1 ? kind.one : kind.many).toLowerCase() }} have “${{ choice: avalonChoiceLabel(field, removed.id) }}”. Change to:`}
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
                        {chosen === null
                          ? gt`Leave blank`
                          : chosen === undefined
                            ? gt`Pick a choice`
                            : avalonChoiceLabel(field, chosen)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {!field.need ? (
                        <SelectItem value="__clear__">{gt`Leave blank`}</SelectItem>
                      ) : null}
                      {options.map((opt) => (
                        <SelectItem key={opt} value={opt}>
                          {avalonChoiceLabel(field, opt)}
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
            const rule = avalonNumberRule(kind, num);
            return (
              <div
                key={num.id}
                className="flex flex-col gap-2 border-b border-border/50 pb-3 last:border-0 last:pb-0"
              >
                <p className="text-sm text-foreground wrap-anywhere">{num.label}</p>
                {rule === undefined ? null : (
                  <p className="text-xs text-muted-foreground wrap-anywhere">{rule}</p>
                )}
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    className="w-28"
                    value={state.value}
                    disabled={disabled}
                    aria-label={num.label}
                    onChange={(e) => onChange((c) => avalonSetNumber(num, c, e.target.value))}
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
  readonly block: AvalonEngineAdjustBlock;
  readonly draft: AvalonAdjustBlockEdits;
  readonly disabled: boolean;
  readonly onChange: (next: Partial<AvalonAdjustBlockEdits>) => void;
}) {
  const { screenLabel, block, draft, disabled, onChange } = props;
  const gt = useGT();
  const labels = new Map(block.available.map((item) => [item.name, item.label]));
  const hidden = block.available.filter((item) => !draft.shown.includes(item.name));

  return (
    <SpaceSurface className="flex flex-col px-4 py-2" data-engine-adjust-block={block.id}>
      <Collapsible>
        <CollapsibleTrigger className="group flex min-h-8 w-full items-center gap-2 rounded-md text-start text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronRightIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none"
          />
          <span className="min-w-0 truncate">{draft.label.trim() || block.label}</span>
          <span className="ms-auto min-w-0 truncate text-xs font-normal text-muted-foreground">
            {block.mode === "list" ? gt`${screenLabel} · list` : gt`${screenLabel} · details`}
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="flex flex-col gap-3 pt-2 pb-1.5">
            <Input
              value={draft.label}
              disabled={disabled}
              maxLength={80}
              aria-label={gt`Section title`}
              onChange={(e) => onChange({ label: e.target.value })}
            />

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
                      onClick={() =>
                        onChange({ shown: avalonMoved(draft.shown, index, index - 1) })
                      }
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      disabled={disabled || index === draft.shown.length - 1}
                      aria-label={gt`Move ${label} down`}
                      onClick={() =>
                        onChange({ shown: avalonMoved(draft.shown, index, index + 1) })
                      }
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
                        onChange({ shown: draft.shown.filter((one) => one !== fieldName) })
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
                    onClick={() => onChange({ shown: [...draft.shown, item.name] })}
                  >
                    <PlusIcon />
                    {item.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </SpaceSurface>
  );
}

/** In place of the cross on what can't be taken out. */
function Stays(props: { readonly reason: string | undefined }) {
  const gt = useGT();
  const why = props.reason === undefined ? gt`Stays` : gt`Stays: ${{ reason: props.reason }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={why}
            className="flex size-6 shrink-0 items-center justify-center text-muted-foreground/60"
          >
            <LockIcon aria-hidden className="size-3.5" />
          </span>
        }
      />
      <TooltipPopup>{why}</TooltipPopup>
    </Tooltip>
  );
}

/** What the locks mean, said once under the list. */
function WhyStays(props: {
  readonly all: ReadonlyArray<{
    readonly pinned: boolean;
    readonly pinnedReason?: string | undefined;
  }>;
}) {
  const gt = useGT();
  const kept = props.all.filter((one) => one.pinned);
  if (kept.length === 0) return null;
  const reasons = [...new Set(kept.flatMap((one) => one.pinnedReason ?? []))].join(", ");
  return (
    <p className="text-xs text-muted-foreground">
      {reasons === ""
        ? gt`The locked ones stay. You can still rename and reorder them.`
        : gt`The locked ones stay: ${{ reasons }}.`}
    </p>
  );
}
