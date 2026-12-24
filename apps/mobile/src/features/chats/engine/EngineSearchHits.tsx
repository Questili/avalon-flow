import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  AVALON_ENGINE_SEARCH_INITIAL,
  createAvalonEngineSearch,
  avalonEngineHitLabel,
  avalonEngineHitMeta,
  avalonEngineQuickAddDescription,
  avalonEngineQuickAddMatches,
  avalonEngineSearchGroups,
  makeAvalonEngineSearchClient,
  type AvalonEngineSearchState,
} from "@t3tools/client-runtime/avalon/engine/search";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type {
  AvalonEngineQuickAddOption,
  AvalonEngineRow,
  AvalonEngineSearchHit,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { RecordRow } from "../../../components/ui/RecordRow";
import { avalonHookApp } from "../state/avalonHookApp";
import { avalonSchedule, type AvalonWorkTarget } from "../state/useAvalonWork";
import { engineIcon } from "./engineIcon";
import { avalonEngineShownAtom } from "./useAvalonEngine";

const { registry, runtime } = avalonHookApp;
const client = makeAvalonEngineSearchClient(runtime);

/** Ranked Space search hits and matching quick-add actions inside mobile global search. */
export function EngineSearchHits(props: {
  readonly target: AvalonWorkTarget;
  readonly text: string;
  readonly includeDone: boolean;
  readonly onCount?: (count: number) => void;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const { environmentId, orgId } = props.target;
  const [state, setState] = useState<AvalonEngineSearchState>(() => ({
    ...AVALON_ENGINE_SEARCH_INITIAL,
    includeDone: props.includeDone,
  }));
  const { spaces } = useAtomValue(avalonEngineShownAtom(props.target));
  const [quickAdd, setQuickAdd] = useState<{
    readonly options: ReadonlyArray<AvalonEngineQuickAddOption>;
    readonly about: AvalonEngineRow | undefined;
  }>({ options: [], about: undefined });

  const [held, setHeld] = useState<{
    readonly at: string;
    readonly search: ReturnType<typeof createAvalonEngineSearch>;
  }>(() => ({
    at: `${environmentId}:${orgId}`,
    search: createAvalonEngineSearch({
      onChange: setState,
      schedule: avalonSchedule,
      initialIncludeDone: props.includeDone,
      read: ({ text: asked, includeDone: done, limit }) =>
        runAvalonCommand(registry, client.engineSearch, {
          environmentId,
          input: { orgId, text: asked, includeDone: done, limit },
        }),
    }),
  }));

  const at = `${environmentId}:${orgId}`;
  if (held.at !== at) {
    setHeld({
      at,
      search: createAvalonEngineSearch({
        onChange: setState,
        schedule: avalonSchedule,
        initialIncludeDone: props.includeDone,
        read: ({ text: asked, includeDone: done, limit }) =>
          runAvalonCommand(registry, client.engineSearch, {
            environmentId,
            input: { orgId, text: asked, includeDone: done, limit },
          }),
      }),
    });
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resumes after StrictMode remount and abandons in-flight search on unmount
  useEffect(() => {
    held.search.resume();
    return held.search.dispose;
  }, [held.search]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs typed search text to the debounced host query
  useEffect(() => {
    held.search.setText(props.text);
  }, [held.search, props.text]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs include-done toggle to the host query
  useEffect(() => {
    held.search.setIncludeDone(props.includeDone);
  }, [held.search, props.includeDone]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads addable kinds once for the active company
  useEffect(() => {
    let cancelled = false;
    void runAvalonCommand(registry, client.engineQuickAdd, {
      environmentId,
      input: { orgId },
    }).then((result) => {
      if (cancelled || !AsyncResult.isSuccess(result)) return;
      setQuickAdd({ options: result.value.options, about: result.value.about });
    });
    return () => {
      cancelled = true;
    };
  }, [environmentId, orgId]);

  const hits = state.answered === props.text.trim() ? (state.hits ?? []) : [];
  const adds = avalonEngineQuickAddMatches(quickAdd.options, props.text);
  const total = hits.length + adds.length;
  const onCount = props.onCount;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- informs host search screen when Space hits are shown so empty state stays hidden
  useEffect(() => {
    onCount?.(total);
  }, [onCount, total]);

  if (total === 0) return null;
  const groups = avalonEngineSearchGroups(hits);

  const openHit = (hit: AvalonEngineSearchHit) => {
    navigation.dispatch(
      StackActions.push("AvalonEngineRecord", {
        environmentId: String(environmentId),
        orgId: String(orgId),
        space: hit.space,
        record: hit.id,
      }),
    );
  };

  const openAdd = (option: AvalonEngineQuickAddOption) => {
    navigation.navigate("AvalonEngineForm", {
      environmentId: String(environmentId),
      orgId: String(orgId),
      space: option.space,
      doable: option.doable,
      row: null,
    });
  };

  return (
    <View className="gap-3 px-4 pb-2">
      {adds.length === 0 ? null : (
        <ListSection title={gt`Add`}>
          {adds.map((option) => (
            <ListActionRow
              key={`${option.space}:${option.kind}`}
              label={option.doable.label}
              description={avalonEngineQuickAddDescription(option)}
              icon="plus"
              onPress={() => openAdd(option)}
            />
          ))}
        </ListSection>
      )}
      {groups.map((group) => (
        <ListSection
          key={group.space}
          title={group.spaceName}
          titleIcon={
            <SymbolView
              name={engineIcon(spaces.find((one) => one.space === group.space)?.icon)}
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          }
        >
          {group.hits.map((hit, index) => {
            const meta = avalonEngineHitMeta(hit);
            const line = [meta, hit.snippet].filter(Boolean).join(" · ");
            return (
              <RecordRow
                key={hit.id}
                title={hit.title}
                accessibilityLabel={avalonEngineHitLabel(hit)}
                separated={index < group.hits.length - 1}
                done={hit.done === true}
                {...(line === "" ? {} : { line })}
                {...(hit.late === true && hit.done !== true
                  ? { mark: { text: gt`Late`, tone: "late" as const } }
                  : {})}
                onPress={() => openHit(hit)}
              />
            );
          })}
        </ListSection>
      ))}
      {state.more ? (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {gt`Add a word to narrow Space results.`}
        </Text>
      ) : null}
    </View>
  );
}
