import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { KIN_OFFLINE_PAGE } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_BANK_SENDERS,
  kinBankSenderPermissions,
  kinBankSenderRows,
  type KinBankSenderRowView,
} from "@t3tools/client-runtime/kin/kinBankSenders";
import { kinNow } from "@t3tools/client-runtime/kin/kinNow";
import { useEffect, useEffectEvent, useState } from "react";
import { AppState, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { KinLoadFailedRow } from "./components/KinLoadFailed";
import { KinSenderAddress } from "./components/KinSenderAddress";
import { KinStatusChip } from "./components/KinStatusChip";
import { KinWorkLoading } from "./components/KinWorkPieces";
import { kinClient, retryKinAccess } from "./state/kinClient";
import { useKinGate } from "./state/useKinHost";
import { useKinBankSenders } from "./state/useKinMoney";
import { useKinProfiles } from "./state/useKinProfiles";
import type { KinWorkTarget } from "./state/useKinWork";

/** Settings → Company details → Bank alert addresses on the phone, for owner and co-owners only. */
export function KinBankSendersSection(props: KinWorkTarget) {
  const { environmentId, orgId } = props;
  const listPermission = useAtomValue(kinClient.bankSendersList.permissionStateAtom(environmentId));
  const canAddGrant = useAtomValue(kinClient.bankSendersAdd.permissionAtom(environmentId));
  const canRemoveGrant = useAtomValue(kinClient.bankSendersRemove.permissionAtom(environmentId));
  const permissions = kinBankSenderPermissions({
    list: listPermission,
    canAdd: canAddGrant,
    canRemove: canRemoveGrant,
  });
  const gate = useKinGate(
    kinClient.bankSendersList.permissionStateAtom(environmentId),
    environmentId,
  );
  const { state, refresh, remove: removeSender } = useKinBankSenders(props, gate === null);
  useRefreshWhenShown(refresh, gate === null, state._tag === "ready");
  const { held: profiles } = useKinProfiles(environmentId, orgId);
  const [removing, setRemoving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now] = useState(() => kinNow().getTime());

  if (!permissions.visible || state._tag === "refused") return null;

  const ownerName =
    profiles?.profiles.find((person) => person.personId === profiles.ownerPersonId)?.displayName ??
    null;

  if (gate === "offline") {
    return (
      <ListSection title={KIN_BANK_SENDERS.title} footer={KIN_BANK_SENDERS.description}>
        <ListRowLayout label={KIN_OFFLINE_PAGE.detail} />
      </ListSection>
    );
  }
  if (gate === "failed") {
    return (
      <ListSection title={KIN_BANK_SENDERS.title} footer={KIN_BANK_SENDERS.description}>
        <KinLoadFailedRow
          title={KIN_BANK_SENDERS.loadFailed}
          cause={null}
          onRetry={() => retryKinAccess(environmentId)}
        />
      </ListSection>
    );
  }
  if (gate === "loading" || state._tag === "loading") {
    return (
      <ListSection title={KIN_BANK_SENDERS.title} footer={KIN_BANK_SENDERS.description}>
        <KinWorkLoading label={KIN_BANK_SENDERS.loading} />
      </ListSection>
    );
  }
  if (state._tag !== "ready") {
    return (
      <ListSection title={KIN_BANK_SENDERS.title} footer={KIN_BANK_SENDERS.description}>
        <KinLoadFailedRow
          title={KIN_BANK_SENDERS.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
        />
      </ListSection>
    );
  }

  const rows = kinBankSenderRows(state.value.rows, { ownerName, now });

  const remove = async (address: string) => {
    setRemoving(address);
    setProblem(null);
    const outcome = await removeSender(address);
    setRemoving(null);
    refresh();
    if (!outcome.ok) setProblem(outcome.problem || KIN_BANK_SENDERS.removeFailed);
  };

  const askRemove = (address: string) =>
    Dialog.confirm({
      title: KIN_BANK_SENDERS.removeTitle(address),
      message: KIN_BANK_SENDERS.removeDetail,
      confirmText: KIN_BANK_SENDERS.removeConfirm,
      destructive: true,
      onConfirm: () => {
        void remove(address);
      },
    });

  return (
    <ListSection
      title={rows.length > 0 ? KIN_BANK_SENDERS.titleCount(rows.length) : KIN_BANK_SENDERS.title}
      footer={KIN_BANK_SENDERS.description}
    >
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      {rows.length === 0 ? (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_BANK_SENDERS.empty}
          </Text>
        </View>
      ) : (
        rows.map((row) => (
          <BankSenderMobileRow
            key={row.address}
            row={row}
            canRemove={permissions.canRemove}
            busy={removing !== null}
            onRemove={() => askRemove(row.address)}
          />
        ))
      )}
    </ListSection>
  );
}

/** Nothing pushes a change to this list, so read it again whenever the screen or the app comes back. */
function useRefreshWhenShown(refresh: () => void, enabled: boolean, cached: boolean) {
  const again = useEffectEvent(() => refresh());
  const cachedAtStart = useEffectEvent(() => cached);
  const focused = useIsFocused();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the list again when this screen regains focus, e.g. after a card was answered in chat
  useEffect(() => {
    // A list cached from an earlier visit may be out of date; a first load is already fresh.
    if (enabled && focused && cachedAtStart()) again();
  }, [enabled, focused]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState; a card answered on another device changes the list without a push
  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") again();
    });
    return () => subscription.remove();
  }, [enabled]);
}

function BankSenderMobileRow(props: {
  readonly row: KinBankSenderRowView;
  readonly canRemove: boolean;
  readonly busy: boolean;
  readonly onRemove: () => void;
}) {
  const { row } = props;
  const bankSummary =
    row.accountsLine === null ? row.bankName : `${row.bankName} · ${row.accountsLine}`;
  const stateTone =
    row.state === "approved" ? "success" : row.state === "waiting" ? "warning" : "secondary";
  return (
    <View className="gap-1.5 px-4 py-3">
      <KinSenderAddress address={row.address} segments={row.addressSegments} />
      <View className="flex-row flex-wrap items-center gap-2">
        <KinStatusChip tone={stateTone} label={row.stateLabel} />
      </View>
      <Text textRole="footnote" className="text-foreground-muted">
        {bankSummary}
      </Text>
      {row.waitingLine === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {row.waitingLine}
        </Text>
      )}
      {row.countsLine === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {row.countsLine}
        </Text>
      )}
      {row.decidedLine === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {row.decidedLine}
        </Text>
      )}
      {row.canRemove && props.canRemove ? (
        <View className="pt-1">
          <Button
            tone="outline"
            size="compact"
            label={KIN_BANK_SENDERS.remove}
            disabled={props.busy}
            onPress={props.onRemove}
          />
        </View>
      ) : null}
    </View>
  );
}
