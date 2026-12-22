import { type StaticScreenProps, useFocusEffect, useNavigation } from "@react-navigation/native";
import {
  AVALON_DEALS,
  avalonDealsNotRead,
  avalonDealsRaised,
  avalonDealsRaisedInput,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { AvalonWorkPrincipal } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useCallback, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { useAppForeground } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonResultRow, useAvalonResultReturn } from "./components/AvalonResultReturn";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { AvalonDealRowButton } from "./AvalonDealsList";
import { FormMessage, NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { AvalonResultGate } from "./components/AvalonResultGate";
import { useAvalonDeals } from "./state/useAvalonDeals";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./state/useAvalonWork";

const isPrincipal = Schema.is(AvalonWorkPrincipal);

export type AvalonDealsConcernParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The label as What we hear counts it. */
  readonly concern: string;
  /** Older Deals routes carry only the person's id. */
  readonly owner?: string | AvalonWorkPrincipal;
};

/** The deals one concern of What we hear was raised on, as the reader sees them. */
export function AvalonDealsConcernScreen({ route }: StaticScreenProps<AvalonDealsConcernParams>) {
  const target = targetOf(route.params);
  const { concern, owner } = route.params;
  const principal = typeof owner === "string" ? { _tag: "person", personId: owner } : owner;
  if (target === null || (principal !== undefined && !isPrincipal(principal)))
    return <FormMessage title={AVALON_DEALS.whatWeHear}>{NO_LINK}</FormMessage>;
  return (
    <AvalonResultGate
      {...target}
      method="workRead"
      title={AVALON_DEALS.whatWeHear}
      refused={AVALON_DEALS.refused}
    >
      {() => (
        <AvalonDealsConcern
          {...target}
          key={JSON.stringify([principal, concern])}
          concern={concern}
          owner={principal}
        />
      )}
    </AvalonResultGate>
  );
}

type Concern = AvalonWorkTarget & {
  readonly concern: string;
  readonly owner: AvalonWorkPrincipal | undefined;
};

function AvalonDealsConcern(props: Concern) {
  const gt = useGT();
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const { environmentId, orgId, concern } = props;
  const { names } = useAvalonWorkDirectory({ environmentId, orgId }, true);
  const { state, refresh, waiting } = useAvalonDeals(
    props,
    avalonDealsRaisedInput({ orgId, ...(props.owner && { owner: props.owner }) }, concern),
  );
  const foreground = useAppForeground();
  const [requested, setRequested] = useState(false);
  // A cached answer can't establish which deals the host will still show on Back.
  useFocusEffect(
    useCallback(() => {
      if (!foreground) return;
      refresh();
      setRequested(true);
      return () => setRequested(false);
    }, [foreground, refresh]),
  );
  const pending = !requested || waiting || state._tag === "loading";
  const ready = !pending && state._tag === "ready" && !state.stale;
  const place = useAvalonResultReturn(ready);
  const now = new Date(useNowMinuteMs());
  const notRead = avalonDealsNotRead(state);
  return (
    <AvalonWorkFrame
      scrollRef={place.scrollRef}
      title={ready && state.value.deals.length > 0 ? concern : AVALON_DEALS.whatWeHear}
      onBack={() => navigation.goBack()}
    >
      {pending ? (
        <AvalonWorkLoading label={AVALON_DEALS.whatWeHear} />
      ) : ready && state.value.deals.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`No matching deals`}
          detail={gt`None of the deals you can see have this concern.`}
        />
      ) : ready ? (
        <View className="gap-2">
          <ListSection>
            {avalonDealsRaised(state.value.stages, state.value.deals, names, now).map((row) => (
              <AvalonResultRow key={row.key} id={row.key} place={place}>
                <AvalonDealRowButton
                  inset
                  row={row}
                  pill={row.pill}
                  onPress={() => {
                    place.remember(row.key);
                    openRecord("AvalonDeal", {
                      environmentId: String(environmentId),
                      orgId: String(orgId),
                      deal: row.key,
                    });
                  }}
                />
              </AvalonResultRow>
            ))}
            {state.value.more === 0 ? null : (
              <ListRowLayout label={AVALON_DEALS.more(state.value.more)} disabled />
            )}
          </ListSection>
          <Text textRole="footnote" className="px-1 text-foreground-muted">
            {AVALON_DEALS.raisedBy}
          </Text>
        </View>
      ) : state._tag === "ready" ? (
        <AvalonLoadFailed title={AVALON_DEALS.loadFailed} cause={null} onRetry={refresh} />
      ) : notRead !== null || state._tag !== "failed" ? (
        <EmptyState variant="plain" {...(notRead ?? AVALON_DEALS.refused)} />
      ) : (
        <AvalonLoadFailed title={AVALON_DEALS.loadFailed} cause={state.cause} onRetry={refresh} />
      )}
    </AvalonWorkFrame>
  );
}
