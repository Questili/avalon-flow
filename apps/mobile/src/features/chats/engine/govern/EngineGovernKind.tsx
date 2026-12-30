import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  AVALON_ADJUST_CHOICES_MOST,
  AVALON_ADJUST_STEPS_MOST,
  avalonAddChoice,
  avalonAddStep,
  avalonAdjustChoiceKey,
  avalonChoiceLabel,
  avalonChoiceFields,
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
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import { avalonReadNumber } from "@t3tools/client-runtime/avalon/engine/forms";
import type {
  AvalonEngineAdjustBlock,
  AvalonEngineAdjustField,
  AvalonEngineAdjustKind,
  AvalonEngineAdjustNumber,
} from "@t3tools/contracts/avalonEngineAdjust";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { IconButton } from "../../../../components/ui/IconButton";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { AvalonDragRows } from "../../components/AvalonDragRows";
import { AvalonListPickRow } from "../../components/AvalonListPickRow";
import { AvalonFoldRow, AvalonWorkTextField } from "../../components/AvalonWorkPieces";

const BLANK = "blank";

interface PartProps {
  readonly kind: AvalonEngineAdjustKind;
  readonly edits: AvalonAdjustKindEdits;
  readonly disabled: boolean;
  readonly onChange: (next: (was: AvalonAdjustKindEdits) => AvalonAdjustKindEdits) => void;
}

const nounOf = (kind: AvalonEngineAdjustKind, count: number) =>
  (count === 1 ? kind.one : kind.many).toLowerCase();

/** One kind of record: its words, steps, choices and the numbers in its rules, each folded away. */
export function EngineGovernKind(props: PartProps) {
  const { kind, edits } = props;
  const gt = useGT();
  const m = useMessages();
  const labels = kind.fields.length + kind.moves.length;
  return (
    <ListSection title={kind.records > 0 ? `${kind.many} · ${kind.records}` : kind.many}>
      <AvalonFoldRow title={gt`Words`} summary={[edits.one, edits.many, edits.add].join(", ")}>
        <Words {...props} />
      </AvalonFoldRow>
      {labels === 0 ? null : (
        <AvalonFoldRow
          title={m(AVALON_ENGINE_MANAGE_COPY.fieldAndButtonLabels)}
          summary={gt`${plural(
            { count: labels },
            {
              one: part`${{ count: labels }} label`,
              other: part`${{ count: labels }} labels`,
            },
          )}`}
        >
          <Labels {...props} />
        </AvalonFoldRow>
      )}
      {kind.stages.length === 0 ? null : (
        <AvalonFoldRow
          title={gt`Stages`}
          summary={edits.stages
            .map((one) => one.label.trim())
            .filter(Boolean)
            .join(", ")}
        >
          <Steps {...props} />
        </AvalonFoldRow>
      )}
      {avalonChoiceFields(kind).map((field) => (
        <AvalonFoldRow
          key={field.name}
          title={gt`Choices: ${field.label}`}
          summary={(edits.choices[field.name] ?? []).join(", ")}
        >
          <Choices {...props} field={field} />
        </AvalonFoldRow>
      ))}
      {kind.numbers.length === 0 ? null : (
        <AvalonFoldRow
          title={gt`Numbers in rules`}
          summary={[...new Set(kind.numbers.map((one) => one.label))].join(" ")}
        >
          {kind.numbers.map((number) => (
            <RuleNumber key={number.id} {...props} number={number} />
          ))}
        </AvalonFoldRow>
      )}
    </ListSection>
  );
}

function Words({ edits, disabled, onChange }: PartProps) {
  const gt = useGT();
  const field = (label: string, key: "one" | "many" | "add") => (
    <AvalonWorkTextField
      label={label}
      value={edits[key]}
      maxLength={80}
      disabled={disabled}
      onChangeText={(text) => onChange((was) => ({ ...was, [key]: text }))}
    />
  );
  return (
    <>
      {field(gt`One`, "one")}
      {field(gt`Many`, "many")}
      {field(gt`Add button`, "add")}
    </>
  );
}

function Labels({ kind, edits, disabled, onChange }: PartProps) {
  const gt = useGT();
  return (
    <>
      {kind.fields.map(({ name, label }) => (
        <AvalonWorkTextField
          key={name}
          label={label}
          value={edits.fieldLabels[name] ?? label}
          maxLength={80}
          disabled={disabled}
          onChangeText={(text) =>
            onChange((was) => ({ ...was, fieldLabels: { ...was.fieldLabels, [name]: text } }))
          }
        />
      ))}
      {kind.moves.map(({ id, label }) => (
        <AvalonWorkTextField
          key={id}
          label={gt`Button: ${{ label }}`}
          value={edits.moveLabels[id] ?? label}
          maxLength={80}
          disabled={disabled}
          onChangeText={(text) =>
            onChange((was) => ({ ...was, moveLabels: { ...was.moveLabels, [id]: text } }))
          }
        />
      ))}
    </>
  );
}

/** How many records are at a step or have a choice, and why it can't be taken out. */
function useHeld(kind: AvalonEngineAdjustKind) {
  const gt = useGT();
  return (
    one:
      | { readonly records: number; readonly pinned: boolean; readonly pinnedReason?: string }
      | undefined,
  ): string | undefined => {
    if (one === undefined) return undefined;
    const lines = [
      ...(one.records === 0
        ? []
        : [gt`Has ${{ count: one.records }} ${{ what: nounOf(kind, one.records) }}.`]),
      ...(one.pinned
        ? [one.pinnedReason === undefined ? gt`Stays.` : gt`Stays: ${{ why: one.pinnedReason }}.`]
        : []),
    ];
    return lines.length === 0 ? undefined : lines.join(" ");
  };
}

function Steps({ kind, edits, disabled, onChange }: PartProps) {
  const gt = useGT();
  const held = useHeld(kind);
  const { removed, takes } = avalonStepsLeft(kind, edits);
  const { stages } = edits;
  return (
    <>
      <AvalonDragRows
        items={stages}
        keyOf={(one) => one.key}
        titleOf={(one) => one.label}
        disabled={disabled}
        onMove={(from, to) =>
          onChange((was) => ({ ...was, stages: avalonMoved(was.stages, from, to) }))
        }
        renderRow={(step, index, handle) => {
          const was = kind.stages.find((one) => one.id === step.id);
          return (
            <>
              <View className="min-w-0 flex-1">
                <AvalonWorkTextField
                  label={gt`Stage ${{ number: index + 1 }}`}
                  value={step.label}
                  maxLength={80}
                  disabled={disabled}
                  hint={held(was)}
                  onChangeText={(label) =>
                    onChange((all) => ({
                      ...all,
                      stages: all.stages.map((one) =>
                        one.key === step.key ? { ...one, label } : one,
                      ),
                    }))
                  }
                />
              </View>
              {was?.pinned === true ? null : (
                <IconButton
                  icon="xmark"
                  tintColorClassName="accent-icon-muted"
                  accessibilityLabel={gt`Remove ${step.label}`}
                  disabled={disabled || stages.length < 2}
                  onPress={() => onChange((all) => avalonRemoveStep(kind, all, step.key))}
                />
              )}
              {handle}
            </>
          );
        }}
      />
      {removed.map(({ id, label, records }) => (
        <AvalonListPickRow
          key={id}
          labelFirst
          needs={gt`Pick a stage`}
          label={gt`Move ${{ count: records }} ${{ what: nounOf(kind, records) }} at “${{ stage: label }}” to`}
          shown={takes.find((one) => one.id === edits.stageMoves[id])?.label ?? null}
          current={edits.stageMoves[id] ?? null}
          choices={takes.map((one) => ({ value: one.id, label: one.label }))}
          disabled={disabled}
          onPick={(to) => {
            if (to !== null)
              onChange((was) => ({ ...was, stageMoves: { ...was.stageMoves, [id]: to } }));
          }}
        />
      ))}
      <AddLine
        label={gt`Add a stage`}
        full={
          stages.length >= AVALON_ADJUST_STEPS_MOST
            ? gt`${{ most: AVALON_ADJUST_STEPS_MOST }} stages is the most there can be.`
            : null
        }
        words={edits.newStep}
        may
        disabled={disabled}
        onType={(newStep) => onChange((was) => ({ ...was, newStep }))}
        onAdd={() => onChange((was) => avalonAddStep(kind, was))}
      />
    </>
  );
}

function Choices(props: PartProps & { readonly field: AvalonEngineAdjustField }) {
  const { kind, field, edits, disabled, onChange } = props;
  const gt = useGT();
  const held = useHeld(kind);
  const options = edits.choices[field.name] ?? [];
  const typed = edits.newChoices[field.name] ?? "";
  const put = (next: (was: ReadonlyArray<string>) => ReadonlyArray<string>) =>
    onChange((was) => ({
      ...was,
      choices: { ...was.choices, [field.name]: next(was.choices[field.name] ?? []) },
    }));
  return (
    <>
      <AvalonDragRows
        items={options}
        keyOf={(one) => one}
        titleOf={(one) => avalonChoiceLabel(field, one)}
        disabled={disabled}
        onMove={(from, to) => put((was) => avalonMoved(was, from, to))}
        renderRow={(option, _index, handle) => {
          const was = field.choices?.find((one) => one.id === option);
          const said = held(was);
          return (
            <>
              <View className="min-w-0 flex-1">
                <ListRowLayout
                  label={avalonChoiceLabel(field, option)}
                  {...(said === undefined ? {} : { description: said })}
                />
              </View>
              {was?.pinned === true ? null : (
                <IconButton
                  icon="xmark"
                  tintColorClassName="accent-icon-muted"
                  accessibilityLabel={gt`Remove ${avalonChoiceLabel(field, option)}`}
                  disabled={disabled || options.length < 2}
                  onPress={() => onChange((all) => avalonRemoveChoice(field, all, option))}
                />
              )}
              {handle}
            </>
          );
        }}
      />
      {avalonChoicesLeft(field, edits).map(({ id, records }) => {
        const key = avalonAdjustChoiceKey(field.name, id);
        const to = edits.choiceMoves[key];
        return (
          <AvalonListPickRow
            key={id}
            labelFirst
            needs={gt`Pick a choice`}
            label={gt`Change ${{ count: records }} ${{ what: nounOf(kind, records) }} with “${{ choice: avalonChoiceLabel(field, id) }}” to`}
            shown={
              to === null ? gt`Leave blank` : to === undefined ? null : avalonChoiceLabel(field, to)
            }
            current={to === null ? BLANK : to === undefined ? null : `to:${to}`}
            choices={[
              ...(field.need ? [] : [{ value: BLANK, label: gt`Leave blank` }]),
              ...options.map((one) => ({
                value: `to:${one}`,
                label: avalonChoiceLabel(field, one),
              })),
            ]}
            disabled={disabled}
            onPick={(picked) => {
              if (picked === null) return;
              onChange((was) => ({
                ...was,
                choiceMoves: {
                  ...was.choiceMoves,
                  [key]: picked === BLANK ? null : picked.slice(3),
                },
              }));
            }}
          />
        );
      })}
      <AddLine
        label={gt`Add a choice`}
        full={
          options.length >= AVALON_ADJUST_CHOICES_MOST
            ? gt`${{ most: AVALON_ADJUST_CHOICES_MOST }} choices is the most there can be.`
            : null
        }
        words={typed}
        may={avalonMayAddChoice(options, typed)}
        disabled={disabled}
        onType={(words) =>
          onChange((was) => ({ ...was, newChoices: { ...was.newChoices, [field.name]: words } }))
        }
        onAdd={() => onChange((was) => avalonAddChoice(field, was))}
      />
    </>
  );
}

/** Words for one more, and the button that adds it once they are written. */
function AddLine(props: {
  readonly label: string;
  /** Why there can't be one more. */
  readonly full: string | null;
  readonly words: string;
  readonly may: boolean;
  readonly disabled: boolean;
  readonly onType: (words: string) => void;
  readonly onAdd: () => void;
}) {
  const { words, may } = props;
  const gt = useGT();
  if (props.full !== null) return <ListRowLayout label={props.full} disabled />;
  const written = words.trim() !== "";
  return (
    <>
      <AvalonWorkTextField
        label={props.label}
        value={words}
        maxLength={80}
        disabled={props.disabled}
        hint={written && !may ? gt`That one is already here.` : undefined}
        onChangeText={props.onType}
        onDone={props.onAdd}
      />
      {written ? (
        <ListActionRow
          icon="plus"
          tone="accent"
          label={gt`Add “${{ name: words.trim() }}”`}
          disabled={props.disabled || !may}
          onPress={props.onAdd}
        />
      ) : null}
    </>
  );
}

function RuleNumber(props: PartProps & { readonly number: AvalonEngineAdjustNumber }) {
  const { kind, number, edits, disabled, onChange } = props;
  const rule = avalonNumberRule(kind, number);
  const gt = useGT();
  const m = useMessages();
  const { value, say } = edits.numbers[number.id] ?? {
    value: String(number.value),
    say: number.say,
  };
  const unread = value.trim() !== "" && avalonReadNumber(value) === null;
  return (
    <>
      <ListRowLayout label={number.label} {...(rule === undefined ? {} : { description: rule })} />
      <AvalonWorkTextField
        label={number.unit === undefined ? gt`Number` : gt`Number, in ${{ unit: number.unit }}`}
        value={value}
        keyboard="numbers"
        disabled={disabled}
        hint={unread ? m(AVALON_ENGINE_COPY.badNumber) : undefined}
        onChangeText={(text) => onChange((was) => avalonSetNumber(number, was, text))}
      />
      {number.say === undefined ? null : (
        <AvalonWorkTextField
          label={gt`Message when this rule stops someone`}
          value={say ?? ""}
          wraps
          maxLength={200}
          disabled={disabled}
          onChangeText={(text) =>
            onChange((was) => ({
              ...was,
              numbers: { ...was.numbers, [number.id]: { value, say: text } },
            }))
          }
        />
      )}
    </>
  );
}

/** One list or page: its title, and the fields it shows in order. */
export function EngineGovernBlock(props: {
  readonly screenLabel: string;
  readonly block: AvalonEngineAdjustBlock;
  readonly edits: AvalonAdjustBlockEdits;
  readonly disabled: boolean;
  readonly onChange: (next: Partial<AvalonAdjustBlockEdits>) => void;
}) {
  const { screenLabel, block, edits, disabled, onChange } = props;
  const gt = useGT();
  const { shown } = edits;
  const labelOf = (name: string) => block.available.find((one) => one.name === name)?.label ?? name;
  const fields = shown.map(labelOf).join(", ");
  return (
    <AvalonFoldRow
      title={edits.label.trim() || block.label}
      summary={
        block.mode === "list"
          ? gt`List on ${{ page: screenLabel }}: ${{ fields }}`
          : gt`Details on ${{ page: screenLabel }}: ${{ fields }}`
      }
    >
      <AvalonWorkTextField
        label={gt`Section title`}
        value={edits.label}
        maxLength={80}
        disabled={disabled}
        onChangeText={(label) => onChange({ label })}
      />
      <AvalonDragRows
        items={shown}
        keyOf={(one) => one}
        titleOf={labelOf}
        disabled={disabled}
        onMove={(from, to) => onChange({ shown: avalonMoved(shown, from, to) })}
        renderRow={(name, _index, handle) => (
          <>
            <View className="min-w-0 flex-1">
              <ListRowLayout label={labelOf(name)} />
            </View>
            <IconButton
              icon="xmark"
              tintColorClassName="accent-icon-muted"
              accessibilityLabel={gt`Hide ${labelOf(name)}`}
              disabled={disabled || shown.length < 2}
              onPress={() => onChange({ shown: shown.filter((one) => one !== name) })}
            />
            {handle}
          </>
        )}
      />
      {block.available
        .filter((one) => !shown.includes(one.name))
        .map((one) => (
          <ListActionRow
            key={one.name}
            icon="plus"
            tone="accent"
            label={one.label}
            accessibilityLabel={gt`Show ${{ field: one.label }}`}
            disabled={disabled}
            onPress={() => onChange({ shown: [...shown, one.name] })}
          />
        ))}
    </AvalonFoldRow>
  );
}
