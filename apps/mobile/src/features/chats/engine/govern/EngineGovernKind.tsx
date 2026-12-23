import { KIN_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/kin/engine/manageCopy";
import {
  KIN_ADJUST_CHOICES_MOST,
  KIN_ADJUST_STEPS_MOST,
  kinAddChoice,
  kinAddStep,
  kinAdjustChoiceKey,
  kinChoiceLabel,
  kinChoiceFields,
  kinChoicesLeft,
  kinMayAddChoice,
  kinNumberRule,
  kinMoved,
  kinRemoveChoice,
  kinRemoveStep,
  kinSetNumber,
  kinStepsLeft,
  type KinAdjustBlockEdits,
  type KinAdjustKindEdits,
} from "@t3tools/client-runtime/kin/engine/adjustEdit";
import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
import { kinReadNumber } from "@t3tools/client-runtime/kin/engine/forms";
import type {
  KinEngineAdjustBlock,
  KinEngineAdjustField,
  KinEngineAdjustKind,
  KinEngineAdjustNumber,
} from "@t3tools/contracts";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { IconButton } from "../../../../components/ui/IconButton";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { KinDragRows } from "../../components/KinDragRows";
import { KinListPickRow } from "../../components/KinListPickRow";
import { KinFoldRow, KinWorkTextField } from "../../components/KinWorkPieces";

const BLANK = "blank";

interface PartProps {
  readonly kind: KinEngineAdjustKind;
  readonly edits: KinAdjustKindEdits;
  readonly disabled: boolean;
  readonly onChange: (next: (was: KinAdjustKindEdits) => KinAdjustKindEdits) => void;
}

const nounOf = (kind: KinEngineAdjustKind, count: number) =>
  (count === 1 ? kind.one : kind.many).toLowerCase();

/** One kind of record: its words, steps, choices and the numbers in its rules, each folded away. */
export function EngineGovernKind(props: PartProps) {
  const { kind, edits } = props;
  const gt = useGT();
  const m = useMessages();
  const labels = kind.fields.length + kind.moves.length;
  return (
    <ListSection title={kind.records > 0 ? `${kind.many} · ${kind.records}` : kind.many}>
      <KinFoldRow title={gt`Words`} summary={[edits.one, edits.many, edits.add].join(", ")}>
        <Words {...props} />
      </KinFoldRow>
      {labels === 0 ? null : (
        <KinFoldRow
          title={m(KIN_ENGINE_MANAGE_COPY.fieldAndButtonLabels)}
          summary={gt`${plural(
            { count: labels },
            {
              one: part`${{ count: labels }} label`,
              other: part`${{ count: labels }} labels`,
            },
          )}`}
        >
          <Labels {...props} />
        </KinFoldRow>
      )}
      {kind.stages.length === 0 ? null : (
        <KinFoldRow
          title={gt`Steps`}
          summary={edits.stages
            .map((one) => one.label.trim())
            .filter(Boolean)
            .join(", ")}
        >
          <Steps {...props} />
        </KinFoldRow>
      )}
      {kinChoiceFields(kind).map((field) => (
        <KinFoldRow
          key={field.name}
          title={gt`Choices: ${field.label}`}
          summary={(edits.choices[field.name] ?? []).join(", ")}
        >
          <Choices {...props} field={field} />
        </KinFoldRow>
      ))}
      {kind.numbers.length === 0 ? null : (
        <KinFoldRow
          title={gt`Numbers in rules`}
          summary={[...new Set(kind.numbers.map((one) => one.label))].join(" ")}
        >
          {kind.numbers.map((number) => (
            <RuleNumber key={number.id} {...props} number={number} />
          ))}
        </KinFoldRow>
      )}
    </ListSection>
  );
}

function Words({ edits, disabled, onChange }: PartProps) {
  const gt = useGT();
  const field = (label: string, key: "one" | "many" | "add") => (
    <KinWorkTextField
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
        <KinWorkTextField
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
        <KinWorkTextField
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
function useHeld(kind: KinEngineAdjustKind) {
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
  const { removed, takes } = kinStepsLeft(kind, edits);
  const { stages } = edits;
  return (
    <>
      <KinDragRows
        items={stages}
        keyOf={(one) => one.key}
        titleOf={(one) => one.label}
        disabled={disabled}
        onMove={(from, to) =>
          onChange((was) => ({ ...was, stages: kinMoved(was.stages, from, to) }))
        }
        renderRow={(step, index, handle) => {
          const was = kind.stages.find((one) => one.id === step.id);
          return (
            <>
              <View className="min-w-0 flex-1">
                <KinWorkTextField
                  label={gt`Step ${{ number: index + 1 }}`}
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
                  onPress={() => onChange((all) => kinRemoveStep(kind, all, step.key))}
                />
              )}
              {handle}
            </>
          );
        }}
      />
      {removed.map(({ id, label, records }) => (
        <KinListPickRow
          key={id}
          labelFirst
          needs={gt`Pick a step`}
          label={gt`Move ${{ count: records }} ${{ what: nounOf(kind, records) }} at “${{ step: label }}” to`}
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
        label={gt`Add a step`}
        full={
          stages.length >= KIN_ADJUST_STEPS_MOST
            ? gt`${{ most: KIN_ADJUST_STEPS_MOST }} steps is the most there can be.`
            : null
        }
        words={edits.newStep}
        may
        disabled={disabled}
        onType={(newStep) => onChange((was) => ({ ...was, newStep }))}
        onAdd={() => onChange((was) => kinAddStep(kind, was))}
      />
    </>
  );
}

function Choices(props: PartProps & { readonly field: KinEngineAdjustField }) {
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
      <KinDragRows
        items={options}
        keyOf={(one) => one}
        titleOf={(one) => kinChoiceLabel(field, one)}
        disabled={disabled}
        onMove={(from, to) => put((was) => kinMoved(was, from, to))}
        renderRow={(option, _index, handle) => {
          const was = field.choices?.find((one) => one.id === option);
          const said = held(was);
          return (
            <>
              <View className="min-w-0 flex-1">
                <ListRowLayout
                  label={kinChoiceLabel(field, option)}
                  {...(said === undefined ? {} : { description: said })}
                />
              </View>
              {was?.pinned === true ? null : (
                <IconButton
                  icon="xmark"
                  tintColorClassName="accent-icon-muted"
                  accessibilityLabel={gt`Remove ${kinChoiceLabel(field, option)}`}
                  disabled={disabled || options.length < 2}
                  onPress={() => onChange((all) => kinRemoveChoice(field, all, option))}
                />
              )}
              {handle}
            </>
          );
        }}
      />
      {kinChoicesLeft(field, edits).map(({ id, records }) => {
        const key = kinAdjustChoiceKey(field.name, id);
        const to = edits.choiceMoves[key];
        return (
          <KinListPickRow
            key={id}
            labelFirst
            needs={gt`Pick a choice`}
            label={gt`Change ${{ count: records }} ${{ what: nounOf(kind, records) }} with “${{ choice: kinChoiceLabel(field, id) }}” to`}
            shown={
              to === null ? gt`Leave blank` : to === undefined ? null : kinChoiceLabel(field, to)
            }
            current={to === null ? BLANK : to === undefined ? null : `to:${to}`}
            choices={[
              ...(field.need ? [] : [{ value: BLANK, label: gt`Leave blank` }]),
              ...options.map((one) => ({ value: `to:${one}`, label: kinChoiceLabel(field, one) })),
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
          options.length >= KIN_ADJUST_CHOICES_MOST
            ? gt`${{ most: KIN_ADJUST_CHOICES_MOST }} choices is the most there can be.`
            : null
        }
        words={typed}
        may={kinMayAddChoice(options, typed)}
        disabled={disabled}
        onType={(words) =>
          onChange((was) => ({ ...was, newChoices: { ...was.newChoices, [field.name]: words } }))
        }
        onAdd={() => onChange((was) => kinAddChoice(field, was))}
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
      <KinWorkTextField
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

function RuleNumber(props: PartProps & { readonly number: KinEngineAdjustNumber }) {
  const { kind, number, edits, disabled, onChange } = props;
  const rule = kinNumberRule(kind, number);
  const gt = useGT();
  const m = useMessages();
  const { value, say } = edits.numbers[number.id] ?? {
    value: String(number.value),
    say: number.say,
  };
  const unread = value.trim() !== "" && kinReadNumber(value) === null;
  return (
    <>
      <ListRowLayout label={number.label} {...(rule === undefined ? {} : { description: rule })} />
      <KinWorkTextField
        label={number.unit === undefined ? gt`Number` : gt`Number, in ${{ unit: number.unit }}`}
        value={value}
        keyboard="numbers"
        disabled={disabled}
        hint={unread ? m(KIN_ENGINE_COPY.badNumber) : undefined}
        onChangeText={(text) => onChange((was) => kinSetNumber(number, was, text))}
      />
      {number.say === undefined ? null : (
        <KinWorkTextField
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
  readonly block: KinEngineAdjustBlock;
  readonly edits: KinAdjustBlockEdits;
  readonly disabled: boolean;
  readonly onChange: (next: Partial<KinAdjustBlockEdits>) => void;
}) {
  const { screenLabel, block, edits, disabled, onChange } = props;
  const gt = useGT();
  const { shown } = edits;
  const labelOf = (name: string) => block.available.find((one) => one.name === name)?.label ?? name;
  const fields = shown.map(labelOf).join(", ");
  return (
    <KinFoldRow
      title={edits.label.trim() || block.label}
      summary={
        block.mode === "list"
          ? gt`List on ${{ page: screenLabel }}: ${{ fields }}`
          : gt`Details on ${{ page: screenLabel }}: ${{ fields }}`
      }
    >
      <KinWorkTextField
        label={gt`Section title`}
        value={edits.label}
        maxLength={80}
        disabled={disabled}
        onChangeText={(label) => onChange({ label })}
      />
      <KinDragRows
        items={shown}
        keyOf={(one) => one}
        titleOf={labelOf}
        disabled={disabled}
        onMove={(from, to) => onChange({ shown: kinMoved(shown, from, to) })}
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
    </KinFoldRow>
  );
}
