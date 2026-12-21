import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceChildFields,
  kinSpaceChildRowCan,
  kinSpaceDraftRow,
  kinSpaceDraftValues,
  type KinSpaceChildTable,
} from "@t3tools/client-runtime/kin/kinSpaceChildren";
import {
  kinSpaceActionInputFields,
  kinSpaceMissingInputs,
  type KinRegisterCommands,
  type kinSpaceRecordExtras,
} from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { KIN_UI_COPY } from "@t3tools/client-runtime/kin/kinUiRuntime";
import { useKinRegisterAction } from "@t3tools/client-runtime/kin/react/kinRegisterAction";
import {
  useKinSpaceChildTable,
  type KinSpaceChildTableState,
} from "@t3tools/client-runtime/kin/react/kinSpaceChildren";
import type { KinRecordKey, KinSpaceField, KinSpaceRow, KinSpaceValues } from "@t3tools/contracts";
import { lazy, Suspense, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
import { KinChangeReview } from "./KinChangeReview";
import type { FieldSend } from "./KinSpaceFieldValues";
import { KinSpaceInlineList } from "./KinSpaceInline";
import { kinHookApp } from "./state/kinHookApp";
import type { KinSpaceKit } from "./state/kinSpaceKit";

const KinRecordCollab = lazy(() => import("./KinRecordCollab"));
const KinSpaceFieldValues = lazy(() =>
  import("./KinSpaceFieldValues").then((m) => ({ default: m.KinSpaceFieldValues })),
);

type RecordKit = KinSpaceKit;
type Action = KinRegisterCommands["actions"][number];

/** A form's fields held here until it is sent whole, saved one field at a time. */
function useDraft() {
  const held = useRef<KinSpaceValues>({});
  const [values, setValues] = useState<KinSpaceValues>({});
  const send: FieldSend = {
    change: async (one) => {
      if (one._tag === "edit" && "values" in one) {
        held.current = { ...held.current, ...one.values };
        setValues(held.current);
      }
      return { ok: true };
    },
  };
  return { held, values, send };
}

function RegisterActions({ kit, commands }: { kit: RecordKit; commands: KinRegisterCommands }) {
  const state = useKinRegisterAction(kinHookApp, kit, commands);
  const [asking, setAsking] = useState<Action | null>(null);
  if (!state) return null;
  return (
    <View className="gap-2 px-4 py-3">
      {asking ? (
        <ActionInputs
          kit={kit}
          commands={commands}
          action={asking}
          busy={state.busy}
          onCancel={() => setAsking(null)}
          onContinue={(inputs) => {
            setAsking(null);
            void state.propose(asking.id, inputs);
          }}
        />
      ) : (
        commands.actions.map((action, index) => (
          <Button
            fullWidth
            tone={index === 0 ? "primary" : "secondary"}
            key={action.id}
            label={action.label}
            disabled={state.busy || state.saved}
            onPress={() =>
              action.inputs?.length ? setAsking(action) : void state.propose(action.id)
            }
          />
        ))
      )}
      {state.busy || state.saved ? (
        <Text accessibilityLiveRegion="polite">
          {kit.m(state.saved ? KIN_UI_COPY.saved : KIN_UI_COPY.loading)}
        </Text>
      ) : null}
      {state.problem ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {state.problem}
        </Text>
      ) : null}
      {state.review && <KinChangeReview {...state.review} />}
    </View>
  );
}

/** What an action asks for before it is proposed; the review that follows shows it again. */
function ActionInputs(props: {
  readonly kit: RecordKit;
  readonly commands: KinRegisterCommands;
  readonly action: Action;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onContinue: (inputs: KinSpaceValues) => void;
}) {
  const { kit, commands, action } = props;
  const offered = kit.view.lists.find((one) => one.list === commands.input.list)?.fields ?? [];
  const fields = kinSpaceActionInputFields(action, offered);
  const draft = useDraft();
  const [missing, setMissing] = useState<ReadonlyArray<string>>([]);
  const go = () => {
    const values = kinSpaceDraftValues(draft.held.current);
    const left = kinSpaceMissingInputs(fields, values);
    if (left.length) return setMissing(left);
    props.onContinue(values);
  };
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" textRole="headline">
        {action.label}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {kit.m(KIN_SPACE_COPY.actionInputs)}
      </Text>
      <View className="-mx-4">
        <Suspense fallback={null}>
          <KinSpaceFieldValues
            list={commands.input.list}
            fields={fields.map((field) =>
              field.required
                ? { ...field, label: field.label + " · " + kit.m(KIN_SPACE_COPY.required) }
                : field,
            )}
            row={kinSpaceDraftRow(draft.values)}
            send={draft.send}
            kit={kit}
            people={kit.view.people}
            zone={kit.view.zone}
          />
        </Suspense>
      </View>
      {missing.length ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {kit.m(KIN_SPACE_COPY.fillRequired) + " " + missing.join(", ")}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap justify-end gap-2">
        <Button tone="text" label={kit.m(KIN_SPACE_COPY.cancel)} onPress={props.onCancel} />
        <Button
          tone="primary"
          label={kit.m(KIN_SPACE_COPY.continue)}
          disabled={props.busy}
          onPress={go}
        />
      </View>
    </View>
  );
}

/**
 * An opened record's child table. Read-only where the host offers no change; otherwise each row
 * can be edited in place or taken off, a new one added under it, and long tables paged.
 */
function ChildTable({ kit, table }: { kit: RecordKit; table: KinSpaceChildTable }) {
  const { list, label, fields } = table;
  const child = useKinSpaceChildTable(
    kinHookApp,
    {
      environmentId: kit.target.environmentId,
      orgId: kit.target.orgId,
      space: kit.view.space,
      parentKey: kit.openKey ?? ("" as KinRecordKey),
    },
    table,
    kit.m,
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const { rows, total } = child.state;
  const writable = kinSpaceChildFields(kit.view, table, child.state.editable);
  const rowName = (row: KinSpaceRow) =>
    kit.text(fields[0], row.values[fields[0]?.name ?? ""]) ?? row.key;
  const confirmRemove = (row: KinSpaceRow) =>
    void Dialog.confirm({
      title: kit.m(KIN_SPACE_COPY.removeRow) + ": " + rowName(row),
      message: kit.m(KIN_SPACE_COPY.removeRowConfirm),
      cancelText: kit.m(KIN_SPACE_COPY.cancel),
      confirmText: kit.m(KIN_SPACE_COPY.remove),
      destructive: true,
      onConfirm: () =>
        void child.remove(row).then((problem) => {
          if (problem === null && editing === row.key) setEditing(null);
        }),
    });
  return (
    <View className="gap-2 px-4 py-3">
      <View className="min-h-11 flex-row flex-wrap items-center justify-between gap-2">
        <Text accessibilityRole="header" textRole="headline">
          {label} · {total > rows.length ? rows.length + " / " : ""}
          {total}
        </Text>
        {child.can.add && writable.length > 0 && !adding ? (
          <IconButton
            icon="plus"
            accessibilityLabel={kit.m(KIN_SPACE_COPY.addRow)}
            disabled={child.busy !== null}
            onPress={() => {
              setEditing(null);
              setAdding(true);
            }}
          />
        ) : null}
      </View>
      <KinSpaceInlineList
        data={rows}
        ListFooterComponent={
          child.hasMore ? (
            <Button
              tone="outline"
              label={kit.m(KIN_SPACE_COPY.loadMore)}
              loading={child.loading}
              disabled={child.loading || child.busy !== null}
              onPress={() => void child.loadMore()}
            />
          ) : null
        }
        keyExtractor={(row) => row.key}
        ListEmptyComponent={
          <Text className="text-foreground-muted">{kit.m(KIN_SPACE_COPY.nothing)}</Text>
        }
        renderItem={({ item }) => {
          const can = kinSpaceChildRowCan(child.can, item);
          const canEdit = can.edit && writable.length > 0;
          const open = kit.link?.(list, item.key);
          return (
            <View className="border-t border-border">
              <Pressable
                accessibilityRole={open ? "button" : undefined}
                disabled={!open}
                onPress={open}
                className="min-h-11 flex-row flex-wrap gap-2 py-3 active:opacity-70"
              >
                {fields.map((field) => (
                  <View key={field.name} className="grow basis-32">
                    <Text textRole="footnote" className="text-foreground-muted">
                      {field.label}
                    </Text>
                    <Text>{kit.text(field, item.values[field.name]) ?? "–"}</Text>
                  </View>
                ))}
              </Pressable>
              {canEdit || can.remove ? (
                <View className="flex-row items-center justify-end gap-1 pb-2">
                  {canEdit ? (
                    <IconButton
                      icon="pencil"
                      selected={editing === item.key}
                      accessibilityLabel={
                        (editing === item.key
                          ? kit.m(KIN_SPACE_COPY.doneEditing)
                          : kit.m(KIN_SPACE_COPY.editRow)) +
                        ": " +
                        rowName(item)
                      }
                      disabled={child.busy !== null}
                      onPress={() => {
                        setAdding(false);
                        setEditing(editing === item.key ? null : item.key);
                      }}
                    />
                  ) : null}
                  {can.remove ? (
                    child.busy === item.key ? (
                      <View className="size-12 items-center justify-center">
                        <AppActivityIndicator />
                      </View>
                    ) : (
                      <IconButton
                        icon="trash"
                        tintColorClassName="accent-danger-foreground"
                        accessibilityLabel={kit.m(KIN_SPACE_COPY.removeRow) + ": " + rowName(item)}
                        disabled={child.busy !== null}
                        onPress={() => confirmRemove(item)}
                      />
                    )
                  ) : null}
                </View>
              ) : null}
              {canEdit && editing === item.key ? (
                <ChildRowFields kit={kit} child={child} list={list} fields={writable} row={item} />
              ) : null}
            </View>
          );
        }}
      />
      {adding && child.can.add ? (
        <ChildRowAdd
          kit={kit}
          child={child}
          list={list}
          fields={writable}
          onDone={() => setAdding(false)}
        />
      ) : null}
      {child.problem ? (
        <View className="gap-1">
          <Text accessibilityRole="alert" className="text-danger-foreground">
            {child.problem.text}
          </Text>
          {child.problem.changed ? (
            <Button
              tone="outline"
              label={kit.m(KIN_SPACE_COPY.reload)}
              disabled={child.busy !== null}
              onPress={() => void child.reload()}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** An existing child row's fields, each saved as it is changed, against the row's revision. */
function ChildRowFields(props: {
  readonly kit: RecordKit;
  readonly child: KinSpaceChildTableState;
  readonly list: KinSpaceChildTable["list"];
  readonly fields: ReadonlyArray<KinSpaceField>;
  readonly row: KinSpaceRow;
}) {
  const { kit, child, row } = props;
  const send: FieldSend = {
    change: async (one) => {
      if (one._tag !== "edit" || !("values" in one)) return { ok: false };
      // The table says why under it, with Reload where the row moved; the typed value stays.
      return { ok: (await child.edit(row, one.values)) === null, problem: "" };
    },
  };
  return (
    <View className="-mx-4 pb-2">
      <Suspense fallback={null}>
        <KinSpaceFieldValues
          list={props.list}
          fields={props.fields}
          row={row}
          send={send}
          kit={kit}
          people={kit.view.people}
          zone={kit.view.zone}
        />
      </Suspense>
    </View>
  );
}

/** A new child row, typed field by field and sent whole by Add row. */
function ChildRowAdd(props: {
  readonly kit: RecordKit;
  readonly child: KinSpaceChildTableState;
  readonly list: KinSpaceChildTable["list"];
  readonly fields: ReadonlyArray<KinSpaceField>;
  readonly onDone: () => void;
}) {
  const { kit, child } = props;
  const draft = useDraft();
  return (
    <View className="gap-2 border-t border-border pt-3">
      <Text accessibilityRole="header" className="font-t3-medium">
        {kit.m(KIN_SPACE_COPY.addRow)}
      </Text>
      <View className="-mx-4">
        <Suspense fallback={null}>
          <KinSpaceFieldValues
            list={props.list}
            fields={props.fields}
            row={kinSpaceDraftRow(draft.values)}
            send={draft.send}
            kit={kit}
            people={kit.view.people}
            zone={kit.view.zone}
          />
        </Suspense>
      </View>
      <View className="flex-row flex-wrap justify-end gap-2">
        <Button
          tone="text"
          label={kit.m(KIN_SPACE_COPY.cancel)}
          disabled={child.busy === "add"}
          onPress={props.onDone}
        />
        <Button
          tone="primary"
          label={kit.m(KIN_SPACE_COPY.addRowSave)}
          loading={child.busy === "add"}
          disabled={child.busy !== null}
          onPress={() =>
            void child.add(draft.held.current).then((problem) => {
              if (problem === null) props.onDone();
            })
          }
        />
      </View>
    </View>
  );
}

export default function KinRecordExtras({
  kit,
  tables,
  commands,
  record,
}: ReturnType<typeof kinSpaceRecordExtras> & { kit: RecordKit }) {
  return (
    <>
      {record && (
        <Suspense fallback={null}>
          <KinRecordCollab key={record.scope} kit={kit} record={record} />
        </Suspense>
      )}
      {commands && <RegisterActions key={commands.scope} kit={kit} commands={commands} />}
      {tables.map((table) => (
        <ChildTable
          key={JSON.stringify([
            kit.target.environmentId,
            kit.target.orgId,
            kit.view.me,
            kit.openKey,
            table.list,
            table.via,
          ])}
          kit={kit}
          table={table}
        />
      ))}
    </>
  );
}
