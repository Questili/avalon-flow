import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { AvalonSpaceSetBarInput } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useEffectEvent, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { cn } from "../../lib/cn";
import { AvalonSegmentedControl } from "./components/AvalonSegmentedControl";
import { useAvalonTextGrows } from "./components/avalonTextGrows";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import {
  AVALON_BAR_COPY,
  avalonBarIsFixedTab,
  avalonBarNormalizeTabs,
  avalonBarOrder,
} from "@t3tools/client-runtime/avalon/avalonBar";
import {
  avalonBarInsertTab,
  avalonDockIcons,
  avalonDockSymbol,
  avalonSpaceIdOfTab,
} from "./avalonBar";
import { useAvalonBar } from "./state/useAvalonBar";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

type Scope = AvalonSpaceSetBarInput["scope"];
type Draft = Pick<AvalonSpaceSetBarInput, "rev" | "tabs"> & { readonly teamRev: number | null };

export type AvalonBarParams = { readonly environmentId: string; readonly orgId: string };

export function AvalonBarScreen({ route }: StaticScreenProps<AvalonBarParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = targetOf(route.params);
  return target === null ? (
    <AvalonWorkFrame title={gt`Bottom bar`} onBack={() => navigation.goBack()}>
      {NO_LINK}
    </AvalonWorkFrame>
  ) : (
    <AvalonBarEditor key={JSON.stringify([target.environmentId, target.orgId])} {...target} />
  );
}

function AvalonBarEditor(target: AvalonWorkTarget) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const {
    tabs: layoutTabs,
    choices,
    defaults,
    bar,
    owner,
    status,
    save,
    collapse,
    spaces,
    canEditBar,
  } = useAvalonBar(target);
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
  useAvalonPreventRemove(draft !== null, ({ data }) =>
    discard(() => navigation.dispatch(data.action)),
  );

  const back = () => navigation.goBack();
  const team = scope === "team";
  if (!canEditBar || status !== "ready" || bar === null || (team && !owner)) {
    return (
      <AvalonWorkFrame title={gt`Bottom bar`} onBack={back}>
        {status === "loading" ? (
          <AvalonWorkLoading label={gt`Loading bottom bar`} />
        ) : (
          <EmptyState
            variant="plain"
            title={gt`Bottom bar unavailable`}
            detail={gt`Open Bottom bar from Settings when you’re connected to your team.`}
          />
        )}
      </AvalonWorkFrame>
    );
  }

  const saved = bar[scope];
  const selected = draft === null ? saved.tabs : draft.tabs;
  const eligible = choices.filter((choice) => !team || choice.team);
  const includeFiles = layoutTabs.includes("files");
  const order = selected ?? (team ? null : bar.team.tabs) ?? defaults;
  const normalized = avalonBarNormalizeTabs(avalonBarOrder(order, collapse), { includeFiles });
  const tabs: string[] = [];
  let spaceCount = 0;
  for (const id of normalized) {
    if (id === "chats") {
      if (!tabs.includes("chats")) tabs.push("chats");
      continue;
    }
    if (id === "files") {
      if (includeFiles && !tabs.includes("files")) tabs.push("files");
      continue;
    }
    if (eligible.some((choice) => choice.id === id) && spaceCount < 3 && !tabs.includes(id)) {
      tabs.push(id);
      spaceCount += 1;
    }
  }
  const icons = avalonDockIcons(spaces);
  const spaceById = new Map(spaces.map((space) => [space.id, space]));
  const sharedOf = (id: string): boolean => {
    const spaceId = avalonSpaceIdOfTab(id);
    return spaceId !== null && spaceById.get(spaceId)?.shared === true;
  };
  const remaining = eligible.filter((choice) => !tabs.includes(choice.id));
  const full = spaceCount >= 3;
  const draftVisibleCount =
    draft?.tabs == null
      ? null
      : avalonBarNormalizeTabs(avalonBarOrder(draft.tabs, collapse), { includeFiles }).length;
  const stale =
    draft !== null &&
    (draft.rev !== saved.rev ||
      (draft.teamRev !== null && draft.teamRev !== bar.team.rev) ||
      (draftVisibleCount !== null && tabs.length !== draftVisibleCount));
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
    const sameAsSaved =
      next === saved.tabs ||
      (next !== null &&
        saved.tabs !== null &&
        (() => {
          const baseline = avalonBarNormalizeTabs(avalonBarOrder(saved.tabs, collapse), {
            includeFiles,
          });
          return next.length === baseline.length && next.every((id, i) => id === baseline[i]);
        })());
    if (sameAsSaved) {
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
    <AvalonWorkFrame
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
        <AvalonSegmentedControl<Scope>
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
            : gt`Drag to reorder. Choose up to three spaces alongside Chats and Files.`
        }
      >
        <DraggableBarTabs
          tabs={tabs}
          icons={icons}
          eligible={eligible}
          sharedOf={sharedOf}
          disabled={locked}
          onChange={edit}
        />
      </ListSection>
      {selected !== null || draft !== null ? (
        <ListSection>
          {selected !== null ? (
            <ListActionRow
              icon="arrow.uturn.backward"
              label={m(team ? AVALON_BAR_COPY.restoreOriginal : AVALON_BAR_COPY.followTeam)}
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
              onPress={() => edit(avalonBarInsertTab(tabs, id))}
            />
          ))}
        </ListSection>
      ) : null}
    </AvalonWorkFrame>
  );
}

const DEFAULT_ROW_HEIGHT = 56;
const REORDER_SPRING = { damping: 24, stiffness: 280 } as const;

function DraggableBarTabs(props: {
  readonly tabs: readonly string[];
  readonly icons: ReturnType<typeof avalonDockIcons>;
  readonly eligible: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly sharedOf: (id: string) => boolean;
  readonly disabled: boolean;
  readonly onChange: (tabs: readonly string[]) => void;
}) {
  const gt = useGT();
  const { tabs, disabled, onChange } = props;
  const rowHeight = useSharedValue(DEFAULT_ROW_HEIGHT);
  const [dragging, setDragging] = useState<{ readonly from: number; readonly to: number } | null>(
    null,
  );
  const dragY = useSharedValue(0);

  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = [...tabs];
    const moved = next.splice(from, 1);
    next.splice(to, 0, ...moved);
    onChange(next);
  };

  const onDragStart = (index: number) => {
    if (disabled) return;
    dragY.set(0);
    setDragging({ from: index, to: index });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  };

  const onDragMove = (index: number, dy: number) => {
    dragY.set(dy);
    const step = Math.round(dy / Math.max(rowHeight.get(), 1));
    const nextTo = Math.max(0, Math.min(tabs.length - 1, index + step));
    setDragging((current) => {
      if (current === null || current.from !== index) return current;
      if (current.to === nextTo) return current;
      void Haptics.selectionAsync();
      return { from: index, to: nextTo };
    });
  };

  const onDragEnd = (index: number, dy: number, cancelled: boolean) => {
    dragY.set(0);
    if (dragging?.from !== index) return;
    const step = Math.round(dy / Math.max(rowHeight.get(), 1));
    const target = Math.max(0, Math.min(tabs.length - 1, index + step));
    setDragging(null);
    if (!cancelled && target !== index) {
      move(index, target);
    }
  };

  const titleOf = (id: string) => {
    if (id === "chats") return gt({ context: "navigation tab, list of chat threads" })`Chats`;
    if (id === "files") return gt({ context: "navigation tab, the company's files" })`Files`;
    return props.eligible.find((choice) => choice.id === id)?.title ?? gt`Unavailable tab`;
  };

  return (
    <>
      {tabs.map((id, index) => {
        const fixed = avalonBarIsFixedTab(id);
        return (
          <BarTab
            key={id}
            icon={avalonDockSymbol(id, props.icons)}
            fixed={fixed}
            shared={!fixed && props.sharedOf(id)}
            title={titleOf(id)}
            index={index}
            count={tabs.length}
            rowHeight={rowHeight}
            dragging={dragging}
            dragY={dragY}
            disabled={disabled}
            onMove={move}
            onRemove={() => onChange(tabs.filter((_, at) => at !== index))}
            onDragStart={() => onDragStart(index)}
            onDragMove={(dy) => onDragMove(index, dy)}
            onDragEnd={(dy, cancelled) => onDragEnd(index, dy, cancelled)}
          />
        );
      })}
    </>
  );
}

function BarTab({
  icon,
  fixed,
  shared,
  title,
  index,
  count,
  rowHeight,
  dragging,
  dragY,
  disabled,
  onMove,
  onRemove,
  onDragStart,
  onDragMove,
  onDragEnd,
}: {
  readonly icon: AppSymbolName;
  readonly fixed: boolean;
  readonly shared: boolean;
  readonly title: string;
  readonly index: number;
  readonly count: number;
  readonly rowHeight: ReturnType<typeof useSharedValue<number>>;
  readonly dragging: { readonly from: number; readonly to: number } | null;
  readonly dragY: ReturnType<typeof useSharedValue<number>>;
  readonly disabled: boolean;
  readonly onMove: (from: number, to: number) => void;
  readonly onRemove: () => void;
  readonly onDragStart: () => void;
  readonly onDragMove: (dy: number) => void;
  readonly onDragEnd: (dy: number, cancelled: boolean) => void;
}) {
  const gt = useGT();
  const grows = useAvalonTextGrows();
  const isDragged = dragging?.from === index;
  const shiftSlots =
    dragging === null || isDragged
      ? 0
      : dragging.from < index && dragging.to >= index
        ? -1
        : dragging.from > index && dragging.to <= index
          ? 1
          : 0;
  const animatedStyle = useAnimatedStyle(() => {
    if (isDragged) {
      return {
        transform: [{ translateY: dragY.value }, { scale: withSpring(1.02, REORDER_SPRING) }],
        zIndex: 10,
      };
    }
    return {
      transform: [
        { translateY: withSpring(shiftSlots * rowHeight.value, REORDER_SPRING) },
        { scale: 1 },
      ],
      zIndex: 0,
    };
  }, [isDragged, shiftSlots]);

  const handleStart = useEffectEvent(() => onDragStart());
  const handleMove = useEffectEvent((dy: number) => onDragMove(dy));
  const handleEnd = useEffectEvent((dy: number, cancelled: boolean) => onDragEnd(dy, cancelled));
  const [panGesture] = useState(() =>
    Gesture.Pan()
      .minDistance(4)
      .shouldCancelWhenOutside(false)
      .runOnJS(true)
      .onStart(() => handleStart())
      .onUpdate((event) => handleMove(event.translationY))
      .onFinalize((event, success) => handleEnd(event.translationY, !success)),
  );

  const accessibilityActions = [
    ...(index > 0 ? [{ name: "moveUp", label: gt`Move ${{ title }} up` }] : []),
    ...(index < count - 1 ? [{ name: "moveDown", label: gt`Move ${{ title }} down` }] : []),
    ...(fixed ? [] : [{ name: "remove", label: gt`Remove ${{ title }}` }]),
  ];

  return (
    <Reanimated.View
      style={animatedStyle}
      onLayout={(event) => {
        const measured = event.nativeEvent.layout.height;
        if (measured > 0) rowHeight.set(measured);
      }}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={({ nativeEvent }) => {
        if (disabled) return;
        if (nativeEvent.actionName === "moveUp" && index > 0) onMove(index, index - 1);
        else if (nativeEvent.actionName === "moveDown" && index < count - 1)
          onMove(index, index + 1);
        else if (!fixed && nativeEvent.actionName === "remove") onRemove();
      }}
      className={cn(
        "min-h-14 flex-row flex-wrap items-center justify-end bg-grouped-card py-1 pr-2 pl-4",
        isDragged && "shadow-md",
      )}
    >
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
      <View className="flex-row items-center">
        {fixed ? (
          <AppText textRole="footnote" className="px-2 text-foreground-muted">
            {gt`Always shown`}
          </AppText>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Remove ${{ title }}`}
            disabled={disabled}
            hitSlop={8}
            onPress={onRemove}
            className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60"
          >
            <View className="size-6 items-center justify-center rounded-full bg-danger-foreground">
              <SymbolView
                name="minus"
                size={13}
                tintColor="#ffffff"
                type="monochrome"
                weight="bold"
              />
            </View>
          </Pressable>
        )}
        {count > 1 && !disabled ? (
          <GestureDetector gesture={panGesture}>
            <View
              collapsable={false}
              accessible
              accessibilityLabel={gt`Reorder ${{ title }}`}
              accessibilityHint={gt`Drag up or down to reorder`}
              className="min-h-[44px] min-w-[44px] items-center justify-center"
            >
              <SymbolView
                name="line.3.horizontal"
                size={18}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </View>
          </GestureDetector>
        ) : null}
      </View>
    </Reanimated.View>
  );
}
