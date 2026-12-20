import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { RowPressable } from "../../components/ui/RowPressable";
import { SettingsRow } from "../settings/components/SettingsRow";
import { KinPlainSheet } from "./components/KinPlainSheet";
import { useKinTextGrows } from "./components/kinTextGrows";
import { KinWorkFrame, KinWorkLoading } from "./components/KinWorkPieces";
import { useKinListPull } from "./components/useKinListPull";
import {
  KIN_BAR_COPY,
  kinBarMutationCurrent,
  kinBarPersonalMutation,
  type KinBarPersonalAction,
  type KinBarTab,
} from "@t3tools/client-runtime/kin/kinBar";
import {
  kinActiveReplaceTarget,
  kinAllSpacesAccessState,
  kinAllSpacesModel,
  kinBarChoiceSymbol,
  kinDockIcons,
} from "./kinBar";
import { kinHomeTabBody } from "./kinHomeTabs";
import { KinDealsSettingsRow } from "./KinDealsSettings";
import { NO_LINK, targetOf } from "./KinWorkFormScreens";
import { appAtomRegistry } from "../../state/atom-registry";
import { readKinIsHome } from "./state/kinHome";
import { kinHomeTabAtom } from "./state/kinHomeTab";
import { useKinTasksNeedsYou } from "./state/useKinAttention";
import { useKinBar } from "./state/useKinBar";
import { useKinSectionCanSet, useKinSectionOn } from "./state/useKinShell";
import type { KinWorkTarget } from "./state/useKinWork";

type Params = { environmentId: string; orgId: string };

export function KinBarPlacesScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const gt = useGT();
  const target = targetOf(route.params);
  if (target === null) {
    return (
      <KinWorkFrame title={gt`All spaces`} onBack={() => navigation.goBack()}>
        {NO_LINK}
      </KinWorkFrame>
    );
  }
  return <PlacesGate key={JSON.stringify([target.environmentId, target.orgId])} {...target} />;
}

function PlacesGate(target: KinWorkTarget) {
  const navigation = useNavigation();
  const gt = useGT();
  const barState = useKinBar(target);
  const pull = useKinListPull(barState.refreshing, barState.refresh);

  const access = kinAllSpacesAccessState(barState);
  if (access.kind === "loading") {
    return (
      <KinWorkFrame title={gt`All spaces`} onBack={() => navigation.goBack()}>
        <KinWorkLoading label={gt`Loading spaces`} />
      </KinWorkFrame>
    );
  }
  if (access.kind === "unavailable") {
    return (
      <KinWorkFrame title={gt`All spaces`} onBack={() => navigation.goBack()} pull={pull}>
        <EmptyState
          variant="plain"
          title={gt`Spaces unavailable`}
          detail={gt`Open Spaces when you’re connected to your team with Work access.`}
        />
      </KinWorkFrame>
    );
  }
  return <PlacesContent target={target} barState={barState} pull={pull} />;
}

function PlacesContent({
  target,
  barState,
  pull,
}: {
  readonly target: KinWorkTarget;
  readonly barState: ReturnType<typeof useKinBar>;
  readonly pull: { readonly refreshing: boolean; readonly onRefresh: () => void };
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const tasksNeedsYou = useKinTasksNeedsYou(target);
  const model = kinAllSpacesModel({
    choices: barState.choices,
    spaces: barState.spaces,
    tabs: barState.tabs,
    tasksNeedsYou,
  });
  const [saving, setSaving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [replaceFor, setReplaceFor] = useState<{
    readonly id: KinBarTab;
    readonly title: string;
  } | null>(null);
  const busy = useRef(false);

  const { bar, save, choices, spaces } = barState;
  const canPin = barState.canEditBar && bar !== null;
  const canSetSections = useKinSectionCanSet(target.environmentId);
  const dealsOn = useKinSectionOn(target.environmentId, "deals");
  const personalCustomized = bar !== null && bar.personal.tabs !== null;
  const activeReplace = kinActiveReplaceTarget({
    target: replaceFor,
    canPin,
    choices,
    pinned: model.pinned,
  });

  const icons = kinDockIcons(spaces);
  const choiceById = new Map(choices.map((choice) => [choice.id, choice]));

  const applyPersonal = async (key: string, action: KinBarPersonalAction, onFull?: () => void) => {
    if (busy.current) return;
    const mutation = kinBarPersonalMutation({
      bar,
      current: kinBarMutationCurrent(bar, barState.tabs),
      action,
    });
    if (mutation.kind === "noop") return;
    if (mutation.kind === "full") {
      onFull?.();
      return;
    }
    busy.current = true;
    setSaving(key);
    setProblem(null);
    const ok = await save(
      mutation.scope,
      mutation.rev,
      mutation.tabs === null ? null : [...mutation.tabs],
    ).catch(() => false);
    busy.current = false;
    setSaving(null);
    if (!ok) {
      setProblem(gt`Couldn’t save the bottom bar.`);
    }
  };

  const togglePin = (item: { readonly id: KinBarTab; readonly title: string }) => {
    void applyPersonal(item.id, { kind: "toggle", tab: item.id }, () => setReplaceFor(item));
  };

  const replacePin = (replaceId: KinBarTab, addId: KinBarTab) => {
    setReplaceFor(null);
    void applyPersonal(addId, { kind: "replace", replace: replaceId, add: addId });
  };

  const openChoice = (id: KinBarTab, layout?: "starter" | "customized") => {
    // Switch directly to a pinned bottom-bar tab instead of pushing a duplicate stack screen.
    if (readKinIsHome() && barState.tabs.includes(id)) {
      appAtomRegistry.set(kinHomeTabAtom, { tab: id });
      if ((navigation.getState()?.index ?? 0) > 0) navigation.dispatch(StackActions.popToTop());
      return;
    }
    const body = kinHomeTabBody({
      tab: id,
      space: layout !== undefined,
      accessEnded: false,
      work: true,
    });
    if (body._tag === "list") {
      navigation.dispatch(StackActions.push("KinList", { ...target, list: body.list }));
    } else if (body._tag === "space") {
      navigation.dispatch(StackActions.push("KinSpace", { ...target, space: body.space }));
    } else if (body._tag === "place") {
      navigation.dispatch(
        StackActions.push("KinWork", {
          ...target,
          show: body.place,
          ...(body.searchDeals ? { view: "deals" } : {}),
        }),
      );
    }
  };

  return (
    <>
      <KinWorkFrame
        title={gt`All spaces`}
        onBack={() => navigation.goBack()}
        showTop={problem}
        pull={pull}
      >
        {problem === null ? null : <Notice tone="danger" message={problem} />}
        {model.spaces.length > 0 ? (
          <ListSection
            title={gt`Spaces`}
            footer={
              canPin
                ? model.full
                  ? gt`3 of 3 bottom bar tabs pinned. Tap Unpin or Pin to swap a tab.`
                  : gt`Pin up to 3 spaces to your bottom bar. Team defaults stay unchanged.`
                : undefined
            }
          >
            {model.spaces.map((item, index) => (
              <Fragment key={item.id}>
                {index === 0 ? null : <View className="ml-13 h-px bg-border-subtle" />}
                <SpaceDirectoryRow
                  symbol={item.symbol}
                  title={item.title}
                  shared={item.shared}
                  badge={item.badge}
                  pinned={item.pinned}
                  canPin={canPin}
                  busy={saving !== null}
                  savingThis={saving === item.id}
                  onOpen={() => openChoice(item.id, item.layout)}
                  onTogglePin={() => togglePin({ id: item.id, title: item.title })}
                />
              </Fragment>
            ))}
          </ListSection>
        ) : null}
        {model.other.length > 0 ? (
          <ListSection title={gt`More`}>
            {model.other.map((item, index) => (
              <Fragment key={item.id}>
                {index === 0 ? null : <View className="ml-13 h-px bg-border-subtle" />}
                <SpaceDirectoryRow
                  symbol={item.symbol}
                  title={item.title}
                  shared={false}
                  badge={null}
                  pinned={item.pinned}
                  canPin={canPin}
                  busy={saving !== null}
                  savingThis={saving === item.id}
                  onOpen={() => openChoice(item.id)}
                  onTogglePin={() => togglePin({ id: item.id, title: item.title })}
                />
              </Fragment>
            ))}
          </ListSection>
        ) : null}
        {canPin || canSetSections ? (
          <ListSection title={gt`Customize`}>
            {canPin ? (
              <SettingsRow
                label={gt`Bottom bar`}
                icon="slider.horizontal.3"
                value={
                  personalCustomized
                    ? gt`Custom · ${{ count: model.pinned.length }} of 3`
                    : gt`Team default`
                }
                onPress={() => navigation.navigate("KinBar", target)}
              />
            ) : null}
            {canPin && personalCustomized ? (
              <>
                <View className="ml-13 h-px bg-border-subtle" />
                <ListActionRow
                  icon="arrow.uturn.backward"
                  label={m(KIN_BAR_COPY.followTeam)}
                  disabled={saving !== null}
                  loading={saving === "reset"}
                  onPress={() => void applyPersonal("reset", { kind: "reset" })}
                />
              </>
            ) : null}
            {canSetSections ? (
              <>
                {canPin ? <View className="ml-13 h-px bg-border-subtle" /> : null}
                <SettingsRow
                  labelWholeWords
                  icon="square.grid.2x2"
                  label={gt`Sections`}
                  onPress={() => navigation.navigate("KinSections", target)}
                />
                {dealsOn ? (
                  <>
                    <View className="ml-13 h-px bg-border-subtle" />
                    <KinDealsSettingsRow {...target} />
                  </>
                ) : null}
              </>
            ) : null}
          </ListSection>
        ) : null}
        {model.archived.length > 0 ? (
          <ListSection title={gt`Archived`} footer={gt`Open an archived space to restore it.`}>
            {model.archived.map((space, index) => (
              <Fragment key={space.id}>
                {index === 0 ? null : <View className="ml-13 h-px bg-border-subtle" />}
                <SpaceDirectoryRow
                  symbol={space.symbol}
                  title={space.name}
                  shared={space.shared}
                  archived
                  onOpen={() =>
                    navigation.dispatch(
                      StackActions.push("KinSpace", { ...target, space: space.id }),
                    )
                  }
                />
              </Fragment>
            ))}
          </ListSection>
        ) : null}
      </KinWorkFrame>
      {activeReplace !== null ? (
        <KinPlainSheet title={gt`Bottom bar is full`} onClose={() => setReplaceFor(null)}>
          <View className="gap-4 px-4 pt-7 pb-10">
            <ListSection
              title={gt`Replace a tab with ${{ title: activeReplace.title }}`}
              footer={gt`Only your bottom bar changes. Team defaults stay unchanged.`}
            >
              {model.pinned.map((pinnedId, index) => {
                const pinnedTitle = choiceById.get(pinnedId)?.title ?? pinnedId;
                return (
                  <Fragment key={pinnedId}>
                    {index === 0 ? null : <View className="ml-13 h-px bg-border-subtle" />}
                    <ListActionRow
                      icon={kinBarChoiceSymbol(pinnedId, icons[pinnedId])}
                      label={gt`Replace ${{ title: pinnedTitle }}`}
                      disabled={saving !== null}
                      onPress={() => replacePin(pinnedId, activeReplace.id)}
                    />
                  </Fragment>
                );
              })}
            </ListSection>
            <ListSection>
              <ListActionRow
                icon="slider.horizontal.3"
                label={gt`Manage bottom bar`}
                onPress={() => {
                  setReplaceFor(null);
                  navigation.navigate("KinBar", target);
                }}
              />
              <View className="ml-13 h-px bg-border-subtle" />
              <ListActionRow icon="xmark" label={gt`Cancel`} onPress={() => setReplaceFor(null)} />
            </ListSection>
          </View>
        </KinPlainSheet>
      ) : null}
    </>
  );
}

function SpaceDirectoryRow({
  symbol,
  title,
  shared,
  badge = null,
  pinned = false,
  canPin = false,
  busy = false,
  savingThis = false,
  archived = false,
  onOpen,
  onTogglePin,
}: {
  readonly symbol: AppSymbolName;
  readonly title: string;
  readonly shared: boolean;
  readonly badge?: string | null;
  readonly pinned?: boolean;
  readonly canPin?: boolean;
  readonly busy?: boolean;
  readonly savingThis?: boolean;
  readonly archived?: boolean;
  readonly onOpen: () => void;
  readonly onTogglePin?: () => void;
}) {
  const gt = useGT();
  const grows = useKinTextGrows();
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  const openLabel = [
    title,
    shared ? gt`Shared with team` : null,
    badge === null ? null : gt`${{ count: badge }} need you`,
    pinned ? gt`Pinned to bottom bar` : null,
    archived ? gt`Archived` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const pinControl = canPin ? (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: pinned, disabled: busy }}
      className="min-h-[44px] justify-center active:opacity-60"
      disabled={busy}
      accessibilityLabel={
        pinned ? gt`Unpin ${{ title }} from bottom bar` : gt`Pin ${{ title }} to bottom bar`
      }
      onPress={onTogglePin}
    >
      <Chip
        icon={savingThis ? undefined : pinned ? "pin.slash" : "pin"}
        leading={savingThis ? <AppActivityIndicator /> : undefined}
        label={pinned ? gt`Unpin` : gt`Pin`}
        selected={pinned}
      />
    </Pressable>
  ) : null;

  return (
    <View className="bg-grouped-card">
      <View className={grows ? "flex-col" : "flex-row items-center"}>
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={openLabel}
          onPress={onOpen}
          android_ripple={{ color: rippleStyle.backgroundColor }}
          unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
          className={grows ? "w-full" : "min-w-0 flex-1"}
        >
          <View className="min-h-14 flex-row items-center gap-3 py-3 pr-2 pl-4">
            <View className="size-6 items-center justify-center">
              <SymbolView
                name={symbol}
                size={Platform.OS === "android" ? 24 : 22}
                tintColorClassName={archived ? "accent-icon-muted" : "accent-icon"}
                type="monochrome"
                weight="regular"
              />
            </View>
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Text
                textRole="body"
                numberOfLines={archived || grows ? undefined : 1}
                className={
                  archived
                    ? "min-w-0 shrink text-foreground-muted"
                    : "min-w-0 shrink text-foreground"
                }
              >
                {title}
              </Text>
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
            {badge === null ? null : (
              <View
                accessible
                accessibilityLabel={gt`${{ count: badge }} need you`}
                className="min-w-5 items-center rounded-full bg-danger px-1.5 py-0.5"
              >
                <Text
                  textRole="caption"
                  className="font-t3-bold tabular-nums text-danger-foreground"
                >
                  {badge}
                </Text>
              </View>
            )}
            {canPin ? null : (
              <View className="pr-2">
                <SymbolView
                  name="chevron.right"
                  size={16}
                  tintColorClassName="accent-chevron"
                  type="monochrome"
                  weight="semibold"
                />
              </View>
            )}
          </View>
        </RowPressable>
        {pinControl === null ? null : (
          <View className={grows ? "flex-row pb-3 pl-13 pr-4" : "pr-3 pl-1"}>{pinControl}</View>
        )}
      </View>
    </View>
  );
}
