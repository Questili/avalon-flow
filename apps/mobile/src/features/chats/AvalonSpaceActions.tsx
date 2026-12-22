import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  spaceFileChanges,
  type SpaceFiles,
} from "@t3tools/client-runtime/avalon/avalonSpaceFields";

import { AvalonDayField } from "./components/AvalonDayField";
import {
  spaceEntryAdds,
  spaceEntryAction,
  spaceEntryForm,
  spaceEntryOpens,
} from "@t3tools/client-runtime/avalon/avalonSpaceEntry";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceActionAllowed,
  spaceAddPlan,
  spaceAddValues,
} from "@t3tools/client-runtime/avalon/avalonSpaceAdd";
import { type AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  avalonSpaceRegisterId,
  type AvalonSpaceBlock,
  type AvalonSpacePage,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";
import {
  lazy,
  Suspense,
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { uuidv4 } from "../../lib/uuid";
import { AvalonListPickRow } from "./components/AvalonListPickRow";
import { useAvalonTab } from "./components/AvalonTab";
import { AvalonWorkTextField, useAvalonAskBeforeDiscard } from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { avalonSpaceDedupeAdds, type AvalonSpaceAdd } from "./state/avalonSpaceCommands";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import { useAvalonHostAt } from "./state/useAvalonHost";

const AvalonSpacePicker = lazy(() => import("./AvalonSpacePicker"));
type Item = Extract<AvalonSpaceBlock, { type: "actions" }>["items"][number];

export function useAvalonSpaceRegisterAdds(kit: AvalonSpaceKit, page: AvalonSpacePage | undefined) {
  const navigation = useNavigation();
  const { target, view } = kit;
  const canCreate = useAtomValue(avalonClient.workCreate.permissionAtom(target.environmentId));
  const connected = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const controller = useContext(DraftContext);
  const drafting = useAvalonSpaceDrafting();
  if (!canCreate || drafting) return [];
  return spaceEntryAdds(page, view, kit.openKey).map(({ list, title }) => ({
    list,
    title,
    same: "entry:" + list,
    disabled: !connected || (!!spaceEntryAction(view, list, "") && !controller?.granted),
    onPress: () => {
      if (!connected) return;
      const item = spaceEntryAction(view, list, title ?? view.body.name);
      if (item) return controller?.start(item);
      navigation.navigate("AvalonListEntryNew", {
        environmentId: target.environmentId,
        orgId: target.orgId,
        list,
      });
    },
  }));
}

type Draft = {
  readonly scope: string;
  readonly item: Item;
  readonly requestId: string;
  readonly picked: SpaceFiles;
  readonly fields: Readonly<Record<string, string>>;
  readonly saving: boolean;
  readonly problem: string | null;
};

type ProviderProps = {
  readonly target: AvalonSpaceKit["target"];
  readonly state: AvalonWorkReadState<AvalonSpaceKit["view"]>;
  readonly children: ReactNode;
};

function useDraftState(target: ProviderProps["target"], state: ProviderProps["state"]) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const permission = useAtomValue(
    avalonClient.spaceChange.permissionStateAtom(target.environmentId),
  );
  const view = state._tag === "ready" ? state.value : null;
  const scope = view && JSON.stringify([target.environmentId, target.orgId, view.space, view.me]);
  const canCreate = useAtomValue(avalonClient.workCreate.permissionAtom(target.environmentId));
  const plan = draft && view && spaceAddPlan(view, draft.item);
  const form = plan?._tag === "ask" ? plan : null;
  const revoked =
    permission === "refused" ||
    state._tag === "refused" ||
    state._tag === "gone" ||
    (draft && avalonSpaceRegisterId(draft.item.list) !== null && !canCreate) ||
    (draft &&
      view !== null &&
      (!view.can.add.includes(draft.item.list) || draft.scope !== scope || !form));
  if (draft && revoked) setDraft(null);
  useAvalonAskBeforeDiscard(
    draft !== null &&
      (Object.values(draft.fields).some((value) => value.trim() !== "") ||
        Object.values(draft.picked).some((one) => one.length > 0)),
  );
  const granted = permission === "granted" && view !== null;
  const start = (item: Item) => {
    if (!scope || !granted || draft) return;
    const next = {
      scope,
      item,
      requestId: uuidv4(),
      fields: {},
      picked: {},
      saving: false,
      problem: null,
    };
    setDraft((current) => current ?? next);
  };
  const update = (
    patch: Partial<Pick<Draft, "fields" | "picked" | "saving" | "problem">> | null,
  ) => {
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
export function AvalonSpaceDraftProvider({ target, state, children }: ProviderProps) {
  const controller = useDraftState(target, state);
  const hold = useAvalonTab()?.holdDraft;
  const editing = controller.draft !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a remote layout change must not unmount the active native form
  useLayoutEffect(() => {
    if (!editing || !hold) return;
    hold(true);
    return () => hold(false);
  }, [editing, hold]);
  return <DraftContext.Provider value={controller}>{children}</DraftContext.Provider>;
}

export function AvalonSpaceSwitcher({ children }: { readonly children: ReactNode }) {
  return useContext(DraftContext)?.draft ? null : children;
}

/** Whether an add is being filled in on the page; the bar's add waits until it is saved or cancelled. */
export const useAvalonSpaceDrafting = () => useContext(DraftContext)?.draft != null;

/** The page's own add actions, as entries of the bar's add; an ask opens its draft on the page. */
export function useAvalonSpaceActionAdds(
  kit: AvalonSpaceKit,
  parts: readonly AvalonSpaceBlock[],
): AvalonSpaceAdd[] {
  const navigation = useNavigation();
  const { target, view } = kit;
  const controller = useContext(DraftContext);
  const canAddDeal = useAtomValue(avalonClient.workDealCreate.permissionAtom(target.environmentId));
  const canAddEntry = useAtomValue(avalonClient.workCreate.permissionAtom(target.environmentId));
  const connected = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  if (!controller || controller.draft) return [];
  const items = parts.flatMap((part) =>
    part.type === "actions" && !part.hidden ? part.items : [],
  );
  return avalonSpaceDedupeAdds(
    items
      .filter((item) =>
        avalonSpaceActionAllowed(item, view, {
          deal: canAddDeal,
          entry: canAddEntry,
          change: controller.granted,
        }),
      )
      .map((item): AvalonSpaceAdd => {
        const plan = spaceAddPlan(view, item);
        const add = { id: "action:" + item.id, title: item.label, icon: "plus" as const };
        if (plan._tag === "refused") return { ...add, why: kit.m(plan.why), onPress: () => {} };
        return {
          ...add,
          ...(spaceEntryForm(item) !== null
            ? { same: "entry:" + spaceEntryForm(item) }
            : plan._tag === "deal"
              ? { same: "newDeal" }
              : {}),
          disabled: !connected,
          onPress: () => {
            if (!connected) return;
            if (plan._tag === "entry") {
              navigation.navigate("AvalonListEntryNew", {
                environmentId: target.environmentId,
                orgId: target.orgId,
                list: plan.list,
              });
            } else if (plan._tag === "deal") {
              navigation.navigate("AvalonDealNew", target);
            } else {
              controller.start(item);
            }
          },
        };
      }),
  );
}

export function AvalonSpaceAddDraft({ kit }: { readonly kit: AvalonSpaceKit }) {
  const controller = useContext(DraftContext);
  const [now] = useState(() => new Date());
  const pending = useRef<string | null>(null);
  if (!controller?.draft || !controller.form) return null;
  const { form, update } = controller;
  const { item, requestId, fields: draft, saving, problem } = controller.draft;
  const { picked } = controller.draft;
  const files = Object.fromEntries(
    form.ask.filter((q) => q.field.attachment).map((q) => [q.name, picked[q.name] ?? []]),
  );
  const values = spaceAddValues(item, form.ask, draft, kit.currency, files);
  const save = async () => {
    if (!values || saving || pending.current === requestId) return;
    pending.current = requestId;
    update({ saving: true, problem: null });
    try {
      const result = await kit.send.change({
        _tag: "add",
        list: item.list,
        values,
        ...spaceFileChanges(files),
        clientRequestId: requestId,
      });
      if (result.ok) {
        update(null);
        if (avalonSpaceRegisterId(item.list) !== null) {
          const opens = spaceEntryOpens(kit.view.body, item.list);
          if (opens) kit.open(opens, result.value.key);
        }
        return;
      }
      update({ problem: result.problem, saving: false });
    } catch (error) {
      update({
        problem: avalonFailureText(error, kit.m(msg("The request failed.")), {}, kit.m),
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
        {form.ask.map(({ name, label, kind, multiline, max, options, field }, index) =>
          field.attachment || kind === "link" ? (
            <View className="gap-1 px-4 py-2" key={name}>
              <ListRowLayout label={label} />
              <Suspense fallback={null}>
                <AvalonSpacePicker
                  kit={kit}
                  field={field}
                  held={picked[name] ?? []}
                  disabled={saving}
                  onChange={(next) =>
                    update({
                      picked: { ...picked, [name]: next },
                      fields: { [name]: next[0]?.id ?? "" },
                      problem: null,
                    })
                  }
                />
              </Suspense>
            </View>
          ) : kind === "date" ? (
            <AvalonDayField
              key={name}
              label={label}
              day={draft[name] || null}
              zone={kit.view.zone ?? null}
              now={now}
              none={kit.m(AVALON_SPACE_COPY.none)}
              disabled={saving}
              onPick={(day) => update({ fields: { [name]: day ?? "" }, problem: null })}
            />
          ) : options ? (
            <AvalonListPickRow
              key={name}
              label={label}
              current={draft[name] ?? null}
              shown={options.find((option) => option.id === draft[name])?.name ?? null}
              choices={options.map((option) => ({ value: option.id, label: option.name }))}
              disabled={saving}
              onPick={(value) => update({ fields: { [name]: value ?? "" }, problem: null })}
            />
          ) : (
            <AvalonWorkTextField
              key={name}
              label={label}
              value={draft[name] ?? ""}
              disabled={saving}
              maxLength={max}
              autoFocus={index === 0}
              multiline={multiline}
              {...(kind === "number" ? { keyboard: "numbers" as const } : {})}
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
          label={kit.m(AVALON_SPACE_COPY.cancel)}
          tone="text"
          disabled={saving}
          onPress={() => update(null)}
        />
        <Button
          label={item.label}
          tone="primary"
          disabled={values === null}
          loading={saving}
          onPress={() => void save()}
        />
      </View>
    </View>
  );
}
