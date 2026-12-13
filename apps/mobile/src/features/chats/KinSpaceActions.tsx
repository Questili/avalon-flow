import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_SPACE_COPY, kinSpaceListView } from "@t3tools/client-runtime/kin/kinSpace";
import {
  KIN_WORK_FORM_LIMITS,
  type KinWorkReadState,
} from "@t3tools/client-runtime/kin/kinWorkForms";
import {
  KinListId,
  KinPartyCreateInput,
  kinSpaceBlocks,
  kinSpaceRegisterId,
  type KinSpaceBlock,
  type KinSpaceList,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { uuidv4 } from "../../lib/uuid";
import { KinListPickRow } from "./components/KinListPickRow";
import { useKinTab } from "./components/KinTab";
import { KinWorkTextField, useKinAskBeforeDiscard } from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";
import { kinSpaceOwnerOf, type KinSpaceKit } from "./state/kinSpaceKit";

type Block = Extract<KinSpaceBlock, { type: "actions" }>;
type Item = Block["items"][number];

const textFields = {
  title: { valid: Schema.is(KinPartyCreateInput.fields.name), max: KIN_WORK_FORM_LIMITS.name },
  source: { valid: Schema.is(KinPartyCreateInput.fields.source), max: 120 },
  notes: { valid: Schema.is(KinPartyCreateInput.fields.notes), max: KIN_WORK_FORM_LIMITS.notes },
};
const isTextField = (name: string): name is keyof typeof textFields =>
  Object.hasOwn(textFields, name);

const isListId = Schema.is(KinListId);
/** A team list's own id when `list` is one (`list:<id>`), for its canonical new entry form. */
const registerOf = (list: KinSpaceList) => {
  const id = kinSpaceRegisterId(list);
  return id !== null && isListId(id) ? id : null;
};
// The entry form asks for every field itself, so only an action that fixes no values opens it.
const registerForm = (item: Item) =>
  Object.keys(item.set ?? {}).length === 0 ? registerOf(item.list) : null;

/**
 * The team lists this space reads that the reader may add to, each named by the block showing it.
 * Each opens Lists' own new entry form, which rechecks the list and the reader when it opens.
 */
export function useKinSpaceRegisterAdds(kit: KinSpaceKit) {
  const navigation = useNavigation();
  const { target, view } = kit;
  const canCreate = useAtomValue(kinClient.workCreate.permissionAtom(target.environmentId));
  const drafting = useContext(DraftContext)?.draft != null;
  if (!canCreate || drafting) return [];
  const blocks = kinSpaceBlocks(view.body);
  return view.can.add.flatMap((list) => {
    const id = registerOf(list);
    if (id === null) return [];
    const shown = blocks.find((block) => "source" in block && block.source.list === list);
    return [
      {
        list,
        title: shown && "title" in shown && shown.title ? shown.title : null,
        onPress: () =>
          navigation.navigate("KinListEntryNew", {
            environmentId: target.environmentId,
            orgId: target.orgId,
            list: id,
          }),
      },
    ];
  });
}

// A custom action must run as defined, never as a partial add with its other fields dropped.
function addForm(view: KinSpaceKit["view"], item: Item) {
  if (item.ask.length === 0 || new Set(item.ask).size !== item.ask.length) return null;
  if (registerOf(item.list) !== null) {
    const { fields } = kinSpaceListView(view, item.list);
    const field = (name: string) =>
      fields.find((one) => one.name === name && one.writes && name !== "state");
    if (!item.ask.includes("title") && !item.set?.title) return null;
    const ask = [];
    for (const name of item.ask) {
      const held = field(name);
      if (!held || Object.hasOwn(item.set ?? {}, name)) return null;
      ask.push({
        name,
        label: held.label,
        options: held.options,
        multiline: held.multiline === true,
        max: name === "title" ? KIN_WORK_FORM_LIMITS.name : KIN_WORK_FORM_LIMITS.notes,
        valid: (value: string) =>
          held.kind !== "choice" || held.options?.some((option) => option.id === value) === true,
      });
    }
    const fixed = [];
    for (const [name, value] of Object.entries(item.set ?? {})) {
      const held = field(name);
      if (!held || (held.kind === "choice" && !held.options?.some((option) => option.id === value)))
        return null;
      fixed.push({ field: held, value });
    }
    return { ask, fixed };
  }
  if (item.list !== "clients" || item.set?.kind !== "prospect") return null;
  const { fields } = kinSpaceListView(view, item.list);
  const field = (name: string) => fields.find((one) => one.name === name && one.writes);
  if (!item.ask.includes("title") && !item.set.title) return null;
  const ask = [];
  for (const name of item.ask) {
    const held = field(name);
    if (!isTextField(name) || held?.kind !== "text" || Object.hasOwn(item.set, name)) return null;
    ask.push({
      name,
      label: held.label,
      options: undefined,
      multiline: held.multiline === true,
      ...textFields[name],
    });
  }
  const fixed = [];
  for (const [name, value] of Object.entries(item.set)) {
    if (name === "kind") continue;
    const held = field(name);
    if (!held) return null;
    if (name === "owner" && held.kind === "person") {
      if (!kinSpaceOwnerOf(value) || !view.people.some((person) => person.id === value))
        return null;
    } else if (!isTextField(name) || held.kind !== "text" || !textFields[name].valid(value))
      return null;
    fixed.push({ field: held, value });
  }
  return { ask, fixed };
}

type Draft = {
  readonly scope: string;
  readonly item: Item;
  readonly requestId: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly saving: boolean;
  readonly problem: string | null;
};

type ProviderProps = {
  readonly target: KinSpaceKit["target"];
  readonly state: KinWorkReadState<KinSpaceKit["view"]>;
  readonly children: ReactNode;
};

function useDraftState(target: ProviderProps["target"], state: ProviderProps["state"]) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const permission = useAtomValue(kinClient.spaceChange.permissionStateAtom(target.environmentId));
  const view = state._tag === "ready" ? state.value : null;
  const scope = view && JSON.stringify([target.environmentId, target.orgId, view.space, view.me]);
  const canCreate = useAtomValue(kinClient.workCreate.permissionAtom(target.environmentId));
  const form = draft && view && addForm(view, draft.item);
  const revoked =
    permission === "refused" ||
    state._tag === "refused" ||
    state._tag === "gone" ||
    (draft && registerOf(draft.item.list) !== null && !canCreate) ||
    (draft &&
      view !== null &&
      (!view.can.add.includes(draft.item.list) || draft.scope !== scope || !form));
  if (draft && revoked) setDraft(null);
  useKinAskBeforeDiscard(
    draft !== null && Object.values(draft.fields).some((value) => value.trim() !== ""),
  );
  const granted = permission === "granted" && view !== null;
  const start = (item: Item) => {
    if (!scope || !granted || draft) return;
    const next = { scope, item, requestId: uuidv4(), fields: {}, saving: false, problem: null };
    setDraft((current) => current ?? next);
  };
  const update = (patch: Partial<Pick<Draft, "fields" | "saving" | "problem">> | null) => {
    setDraft((current) => {
      if (!current || current.requestId !== draft?.requestId) return current;
      if (patch === null) return null;
      if (patch.fields)
        return { ...current, ...patch, fields: { ...current.fields, ...patch.fields } };
      return { ...current, ...patch };
    });
  };
  return { draft, start, update, granted, form: granted ? form : null };
}

const DraftContext = createContext<ReturnType<typeof useDraftState> | null>(null);

// Own the pending add above the live read: a filter switch replaces the page and a layout edit
// can remove its actions. Keep the original ask/set, but recheck the current viewer and fields.
export function KinSpaceDraftProvider({ target, state, children }: ProviderProps) {
  const controller = useDraftState(target, state);
  const hold = useKinTab()?.holdDraft;
  const editing = controller.draft !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a remote layout change must not unmount the active native form
  useLayoutEffect(() => {
    if (!editing || !hold) return;
    hold(true);
    return () => hold(false);
  }, [editing, hold]);
  return <DraftContext.Provider value={controller}>{children}</DraftContext.Provider>;
}

export function KinSpaceSwitcher({ children }: { readonly children: ReactNode }) {
  return useContext(DraftContext)?.draft ? null : children;
}

export function KinSpaceActions({
  kit,
  block,
}: {
  readonly kit: KinSpaceKit;
  readonly block: Block;
}) {
  const navigation = useNavigation();
  const { target, view } = kit;
  const controller = useContext(DraftContext);
  const canAddDeal = useAtomValue(kinClient.workDealCreate.permissionAtom(target.environmentId));
  const canAddEntry = useAtomValue(kinClient.workCreate.permissionAtom(target.environmentId));
  if (!controller || controller.draft) return null;
  const actions = block.items.filter(
    (item) =>
      view.can.add.includes(item.list) &&
      (item.list === "deals"
        ? canAddDeal
        : registerOf(item.list) !== null
          ? canAddEntry && (registerForm(item) !== null || controller.granted)
          : controller.granted),
  );
  if (!actions.length) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      {actions.map((item, index) => {
        const deal =
          item.list === "deals" &&
          item.ask.length === 1 &&
          item.ask[0] === "title" &&
          Object.keys(item.set ?? {}).length === 0;
        const entry = registerForm(item);
        if (entry !== null)
          return (
            <Button
              key={item.id}
              label={item.label}
              icon="plus"
              tone={index === 0 ? "primary" : "outline"}
              onPress={() =>
                navigation.navigate("KinListEntryNew", {
                  environmentId: target.environmentId,
                  orgId: target.orgId,
                  list: entry,
                })
              }
            />
          );
        if (!deal && !addForm(view, item))
          return (
            <Text key={item.id} textRole="footnote" className="text-foreground-muted">
              {item.label}:{" "}
              {kit.m(msg("This action isn't available on your phone. Review it on your computer."))}
            </Text>
          );
        return (
          <Button
            key={item.id}
            label={item.label}
            icon="plus"
            tone={index === 0 ? "primary" : "outline"}
            onPress={() =>
              deal ? navigation.navigate("KinDealNew", target) : controller.start(item)
            }
          />
        );
      })}
    </View>
  );
}

export function KinSpaceAddDraft({ kit }: { readonly kit: KinSpaceKit }) {
  const controller = useContext(DraftContext);
  const pending = useRef<string | null>(null);
  if (!controller?.draft || !controller.form) return null;
  const { form, update } = controller;
  const { item, requestId, fields: draft, saving, problem } = controller.draft;
  const values = Object.fromEntries(
    form.ask.map(({ name }) => [name, draft[name]?.trim() || null]),
  );
  const ready = form.ask.every(({ name, valid }, index) =>
    values[name] == null ? index > 0 && name !== "title" : valid(values[name]),
  );
  const save = async () => {
    if (!ready || saving || pending.current === requestId) return;
    pending.current = requestId;
    update({ saving: true, problem: null });
    try {
      const result = await kit.send.change({
        _tag: "add",
        list: item.list,
        values: { ...item.set, ...values },
        clientRequestId: requestId,
      });
      if (result.ok) return update(null);
      update({ problem: result.problem, saving: false });
    } catch (error) {
      update({
        problem: kinFailureText(error, kit.m(msg("The request failed.")), {}, kit.m),
        saving: false,
      });
    }
    if (pending.current === requestId) pending.current = null;
  };
  return (
    <View className="gap-3">
      <ListSection title={item.label}>
        {form.fixed.map(({ field, value }) => (
          <ListRowLayout
            key={field.name}
            label={field.label}
            detail={kit.text(field, value) ?? value}
          />
        ))}
        {form.ask.map(({ name, label, multiline, max, options }, index) =>
          options ? (
            <KinListPickRow
              key={name}
              label={label}
              current={draft[name] ?? null}
              shown={options.find((option) => option.id === draft[name])?.name ?? null}
              choices={options.map((option) => ({ value: option.id, label: option.name }))}
              disabled={saving}
              onPick={(value) => update({ fields: { [name]: value ?? "" }, problem: null })}
            />
          ) : (
            <KinWorkTextField
              key={name}
              label={label}
              value={draft[name] ?? ""}
              disabled={saving}
              maxLength={max}
              autoFocus={index === 0}
              multiline={multiline}
              onChangeText={(value) => {
                update({ fields: { [name]: value }, problem: null });
              }}
            />
          ),
        )}
      </ListSection>
      {problem ? <Notice tone="danger" message={problem} /> : null}
      <View className="flex-row flex-wrap justify-end gap-2">
        <Button
          label={kit.m(KIN_SPACE_COPY.cancel)}
          tone="text"
          disabled={saving}
          onPress={() => update(null)}
        />
        <Button
          label={item.label}
          tone="primary"
          disabled={!ready}
          loading={saving}
          onPress={() => void save()}
        />
      </View>
    </View>
  );
}
