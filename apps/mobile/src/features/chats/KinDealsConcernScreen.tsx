import { type StaticScreenProps, useFocusEffect, useNavigation } from "@react-navigation/native";
import {
  KIN_DEALS,
  kinDealsNotRead,
  kinDealsRaised,
  kinDealsRaisedInput,
} from "@t3tools/client-runtime/kin/kinDeals";
import { KinWorkPrincipal } from "@t3tools/contracts";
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
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinResultRow, useKinResultReturn } from "./components/KinResultReturn";
import { KinWorkFrame, KinWorkLoading } from "./components/KinWorkPieces";
import { KinDealRowButton } from "./KinDealsList";
import { FormMessage, NO_LINK, targetOf } from "./KinWorkFormScreens";
import { useKinWorkLink } from "./state/kinWorkLink";
import { KinResultGate } from "./components/KinResultGate";
import { useKinDeals } from "./state/useKinDeals";
import { useKinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";

const isPrincipal = Schema.is(KinWorkPrincipal);

export type KinDealsConcernParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The label as What we hear counts it. */
  readonly concern: string;
  /** Older Deals routes carry only the person's id. */
  readonly owner?: string | KinWorkPrincipal;
};

/** The deals one concern of What we hear was raised on, as the reader sees them. */
export function KinDealsConcernScreen({ route }: StaticScreenProps<KinDealsConcernParams>) {
  const target = targetOf(route.params);
  const { concern, owner } = route.params;
  const principal = typeof owner === "string" ? { _tag: "person", personId: owner } : owner;
  if (target === null || (principal !== undefined && !isPrincipal(principal)))
    return <FormMessage title={KIN_DEALS.whatWeHear}>{NO_LINK}</FormMessage>;
  return (
    <KinResultGate
      {...target}
      method="workRead"
      title={KIN_DEALS.whatWeHear}
      refused={KIN_DEALS.refused}
    >
      {() => (
        <KinDealsConcern
          {...target}
          key={JSON.stringify([principal, concern])}
          concern={concern}
          owner={principal}
        />
      )}
    </KinResultGate>
  );
}

type Concern = KinWorkTarget & {
  readonly concern: string;
  readonly owner: KinWorkPrincipal | undefined;
};

function KinDealsConcern(props: Concern) {
  const gt = useGT();
  const navigation = useNavigation();
  const openRecord = useKinWorkLink();
  const { environmentId, orgId, concern } = props;
  const { names } = useKinWorkDirectory({ environmentId, orgId }, true);
  const { state, refresh, waiting } = useKinDeals(
    props,
    kinDealsRaisedInput({ orgId, ...(props.owner && { owner: props.owner }) }, concern),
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
  const place = useKinResultReturn(ready);
  const now = new Date(useNowMinuteMs());
  const notRead = kinDealsNotRead(state);
  return (
    <KinWorkFrame
      scrollRef={place.scrollRef}
      title={ready && state.value.deals.length > 0 ? concern : KIN_DEALS.whatWeHear}
      onBack={() => navigation.goBack()}
    >
      {pending ? (
        <KinWorkLoading label={KIN_DEALS.whatWeHear} />
      ) : ready && state.value.deals.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`No matching deals`}
          detail={gt`None of the deals you can see have this concern.`}
        />
      ) : ready ? (
        <View className="gap-2">
          <ListSection>
            {kinDealsRaised(state.value.stages, state.value.deals, names, now).map((row) => (
              <KinResultRow key={row.key} id={row.key} place={place}>
                <KinDealRowButton
                  inset
                  row={row}
                  pill={row.pill}
                  onPress={() => {
                    place.remember(row.key);
                    openRecord("KinDeal", {
                      environmentId: String(environmentId),
                      orgId: String(orgId),
                      deal: row.key,
                    });
                  }}
                />
              </KinResultRow>
            ))}
            {state.value.more === 0 ? null : (
              <ListRowLayout label={KIN_DEALS.more(state.value.more)} disabled />
            )}
          </ListSection>
          <Text textRole="footnote" className="px-1 text-foreground-muted">
            {KIN_DEALS.raisedBy}
          </Text>
        </View>
      ) : state._tag === "ready" ? (
        <KinLoadFailed title={KIN_DEALS.loadFailed} cause={null} onRetry={refresh} />
      ) : notRead !== null || state._tag !== "failed" ? (
        <EmptyState variant="plain" {...(notRead ?? KIN_DEALS.refused)} />
      ) : (
        <KinLoadFailed title={KIN_DEALS.loadFailed} cause={state.cause} onRetry={refresh} />
      )}
    </KinWorkFrame>
  );
}
