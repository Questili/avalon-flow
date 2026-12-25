import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  avalonEngineHitLabel,
  avalonEngineHitMeta,
  avalonEngineQuickAddDescription,
  avalonEngineQuickAddMatches,
  avalonEngineSearchGroups,
  avalonFoundLine,
  makeAvalonEngineSearchClient,
} from "@t3tools/client-runtime/avalon/engine/search";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type {
  AvalonEngineQuickAddOption,
  AvalonEngineRow,
  AvalonEngineSearchHit,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { RecordRow } from "../../../components/ui/RecordRow";
import { avalonHookApp } from "../state/avalonHookApp";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { engineIcon } from "./engineIcon";
import { useAvalonEngineSearch } from "./useEngineSearch";
import { avalonEngineShownAtom } from "./useAvalonEngine";

const { registry, runtime } = avalonHookApp;
const client = makeAvalonEngineSearchClient(runtime);

/** Ranked Space search hits and matching quick-add actions inside mobile global search. */
export function EngineSearchHits(props: {
  readonly target: AvalonWorkTarget;
  readonly text: string;
  readonly onCount?: (count: number) => void;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const { state } = useAvalonEngineSearch(props.target, props.text);
  const { spaces } = useAtomValue(avalonEngineShownAtom(props.target));
  const [quickAdd, setQuickAdd] = useState<{
    readonly options: ReadonlyArray<AvalonEngineQuickAddOption>;
    readonly about: AvalonEngineRow | undefined;
  }>({ options: [], about: undefined });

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
          key={group.space ?? ""}
          title={group.spaceName ?? m(AVALON_ENGINE_COPY.done)}
          titleIcon={
            group.space === null ? undefined : (
              <SymbolView
                name={engineIcon(spaces.find((one) => one.space === group.space)?.icon)}
                size={14}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            )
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
          {m(AVALON_ENGINE_PAGE_COPY.narrowSearch)}
        </Text>
      ) : null}
    </View>
  );
}

/** A record another list of the Space holds, with the stage it stands at. */
export function EngineFoundRow(props: {
  readonly hit: AvalonEngineSearchHit;
  /** The kind of the list it is shown under, which needn't be said. */
  readonly kind: string;
  readonly separated: boolean;
  readonly onOpen: () => void;
}) {
  const m = useMessages();
  const { hit } = props;
  const line = [hit.stage, avalonFoundLine(hit, props.kind)].filter(Boolean).join(" · ");
  return (
    <RecordRow
      title={hit.title}
      accessibilityLabel={avalonEngineHitLabel(hit)}
      separated={props.separated}
      done={hit.done === true}
      {...(line === "" ? {} : { line })}
      {...(hit.late === true && hit.done !== true
        ? { mark: { text: m(AVALON_ENGINE_COPY.late), tone: "late" as const } }
        : {})}
      onPress={props.onOpen}
    />
  );
}
