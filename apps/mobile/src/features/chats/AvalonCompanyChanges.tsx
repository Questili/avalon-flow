import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_COMPANY_CHANGES,
  avalonCompanyChangeRow,
  avalonCompanyUndoneText,
} from "@t3tools/client-runtime/avalon/avalonCompanyChanges";
import { AVALON_COMPANY } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { useNowMinuteMs } from "../../lib/clock";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  AvalonGateView,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkStaleNotice,
} from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { useAvalonGate } from "./state/useAvalonHost";
import { useAvalonCompanyHistory, useAvalonCompanyUndo } from "./state/useAvalonMoney";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonCompanyChangesParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** Company details → Changes: who changed what, with Undo. */
export function AvalonCompanyChangesScreen({
  route,
}: StaticScreenProps<AvalonCompanyChangesParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  return (
    <AvalonWorkFrame title={m(AVALON_COMPANY_CHANGES.title)} onBack={() => navigation.goBack()}>
      {environmentId === null || orgId === null ? (
        <EmptyState variant="plain" {...AVALON_COMPANY.noAvalon} />
      ) : (
        <Changes environmentId={environmentId} orgId={orgId} />
      )}
    </AvalonWorkFrame>
  );
}

function Changes(props: AvalonWorkTarget) {
  const m = useMessages();
  const gate = useAvalonGate(
    avalonClient.companyRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const { busy, undo } = useAvalonCompanyUndo(props);
  const [older, setOlder] = useState(0);
  const [said, setSaid] = useState<{ readonly text: string; readonly failed: boolean } | null>(
    null,
  );
  const nowMs = useNowMinuteMs();
  if (gate !== null)
    return (
      <AvalonGateView
        gate={gate}
        refused={AVALON_COMPANY.onlyOwner}
        label={m(AVALON_COMPANY_CHANGES.title)}
      />
    );
  const putBack = async (number: number) => {
    setSaid(null);
    const done = await undo(number);
    if (done === null) return;
    setSaid(
      done.ok
        ? { text: avalonCompanyUndoneText(done.value, m), failed: false }
        : { text: `${m(AVALON_COMPANY_CHANGES.undoFailed)} ${done.problem}`, failed: true },
    );
  };
  return (
    <>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {m(AVALON_COMPANY_CHANGES.detail)}
      </Text>
      {said === null ? null : (
        <Notice message={said.text} {...(said.failed ? { tone: "danger" as const } : {})} />
      )}
      <ChangesPage
        {...props}
        before={null}
        older={older}
        nowMs={nowMs}
        busy={busy}
        onUndo={(number) => void putBack(number)}
        onOlder={() => setOlder(older + 1)}
      />
    </>
  );
}

function ChangesPage(
  props: AvalonWorkTarget & {
    /** Null for the newest. */
    readonly before: number | null;
    /** How many pages past this one are open. */
    readonly older: number;
    readonly nowMs: number;
    readonly busy: number | null;
    readonly onUndo: (number: number) => void;
    readonly onOlder: () => void;
  },
) {
  const m = useMessages();
  const { state, refresh } = useAvalonCompanyHistory(props, props.before);
  if (state._tag === "loading")
    return <AvalonWorkLoading label={m(AVALON_COMPANY_CHANGES.loading)} />;
  if (state._tag !== "ready")
    return (
      <AvalonLoadFailed
        title={m(AVALON_COMPANY_CHANGES.loadFailed)}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={refresh}
      />
    );
  const { entries, before } = state.value;
  if (
    props.before === null &&
    before === undefined &&
    !entries.some(({ kind }) => kind !== "first")
  )
    return (
      <EmptyState
        variant="plain"
        title={m(AVALON_COMPANY_CHANGES.title)}
        detail={m(AVALON_COMPANY_CHANGES.none)}
      />
    );
  return (
    <>
      {state.stale && props.before === null ? (
        <AvalonWorkStaleNotice environmentId={props.environmentId} onRetry={refresh} />
      ) : null}
      {entries.map((entry) => {
        const row = avalonCompanyChangeRow(entry, new Date(props.nowMs), m);
        return (
          <ListSection key={row.number}>
            <View className="gap-2 px-4 py-3">
              <View className="gap-0.5">
                <Text textRole="body" className="text-foreground">
                  {row.title}
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {row.time}
                </Text>
              </View>
              {row.lines.map((line) => (
                <View key={line.key} accessible>
                  <Text textRole="footnote" className="text-foreground-muted">
                    {line.label}
                  </Text>
                  <Text textRole="body" className="text-foreground">
                    {line.text}
                  </Text>
                </View>
              ))}
            </View>
            {row.canUndo ? (
              <ListActionRow
                icon="arrow.uturn.backward"
                label={m(AVALON_COMPANY_CHANGES.undo)}
                disabled={props.busy !== null}
                loading={props.busy === row.number}
                onPress={() => props.onUndo(row.number)}
              />
            ) : null}
          </ListSection>
        );
      })}
      {before === undefined ? null : props.older > 0 ? (
        <ChangesPage {...props} before={before} older={props.older - 1} />
      ) : (
        <ListSection>
          <ListActionRow label={m(AVALON_COMPANY_CHANGES.older)} onPress={props.onOlder} />
        </ListSection>
      )}
    </>
  );
}
