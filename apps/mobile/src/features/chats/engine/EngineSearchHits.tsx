import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { AVALON_SEARCH } from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonSearchStands } from "@t3tools/client-runtime/avalon/avalonSearchStands";
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import type { AvalonLookContext } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  AVALON_ENGINE_SEARCH_MAX,
  avalonEngineHitLabel,
  avalonEngineHitLate,
  avalonEngineHitMeta,
  avalonEngineSearchGroups,
  avalonFoundLine,
  makeAvalonEngineSearchClient,
} from "@t3tools/client-runtime/avalon/engine/search";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type { AvalonEngineSearchHit } from "@t3tools/contracts/avalonEngineSearch";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { RecordRow } from "../../../components/ui/RecordRow";
import { AvalonLoadFailedRow } from "../components/AvalonLoadFailed";
import { AvalonResultRow, type AvalonResultReturn } from "../components/AvalonResultReturn";
import { avalonHookApp } from "../state/avalonHookApp";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { useNowMinuteMs } from "../../../lib/clock";
import { engineLocale } from "./enginePage";
import { engineIcon } from "./engineIcon";
import { engineQuickAddRows, type QuickAddRead } from "./engineSearch";
import { useAvalonEngineSearch } from "./useEngineSearch";
import { avalonEngineShownAtom } from "./useAvalonEngine";

const { registry, runtime } = avalonHookApp;
const client = makeAvalonEngineSearchClient(runtime);

/** A return needs both reads to settle before measuring the rows below them. */
export function useEngineSearchHits(target: AvalonWorkTarget, text: string, active: boolean) {
  const { environmentId, orgId } = target;
  const words = active ? text.trim().slice(0, AVALON_ENGINE_SEARCH_MAX) : "";
  const { state, retry: searchAgain } = useAvalonEngineSearch(target, words);
  const [quickAdd, setQuickAdd] = useState<QuickAddRead>(null);
  if (!active && quickAdd !== null) setQuickAdd(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reauthorize actions and defaults each time search becomes visible
  useEffect(() => {
    if (!active || quickAdd !== null) return;
    let cancelled = false;
    void runAvalonCommand(registry, client.engineQuickAdd, {
      environmentId,
      input: { orgId },
    }).then((result) => {
      if (!cancelled) setQuickAdd(result);
    });
    return () => {
      cancelled = true;
    };
  }, [active, environmentId, orgId, quickAdd]);

  const answered = state.answered === words;
  const hits = answered ? (state.hits ?? []) : [];
  return {
    hits,
    adds: engineQuickAddRows(quickAdd, words),
    more: answered && state.more,
    retry: () => setQuickAdd(null),
    /** Whether an empty `hits` means nothing matched. */
    stands: avalonSearchStands(state, words),
    searchAgain,
    ready: active && quickAdd !== null && !state.loading && (answered || state.failed !== null),
  };
}

/** Ranked Space search hits and matching quick-add actions inside mobile global search. */
export function EngineSearchHits(props: {
  readonly target: AvalonWorkTarget;
  readonly results: ReturnType<typeof useEngineSearchHits>;
  readonly place: AvalonResultReturn;
  /** The rest of the search failed too, and says so for both. */
  readonly saidElsewhere: boolean;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId } = props.target;
  const { zone } = useAvalonWorkZone(props.target);
  const context = {
    now: useNowMinuteMs(),
    zone: zone ?? undefined,
    locale: engineLocale(useLocale()),
    m,
  };
  const { spaces } = useAtomValue(avalonEngineShownAtom(props.target));
  const { hits, adds, more, retry, stands, searchAgain } = props.results;
  const failed = stands._tag === "failed" && !props.saidElsewhere ? stands : null;
  if (hits.length === 0 && failed === null && adds.rows.length === 0 && adds.status === "ready")
    return null;
  const groups = avalonEngineSearchGroups(hits);

  const openHit = (hit: AvalonEngineSearchHit) => {
    props.place.remember(`engine:${hit.id}`);
    navigation.dispatch(
      StackActions.push("AvalonEngineRecord", {
        environmentId: String(environmentId),
        orgId: String(orgId),
        space: hit.space,
        record: hit.id,
      }),
    );
  };

  return (
    <View className="gap-3 px-4 pb-2">
      {adds.status === "loading" ? (
        <AppActivityIndicator />
      ) : adds.status === "failed" ? (
        <ListSection title={gt`Add`}>
          <AvalonLoadFailedRow
            title={m(AVALON_ENGINE_MANAGE_COPY.loadFailed)}
            cause={adds.cause}
            onRetry={retry}
          />
        </ListSection>
      ) : adds.rows.length === 0 ? null : (
        <ListSection title={gt`Add`}>
          {adds.rows.map(({ id, description, form }) => (
            <AvalonResultRow key={id} id={id} place={props.place}>
              <ListActionRow
                label={form.doable.label}
                description={description}
                icon="plus"
                onPress={() => {
                  props.place.remember(id);
                  navigation.navigate("AvalonEngineForm", { environmentId, orgId, ...form });
                }}
              />
            </AvalonResultRow>
          ))}
        </ListSection>
      )}
      {failed === null ? null : (
        <ListSection>
          <AvalonLoadFailedRow
            title={m(AVALON_SEARCH.spacesFailed)}
            cause={failed.cause}
            onRetry={searchAgain}
          />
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
            const late = avalonEngineHitLate(hit, context);
            return (
              <AvalonResultRow key={hit.id} id={`engine:${hit.id}`} place={props.place}>
                <RecordRow
                  title={hit.title}
                  accessibilityLabel={avalonEngineHitLabel(hit, late)}
                  separated={index < group.hits.length - 1}
                  done={hit.done === true}
                  {...(line === "" ? {} : { line })}
                  {...(late === null ? {} : { mark: { text: late, tone: "late" as const } })}
                  onPress={() => openHit(hit)}
                />
              </AvalonResultRow>
            );
          })}
        </ListSection>
      ))}
      {more ? (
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
  readonly context: AvalonLookContext;
  readonly separated: boolean;
  readonly onOpen: () => void;
}) {
  const { hit } = props;
  const late = avalonEngineHitLate(hit, props.context);
  const line = [hit.stage, avalonFoundLine(hit, props.kind)].filter(Boolean).join(" · ");
  return (
    <RecordRow
      title={hit.title}
      accessibilityLabel={avalonEngineHitLabel(hit, late)}
      separated={props.separated}
      done={hit.done === true}
      {...(line === "" ? {} : { line })}
      {...(late === null ? {} : { mark: { text: late, tone: "late" as const } })}
      onPress={props.onOpen}
    />
  );
}
