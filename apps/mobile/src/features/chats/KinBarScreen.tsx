import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { KinSpaceSetBarInput } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { KinSegmentedControl } from "./components/KinSegmentedControl";
import { useKinTextGrows } from "./components/kinTextGrows";
import { KinWorkFrame, KinWorkLoading } from "./components/KinWorkPieces";
import { useKinPreventRemove } from "./kinFormNavigation";
import { NO_LINK, targetOf } from "./KinWorkFormScreens";
import { kinBarChoiceSymbol, kinBarOrder, kinSpaceIdOfTab } from "./kinBar";
import { useKinBar } from "./state/useKinBar";
import type { KinWorkTarget } from "./state/useKinWork";

type Scope = KinSpaceSetBarInput["scope"];
type Draft = Pick<KinSpaceSetBarInput, "rev" | "tabs"> & { readonly teamRev: number | null };

export type KinBarParams = { readonly environmentId: string; readonly orgId: string };

export function KinBarScreen({ route }: StaticScreenProps<KinBarParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = targetOf(route.params);
  return target === null ? (
    <KinWorkFrame title={gt`Bottom bar`} onBack={() => navigation.goBack()}>
      {NO_LINK}
    </KinWorkFrame>
  ) : (
    <KinBarEditor key={JSON.stringify([target.environmentId, target.orgId])} {...target} />
  );
}

function KinBarEditor(target: KinWorkTarget) {
  const gt = useGT();
  const navigation = useNavigation();
  const { choices, defaults, bar, owner, status, save, collapse, spaces, canEditBar } =
    useKinBar(target);
  const [scope, setScope] = useState<Scope>("personal");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<"idle" | "saving" | "saved">("idle");

  const discard = (leave: () => void) => {
    if (request.current === "saved") return leave();
    if (request.current === "saving") return;
    if (draft === null) return leave();
    Dialog.confirm({
      title: gt`Discard changes to the bottom bar?`,
      cancelText: gt`Keep editing`,
      confirmText: gt`Discard`,
      destructive: true,
      onConfirm: leave,
    });
  };
  useKinPreventRemove(draft !== null, ({ data }) =>
    discard(() => navigation.dispatch(data.action)),
  );

  const back = () => navigation.goBack();
  const team = scope === "team";
  if (!canEditBar || status !== "ready" || bar === null || (team && !owner)) {
    return (
      <KinWorkFrame title={gt`Bottom bar`} onBack={back}>
        {status === "loading" ? (
          <KinWorkLoading label={gt`Loading bottom bar`} />
        ) : (
          <EmptyState
            variant="plain"
            title={gt`Bottom bar unavailable`}
            detail={gt`Open Bottom bar from Settings when you’re connected to your team.`}
          />
        )}
      </KinWorkFrame>
    );
  }

  const saved = bar[scope];
  const selected = draft === null ? saved.tabs : draft.tabs;
  const eligible = choices.filter((choice) => !team || choice.team);
  const order = selected ?? (team ? null : bar.team.tabs) ?? defaults;
  const tabs = kinBarOrder(order, collapse)
    .filter((id) => eligible.some((choice) => choice.id === id))
    .slice(0, 3);
  const spaceById = new Map(spaces.map((space) => [space.id, space]));
  const iconOf = (id: string): AppSymbolName => {
    const spaceId = kinSpaceIdOfTab(id);
    return kinBarChoiceSymbol(id, spaceId === null ? undefined : spaceById.get(spaceId)?.icon);
  };
  const sharedOf = (id: string): boolean => {
    const spaceId = kinSpaceIdOfTab(id);
    return spaceId !== null && spaceById.get(spaceId)?.shared === true;
  };
  const remaining = eligible.filter((choice) => !tabs.includes(choice.id));
  const full = tabs.length >= 3;
  const stale =
    draft !== null &&
    (draft.rev !== saved.rev ||
      (draft.teamRev !== null && draft.teamRev !== bar.team.rev) ||
      (draft.tabs !== null && tabs.length !== draft.tabs.length));
  const locked = saving || stale;
  const problem =
    stale && !saving
      ? gt`The bottom bar changed while you were editing. Cancel your edits to see the latest order.`
      : failed
        ? gt`Couldn’t save the bottom bar. Your edits are still here.`
        : null;

  const edit = (next: readonly string[] | null) => {
    if (locked) return;
    setFailed(false);
    if (
      next === saved.tabs ||
      (next !== null &&
        next.length === saved.tabs?.length &&
        next.every((id, i) => id === saved.tabs?.[i]))
    ) {
      setDraft(null);
      return;
    }
    // Keep the revision we edited, including the team default if the draft started from it.
    setDraft({
      tabs: next,
      rev: draft?.rev ?? saved.rev,
      teamRev: draft?.teamRev ?? (!team && selected === null ? bar.team.rev : null),
    });
  };
  const submit = async () => {
    if (draft === null || stale || request.current !== "idle") return;
    request.current = "saving";
    setSaving(true);
    setFailed(false);
    const ok = await save(scope, draft.rev, draft.tabs).catch(() => false);
    request.current = "idle";
    setSaving(false);
    if (!ok) return setFailed(true);
    setDraft(null);
    if (navigation.isFocused()) {
      request.current = "saved";
      back();
    }
  };

  return (
    <KinWorkFrame
      title={gt`Bottom bar`}
      form
      onBack={back}
      guardBack={draft !== null}
      showTop={problem}
      confirm={{
        label: saving ? gt`Saving…` : gt`Save`,
        disabled: draft === null || locked,
        loading: saving,
        onPress: () => void submit(),
      }}
    >
      {problem === null ? null : <Notice tone="danger" message={problem} />}
      {owner ? (
        <KinSegmentedControl<Scope>
          variant="card"
          selected={scope}
          options={[
            { value: "personal", label: gt`My bar` },
            { value: "team", label: gt`Team default` },
          ]}
          onSelect={(next) => {
            if (next === scope) return;
            discard(() => {
              setDraft(null);
              setFailed(false);
              setScope(next);
            });
          }}
        />
      ) : null}
      <ListSection
        title={
          selected !== null ? gt`Tab order` : team ? gt`Original order` : gt`Using the team default`
        }
        footer={
          team
            ? gt`This applies to everyone who hasn’t customized their bar. Each person sees only tabs they can open.`
            : gt`Choose up to three tabs between Chats and Files.`
        }
      >
        <ListRowLayout
          icon="lock"
          label={gt({ context: "navigation tab, list of chat threads" })`Chats`}
        />
        {tabs.map((id, index) => (
          <BarTab
            key={id}
            icon={iconOf(id)}
            shared={sharedOf(id)}
            title={eligible.find((choice) => choice.id === id)?.title ?? gt`Unavailable tab`}
            index={index}
            tabs={tabs}
            disabled={locked}
            onChange={edit}
          />
        ))}
        <ListRowLayout
          icon="lock"
          label={gt({ context: "navigation tab, the company's files" })`Files`}
        />
      </ListSection>
      {selected !== null || draft !== null ? (
        <ListSection>
          {selected !== null ? (
            <ListActionRow
              icon="arrow.uturn.backward"
              label={team ? gt`Restore original order` : gt`Use team default`}
              disabled={locked}
              onPress={() => edit(null)}
            />
          ) : null}
          {draft !== null ? (
            <ListActionRow
              icon="xmark"
              label={gt`Cancel changes`}
              disabled={saving}
              onPress={() => {
                setDraft(null);
                setFailed(false);
              }}
            />
          ) : null}
        </ListSection>
      ) : null}
      {remaining.length > 0 ? (
        <ListSection title={full ? gt`Remove a tab to add another` : gt`Add a tab`}>
          {remaining.map(({ id, title }) => (
            <ListActionRow
              key={id}
              icon="plus"
              tone="accent"
              label={title}
              accessibilityLabel={gt`Add ${{ title }}`}
              disabled={locked || full}
              onPress={() => edit([...tabs, id])}
            />
          ))}
        </ListSection>
      ) : null}
    </KinWorkFrame>
  );
}

function BarTab({
  icon,
  shared,
  title,
  index,
  tabs,
  disabled,
  onChange,
}: {
  readonly icon: AppSymbolName;
  readonly shared: boolean;
  readonly title: string;
  readonly index: number;
  readonly tabs: readonly string[];
  readonly disabled: boolean;
  readonly onChange: (tabs: readonly string[]) => void;
}) {
  const gt = useGT();
  const grows = useKinTextGrows();
  const move = (to: number) => {
    const next = [...tabs];
    const moved = next.splice(index, 1);
    next.splice(to, 0, ...moved);
    onChange(next);
  };
  return (
    <View className="min-h-14 flex-row flex-wrap items-center justify-end pr-2 pl-4 py-1">
      <View
        className={
          grows
            ? "w-full flex-row items-center gap-3 pt-2 pr-2"
            : "min-w-[120px] flex-1 flex-row items-center gap-3 pr-2"
        }
      >
        <View className="size-6 items-center justify-center">
          <SymbolView
            name={icon}
            size={Platform.OS === "android" ? 24 : 22}
            tintColorClassName="accent-icon"
            type="monochrome"
            weight="regular"
          />
        </View>
        <AppText textRole="body" className="min-w-0 shrink text-foreground">
          {title}
        </AppText>
        {shared ? (
          <SymbolView
            name="person.2"
            size={14}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
            accessibilityLabel={gt`Shared with team`}
          />
        ) : null}
      </View>
      <View className="max-w-full flex-row flex-wrap">
        <IconButton
          icon="arrow.up"
          accessibilityLabel={gt`Move ${{ title }} up`}
          disabled={disabled || index === 0}
          onPress={() => move(index - 1)}
        />
        <IconButton
          icon="arrow.down"
          accessibilityLabel={gt`Move ${{ title }} down`}
          disabled={disabled || index === tabs.length - 1}
          onPress={() => move(index + 1)}
        />
        <IconButton
          icon="minus"
          accessibilityLabel={gt`Remove ${{ title }}`}
          tintColorClassName="accent-danger-foreground"
          disabled={disabled}
          onPress={() => onChange(tabs.filter((_, at) => at !== index))}
        />
      </View>
    </View>
  );
}
