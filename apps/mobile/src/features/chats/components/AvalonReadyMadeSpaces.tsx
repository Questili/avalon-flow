import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_CONNECT_AI } from "@t3tools/client-runtime/avalon/avalonIntro";
import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import { avalonLeadNoModel } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  AVALON_READY_MADE_COPY as COPY,
  avalonReadyMade,
} from "@t3tools/client-runtime/avalon/engine/readyMade";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { AvalonEngineStarter } from "@t3tools/contracts/avalonEngineBuild";
import { useGT, useMessages } from "gt-react-native";
import { use, useRef, type ComponentRef } from "react";
import { Platform, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { RowPressable } from "../../../components/ui/RowPressable";
import { useEnvironmentScope } from "../../../state/session";
import { useAvalonAgentModelOptions } from "../AvalonAgentModelRow";
import { avalonHaptics } from "../avalonHaptics";
import { AvalonConnectAiLine } from "./AvalonIntro";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "./AvalonSkeletons";
import { AvalonWorkAboveKeyboard, AvalonWorkTextField } from "./AvalonWorkPieces";
import { retryAvalonAccess } from "../state/avalonClient";
import { readAvalonHomeScope, readAvalonIsHome } from "../state/avalonHome";
import { isAvalonHomeTarget, setAvalonHomeTab } from "../state/avalonHomeTab";
import { useAvalonNeedsAi } from "../state/useAvalonFirstAgent";
import { useAvalonHostAt } from "../state/useAvalonHost";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { appAtomRegistry } from "../../../state/atom-registry";
import { engineIcon } from "../engine/engineIcon";
import { useAvalonEngineOwner } from "../engine/govern/useAvalonEngineGovern";
import { avalonEngineShownAtom, useAvalonEngineSpaces } from "../engine/useAvalonEngine";
import {
  useAvalonEngineStarterAdd,
  useAvalonEngineStarters,
  useAvalonSpaceAsk,
  useAvalonSpaceAskSends,
  useEngineTellChief,
} from "../engine/useEngineBuild";
import { cn } from "../../../lib/cn";
import { useAvalonTextStacks } from "./avalonTextGrows";

/** Adding one, with what to say when it wasn't. Back from the new Space is Home. */
export function useAddReadyMade(target: AvalonWorkTarget) {
  const navigation = useNavigation();
  const m = useMessages();
  const { add, adding, failed, may } = useAvalonEngineStarterAdd(target);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  return {
    adding,
    disabled: adding !== null || !online || !may,
    add: async (one: AvalonEngineStarter) => {
      const asks = await add(one);
      if (asks === null) return avalonHaptics.error();
      avalonHaptics.success();
      if (navigation.canGoBack()) navigation.dispatch(StackActions.popToTop());
      navigation.navigate("AvalonEngine", { ...target, space: one.space, asks });
    },
    problem: failed === null ? null : <Notice tone="danger" message={m(failed)} />,
  };
}

/** Where a Space starts: a box to say what to keep, and the ready-made ones, each a tap from being live. */
export function AvalonReadyMadeSpaces(props: {
  readonly target: AvalonWorkTarget;
  /** Lists what is being built as well, where nothing beside this does. */
  readonly withDrafts?: boolean;
}) {
  const stacks = useAvalonTextStacks();
  const { target } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  const owner = useAvalonEngineOwner(target.environmentId);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const starters = useAvalonEngineStarters(target, owner);
  const shown = useAtomValue(avalonEngineShownAtom(target));
  const adds = useAddReadyMade(target);
  const { drafts, offered } = avalonReadyMade(
    starters._tag === "ready" ? starters.value.starters : [],
    props.withDrafts === true ? shown.drafts : [],
  );
  const openDraft = (draft: string) =>
    navigation.navigate("AvalonEngineDraft", { ...target, draft });
  return (
    <>
      {drafts.length === 0 ? null : (
        <ListSection>
          {drafts.map((draft) => (
            <ListRow
              key={draft.draftId}
              icon={engineIcon(draft.icon)}
              label={draft.name}
              detail={m(COPY.draft)}
              onPress={() => openDraft(draft.draftId)}
            />
          ))}
        </ListSection>
      )}
      <OwnSpace target={target} />
      {adds.problem}
      {!owner ? null : starters._tag === "loading" && online ? (
        <AvalonSkeletonStatus label={gt`Loading`}>
          <AvalonWorkRowSkeletons />
        </AvalonSkeletonStatus>
      ) : starters._tag === "failed" ? (
        <AvalonLoadFailed
          title={gt`Couldn't load the ready-made Spaces`}
          cause={starters.cause}
          onRetry={() => {
            retryAvalonAccess(target.environmentId);
            starters.refresh();
          }}
        />
      ) : null}
      {offered.length === 0 ? null : (
        <ListSection title={m(COPY.orReady)}>
          {offered.map((one) =>
            one.status !== "available" ? (
              <ListRow
                key={one.space}
                icon={engineIcon(one.icon)}
                label={one.name}
                description={one.summary}
                detail={m(one.status === "draft" ? COPY.draft : COPY.archived)}
                onPress={() =>
                  one.status === "draft"
                    ? openDraft(one.space)
                    : navigation.navigate("AvalonEngine", { ...target, space: one.space })
                }
              />
            ) : (
              <View
                key={one.space}
                className={cn(
                  "bg-grouped-card",
                  stacks ? "items-start pb-3" : "flex-row items-center pr-4",
                )}
              >
                <RowPressable
                  accessibilityRole="button"
                  accessibilityLabel={`${one.name}, ${one.summary}`}
                  onPress={() =>
                    navigation.navigate("AvalonEngineStarter", { ...target, starter: one.space })
                  }
                  android_ripple={{ color: rippleStyle.backgroundColor }}
                  unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
                  className={cn("bg-grouped-card", stacks ? "self-stretch" : "min-w-0 flex-1")}
                >
                  <ListRowLayout
                    icon={engineIcon(one.icon)}
                    label={one.name}
                    description={one.summary}
                  />
                </RowPressable>
                {adds.adding === one.space ? (
                  <View className={stacks ? "px-4" : ""}>
                    <AddingReadyMade />
                  </View>
                ) : (
                  <View className={stacks ? "px-4" : ""}>
                    <Button
                      size="compact"
                      tone="secondary"
                      label={m(COPY.add)}
                      accessibilityLabel={gt`Add ${{ name: one.name }}`}
                      disabled={adds.disabled}
                      onPress={() => void adds.add(one)}
                    />
                  </View>
                )}
              </View>
            ),
          )}
        </ListSection>
      )}
    </>
  );
}

export function AddingReadyMade() {
  const m = useMessages();
  return (
    <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2">
      <AppActivityIndicator size="small" />
      <Text textRole="footnote" className="min-w-0 shrink text-foreground-muted">
        {m(COPY.adding)}
      </Text>
    </View>
  );
}

/** Says what to keep track of to the Chief of staff. Without an AI account it signs one in first. */
function OwnSpace({ target }: { readonly target: AvalonWorkTarget }) {
  const { environmentId } = target;
  const navigation = useNavigation();
  const m = useMessages();
  const owner = useAvalonEngineOwner(environmentId);
  const tellChief = useEngineTellChief(target);
  const ask = useAvalonSpaceAsk(target, tellChief, m);
  const online = avalonHostLink(useAvalonHostAt(environmentId)) === "connected";
  const { checking, modelOptions } = useAvalonAgentModelOptions(environmentId);
  const canSignIn = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const stuck =
    tellChief === null && !checking && modelOptions.length === 0 && (!canSignIn || !owner);
  const waits = ask.waiting && !checking && modelOptions.length === 0;
  const block = useRef<ComponentRef<typeof View>>(null);
  const aboveKeyboard = use(AvalonWorkAboveKeyboard);
  // The button comes up with the field, not only the field.
  const lift = () => {
    if (block.current !== null) aboveKeyboard?.(block.current);
  };
  const submit = () => {
    if (tellChief !== null) return void ask.send();
    ask.wait();
    // Chats is where a new company's Chief of staff is made, and then these are sent.
    const homeScope = readAvalonIsHome() ? readAvalonHomeScope() : null;
    if (isAvalonHomeTarget(homeScope, target)) {
      setAvalonHomeTab(appAtomRegistry, homeScope!, "chats");
    }
    if (navigation.canGoBack()) navigation.dispatch(StackActions.popToTop());
    if (modelOptions.length === 0) navigation.navigate("SettingsProviderAccounts");
  };
  return (
    <View ref={block} collapsable={false} className="gap-3">
      <ListSection
        {...(stuck
          ? { footer: m(avalonLeadNoModel(false).detail) }
          : waits
            ? { footer: m(AVALON_CONNECT_AI.waits) }
            : {})}
      >
        <AvalonWorkAboveKeyboard value={lift}>
          <AvalonWorkTextField
            label={m(AVALON_ENGINE_PAGE_COPY.newSpaceAsk)}
            placeholder={m(COPY.askExample)}
            value={ask.words}
            multiline
            disabled={ask.busy || stuck}
            onChangeText={ask.setWords}
          />
        </AvalonWorkAboveKeyboard>
      </ListSection>
      {ask.problem === null ? null : <Notice tone="danger" message={ask.problem} />}
      <Button
        fullWidth
        tone="secondary"
        icon="bubble.left"
        label={m(COPY.send)}
        loading={ask.busy}
        disabled={ask.busy || stuck || !online || ask.words.trim() === ""}
        onPress={submit}
      />
    </View>
  );
}

/** An owner whose company has no Space yet, once the host has said so. */
export function useAvalonNeedsSpace(target: AvalonWorkTarget): boolean {
  const owner = useAvalonEngineOwner(target.environmentId);
  const read = useAvalonEngineSpaces(target);
  return owner && read._tag === "ready" && read.value.spaces.length === 0;
}

/** Among an owner's chats until the company keeps something here: the ready-made Spaces. */
export function AvalonStart({ target }: { readonly target: AvalonWorkTarget }) {
  const m = useMessages();
  const needsAi = useAvalonNeedsAi(target);
  const canSignIn = useEnvironmentScope(target.environmentId, AuthProvidersManageScope);
  if (!useAvalonNeedsSpace(target)) return null;
  return (
    <View className="gap-5 px-4 py-4">
      {/* Anyone else reads who to ask under the box below. */}
      {needsAi && canSignIn ? <AvalonConnectAiLine environmentId={target.environmentId} /> : null}
      <View className="gap-1 px-1">
        <Text textRole="title" accessibilityRole="header" className="font-t3-bold text-foreground">
          {m(AVALON_HOME.start)}
        </Text>
        <Text textRole="body" className="text-foreground-muted">
          {m(AVALON_HOME.startSays)}
        </Text>
      </View>
      <AvalonReadyMadeSpaces target={target} withDrafts />
    </View>
  );
}

/** Sends what waited for the first agent, from Chats. */
export function AvalonSpaceAskSender({ target }: { readonly target: AvalonWorkTarget }) {
  useAvalonSpaceAskSends(target, useEngineTellChief(target), useMessages(), (problem) =>
    Dialog.alert(problem),
  );
  return null;
}

/** Over Chats, for someone with no Space who can't add one. */
export function AvalonNoSpaces({ target }: { readonly target: AvalonWorkTarget }) {
  const m = useMessages();
  const owner = useAvalonEngineOwner(target.environmentId);
  const read = useAvalonEngineSpaces(target);
  if (owner || read._tag !== "ready" || read.value.spaces.length > 0) return null;
  return (
    <Text textRole="body" className="px-6 py-2 text-foreground-muted">
      {m(COPY.ownersAdd)}
    </Text>
  );
}
