import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_BANK_SENDERS,
  AVALON_BANK_SENDER_DECIDE as DECIDE,
  AVALON_BANK_SENDER_EMPTY_DRAFT,
  avalonBankSenderAddInput,
  avalonBankSenderAddNotice,
  avalonBankSenderKnownBanks,
  avalonBankSenderPermissions,
  avalonBankSenderRows,
  type AvalonBankSenderDecision,
  type AvalonBankSenderDraft,
  type AvalonBankSenderFieldId,
  type AvalonBankSenderRowView,
} from "@t3tools/client-runtime/avalon/avalonBankSenders";
import { AVALON_COMPANY } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { msg, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { AppState, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonSenderAddress } from "./components/AvalonSenderAddress";
import { AvalonStatusChip } from "./components/AvalonStatusChip";
import {
  AvalonGateView,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { NO_LINK, targetOf } from "./AvalonWorkFormScreens";
import { avalonClient, retryAvalonAccess } from "./state/avalonClient";
import { useAvalonGate } from "./state/useAvalonHost";
import { useAvalonBankSenders, useAvalonCompanyProfile } from "./state/useAvalonMoney";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonBankSenderAddParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly address?: string;
  readonly bankName?: string;
};

/** Settings → Company details → Bank alert addresses on the phone, for owner and co-owners only. */
export function AvalonBankSendersSection(props: AvalonWorkTarget) {
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const listPermission = useAtomValue(
    avalonClient.bankSendersList.permissionStateAtom(environmentId),
  );
  const canAddGrant = useAtomValue(avalonClient.bankSendersAdd.permissionAtom(environmentId));
  const canRemoveGrant = useAtomValue(avalonClient.bankSendersRemove.permissionAtom(environmentId));
  const canApprove = useAtomValue(avalonClient.bankSendersApprove.permissionAtom(environmentId));
  const canDecline = useAtomValue(avalonClient.bankSendersDecline.permissionAtom(environmentId));
  const permissions = avalonBankSenderPermissions({
    list: listPermission,
    canAdd: canAddGrant,
    canRemove: canRemoveGrant,
    canApprove,
    canDecline,
  });
  const gate = useAvalonGate(
    avalonClient.bankSendersList.permissionStateAtom(environmentId),
    environmentId,
  );
  const m = useMessages();
  const {
    state,
    refresh,
    remove: removeSender,
    approve,
    decline,
  } = useAvalonBankSenders(props, gate === null);
  useRefreshWhenShown(refresh, gate === null, state._tag === "ready");
  const { held: profiles } = useAvalonProfiles(environmentId, orgId);
  const [showAll, setShowAll] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now] = useState(() => avalonNow().getTime());

  if (!permissions.visible || state._tag === "refused") return null;

  const ownerName =
    profiles?.profiles.find((person) => person.personId === profiles.ownerPersonId)?.displayName ??
    null;

  if (gate === "offline") {
    return (
      <ListSection title={AVALON_BANK_SENDERS.title} footer={AVALON_BANK_SENDERS.description}>
        <ListRowLayout label={m(AVALON_OFFLINE_PAGE.detail)} />
      </ListSection>
    );
  }
  if (gate === "failed") {
    return (
      <ListSection title={AVALON_BANK_SENDERS.title} footer={AVALON_BANK_SENDERS.description}>
        <AvalonLoadFailedRow
          title={AVALON_BANK_SENDERS.loadFailed}
          cause={null}
          onRetry={() => retryAvalonAccess(environmentId)}
        />
      </ListSection>
    );
  }
  if (gate === "loading" || state._tag === "loading") {
    return (
      <ListSection title={AVALON_BANK_SENDERS.title} footer={AVALON_BANK_SENDERS.description}>
        <AvalonWorkLoading label={AVALON_BANK_SENDERS.loading} />
      </ListSection>
    );
  }
  if (state._tag !== "ready") {
    return (
      <ListSection title={AVALON_BANK_SENDERS.title} footer={AVALON_BANK_SENDERS.description}>
        <AvalonLoadFailedRow
          title={AVALON_BANK_SENDERS.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
        />
      </ListSection>
    );
  }

  const rows = avalonBankSenderRows(state.value.rows, { ownerName, now });
  const waiting = rows.filter((row) => row.state === "waiting");
  const settled = rows.filter((row) => row.state !== "waiting");
  const counting = settled.filter((row) => row.state === "approved").length;
  const declined = settled.length - counting;

  const remove = async (address: string) => {
    setRemoving(address);
    setProblem(null);
    const outcome = await removeSender(address);
    setRemoving(null);
    refresh();
    if (!outcome.ok) setProblem(outcome.problem || AVALON_BANK_SENDERS.removeFailed);
  };

  const askRemove = (address: string) =>
    Dialog.confirm({
      title: AVALON_BANK_SENDERS.removeTitle(address),
      message: AVALON_BANK_SENDERS.removeDetail,
      confirmText: AVALON_BANK_SENDERS.removeConfirm,
      destructive: true,
      onConfirm: () => {
        void remove(address);
      },
    });

  const decide = async (decision: AvalonBankSenderDecision, row: AvalonBankSenderRowView) => {
    const [first, ...rest] = row.accounts;
    if (decision === "approve" && first === undefined) return;
    setRemoving(row.address);
    setProblem(null);
    const outcome =
      decision === "approve" && first !== undefined
        ? await approve(row.address, [first, ...rest])
        : await decline(row.address);
    setRemoving(null);
    refresh();
    if (!outcome.ok) setProblem(outcome.problem || m(DECIDE.failed[decision]));
  };

  const askDecide = (decision: AvalonBankSenderDecision, row: AvalonBankSenderRowView) =>
    Dialog.confirm(
      decision === "approve"
        ? {
            title: m(DECIDE.approveTitle(row.address)),
            message: m(DECIDE.approveDetail(row.bankName, row.accounts.join(", "))),
            confirmText: m(DECIDE.action.approve),
            onConfirm: () => void decide(decision, row),
          }
        : {
            title: m(DECIDE.declineTitle(row.address)),
            message: m(DECIDE.declineDetail),
            confirmText: m(DECIDE.action.decline),
            destructive: true,
            onConfirm: () => void decide(decision, row),
          },
    );

  const openAdd = (prefill?: { readonly address?: string; readonly bankName?: string }) => {
    navigation.navigate("AvalonBankSenderAdd", {
      environmentId,
      orgId,
      ...(prefill?.address === undefined ? {} : { address: prefill.address }),
      ...(prefill?.bankName === undefined ? {} : { bankName: prefill.bankName }),
    });
  };

  return (
    <ListSection
      title={
        rows.length > 0 ? AVALON_BANK_SENDERS.titleCount(rows.length) : AVALON_BANK_SENDERS.title
      }
    >
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      {rows.length === 0 ? (
        <View className="px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_BANK_SENDERS.empty}
          </Text>
        </View>
      ) : (
        (showAll ? [...waiting, ...settled] : waiting).map((row) => (
          <BankSenderMobileRow
            key={row.address}
            row={row}
            details={showAll}
            canAdd={permissions.canAdd}
            canRemove={permissions.canRemove}
            decisions={[
              ...(permissions.canApprove ? (["approve"] as const) : []),
              ...(permissions.canDecline ? (["decline"] as const) : []),
            ]}
            busy={removing !== null}
            onDecide={(decision) => askDecide(decision, row)}
            onRemove={() => askRemove(row.address)}
            onAddAgain={() => openAdd({ address: row.address, bankName: row.bankName })}
          />
        ))
      )}
      {settled.length === 0 ? null : (
        <ListActionRow
          label={showAll ? m(msg("Show less")) : m(msg("Show more"))}
          description={[
            counting > 0 ? `${AVALON_BANK_SENDERS.states.approved}: ${counting}` : null,
            declined > 0 ? `${AVALON_BANK_SENDERS.states.declined}: ${declined}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          disabled={removing !== null}
          onPress={() => setShowAll(!showAll)}
        />
      )}
      {permissions.canAdd ? (
        <ListActionRow
          icon="plus"
          label={AVALON_BANK_SENDERS.addTitle}
          disabled={removing !== null}
          onPress={() => openAdd()}
        />
      ) : null}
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
  readonly row: AvalonBankSenderRowView;
  /** Its counts and who decided, shown once the person opens the rest of the list. */
  readonly details: boolean;
  readonly canAdd: boolean;
  readonly canRemove: boolean;
  readonly decisions: ReadonlyArray<AvalonBankSenderDecision>;
  readonly busy: boolean;
  readonly onDecide: (decision: AvalonBankSenderDecision) => void;
  readonly onRemove: () => void;
  readonly onAddAgain: () => void;
}) {
  const { row } = props;
  const m = useMessages();
  // A waiting address its alerts named endings for is answered here; one without them, in chat.
  const decisions = row.canDecide ? props.decisions : [];
  const bankSummary =
    row.accountsLine === null ? row.bankName : `${row.bankName} · ${row.accountsLine}`;
  const stateTone =
    row.state === "approved" ? "success" : row.state === "waiting" ? "warning" : "secondary";
  return (
    <View className="gap-1.5 px-4 py-3">
      <AvalonSenderAddress address={row.address} segments={row.addressSegments} />
      <View className="flex-row flex-wrap items-center gap-2">
        <AvalonStatusChip tone={stateTone} label={row.stateLabel} />
      </View>
      <Text textRole="footnote" className="text-foreground-muted">
        {bankSummary}
      </Text>
      {row.waitingLine === null || decisions.length > 0 ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {row.waitingLine}
        </Text>
      )}
      {!props.details || row.countsLine === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {row.countsLine}
        </Text>
      )}
      {!props.details || row.decidedLine === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {row.decidedLine}
        </Text>
      )}
      {decisions.length > 0 ? (
        <View className="flex-row flex-wrap gap-2 pt-1">
          {decisions.map((decision) => (
            <Button
              key={decision}
              tone={decision === "approve" ? "primary" : "outline"}
              size="compact"
              label={m(DECIDE.action[decision])}
              accessibilityLabel={`${m(DECIDE.action[decision])}: ${row.address}`}
              disabled={props.busy}
              onPress={() => props.onDecide(decision)}
            />
          ))}
        </View>
      ) : row.canRemove && props.canRemove ? (
        <View className="pt-1">
          <Button
            tone="outline"
            size="compact"
            label={AVALON_BANK_SENDERS.remove}
            accessibilityLabel={`${AVALON_BANK_SENDERS.remove}: ${row.address}`}
            disabled={props.busy}
            onPress={props.onRemove}
          />
        </View>
      ) : row.canAddAgain && props.canAdd ? (
        <View className="pt-1">
          <Button
            tone="outline"
            size="compact"
            label={AVALON_BANK_SENDERS.countAgain}
            accessibilityLabel={`${AVALON_BANK_SENDERS.countAgain}: ${row.address}`}
            disabled={props.busy}
            onPress={props.onAddAgain}
          />
        </View>
      ) : null}
    </View>
  );
}

/** Full sheet to add a bank alert address on the phone. */
export function AvalonBankSenderAddScreen({ route }: StaticScreenProps<AvalonBankSenderAddParams>) {
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null) {
    return (
      <AvalonWorkFrame
        title={AVALON_BANK_SENDERS.addTitle}
        form
        onClose={() => navigation.goBack()}
      >
        {NO_LINK}
      </AvalonWorkFrame>
    );
  }
  return (
    <AddPermitted
      {...target}
      initialAddress={route.params.address ?? ""}
      initialBankName={route.params.bankName ?? ""}
    />
  );
}

function AddPermitted(
  props: AvalonWorkTarget & {
    readonly initialAddress: string;
    readonly initialBankName: string;
  },
) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.bankSendersAdd.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate !== null) {
    return (
      <AvalonWorkFrame
        title={AVALON_BANK_SENDERS.addTitle}
        form
        onClose={() => navigation.goBack()}
      >
        <AvalonGateView
          gate={gate}
          refused={AVALON_COMPANY.onlyOwner}
          label={AVALON_BANK_SENDERS.addTitle}
        />
      </AvalonWorkFrame>
    );
  }
  return <AddForm {...props} />;
}

function AddForm(
  props: AvalonWorkTarget & {
    readonly initialAddress: string;
    readonly initialBankName: string;
  },
) {
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const companyProfile = useAvalonCompanyProfile(props, true);
  const senders = useAvalonBankSenders(props, true);
  const { held: profiles } = useAvalonProfiles(environmentId, orgId);

  const [initial] = useState<AvalonBankSenderDraft>(() => ({
    ...AVALON_BANK_SENDER_EMPTY_DRAFT,
    address: props.initialAddress,
    bankName: props.initialBankName,
  }));
  const [draft, setDraft] = useState<AvalonBankSenderDraft>(initial);
  const [problems, setProblems] = useState<
    Readonly<Partial<Record<AvalonBankSenderFieldId, string>>>
  >({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty = avalonFormTyped(initial, draft);
  const leave = useAvalonAskBeforeDiscard(dirty && !saving);

  const knownBanks = avalonBankSenderKnownBanks({
    companyBankName:
      companyProfile.state._tag === "ready" ? companyProfile.state.value.bank.bankName : null,
    rows: senders.state._tag === "ready" ? senders.state.value.rows : [],
  });

  const edit = (field: AvalonBankSenderFieldId, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    if (problems[field] !== undefined) {
      setProblems((current) => {
        const next = { ...current };
        delete next[field];
        return next;
      });
    }
  };

  const submit = async () => {
    if (saving) return;
    const checked = avalonBankSenderAddInput(orgId, draft);
    setProblem(null);
    if (!checked.ok) return setProblems(checked.problems);
    setProblems({});
    setSaving(true);
    const outcome = await senders.add(checked.input);
    setSaving(false);
    appAtomRegistry.refresh(avalonClient.bankSenders({ environmentId, input: { orgId } }));
    if (!outcome.ok) return setProblem(outcome.problem || AVALON_BANK_SENDERS.addFailed);
    leave();
    navigation.goBack();
  };

  const ownerName =
    profiles?.profiles.find((person) => person.personId === profiles.ownerPersonId)?.displayName ??
    null;
  const notice = avalonBankSenderAddNotice(
    draft.address,
    senders.state._tag === "ready" ? senders.state.value.rows : [],
    ownerName,
  );

  const firstFieldProblem = problems.address ?? problems.bankName ?? problems.accounts ?? null;

  return (
    <AvalonWorkFrame
      title={AVALON_BANK_SENDERS.addTitle}
      form
      guardBack={dirty && !saving}
      showTop={problem ?? firstFieldProblem}
      onClose={() => navigation.goBack()}
      confirm={{
        label: AVALON_BANK_SENDERS.addSubmit,
        onPress: () => void submit(),
        loading: saving,
        disabled: saving,
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {AVALON_BANK_SENDERS.addDescription}
      </Text>
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_BANK_SENDERS.addressLabel}
          value={draft.address}
          placeholder={AVALON_BANK_SENDERS.addressPlaceholder}
          keyboard="email"
          disabled={saving}
          hint={problems.address ?? notice ?? AVALON_BANK_SENDERS.addressHelp}
          onChangeText={(value) => edit("address", value)}
        />
        <AvalonWorkTextField
          label={AVALON_BANK_SENDERS.bankNameLabel}
          value={draft.bankName}
          placeholder={AVALON_BANK_SENDERS.bankNamePlaceholder}
          disabled={saving}
          hint={problems.bankName ?? AVALON_BANK_SENDERS.bankNameHelp}
          onChangeText={(value) => edit("bankName", value)}
        />
        {knownBanks.length === 0 ? null : (
          <View className="gap-2 px-4 py-3">
            <Text textRole="footnote" className="text-foreground-muted">
              {AVALON_BANK_SENDERS.bankNameKnown}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {knownBanks.map((bank) => (
                <Chip
                  key={bank}
                  label={bank}
                  selected={draft.bankName.trim().toLowerCase() === bank.toLowerCase()}
                  disabled={saving}
                  onPress={() => edit("bankName", bank)}
                />
              ))}
            </View>
          </View>
        )}
        <AvalonWorkTextField
          label={AVALON_BANK_SENDERS.accountsLabel}
          value={draft.accounts}
          placeholder={AVALON_BANK_SENDERS.accountsPlaceholder}
          keyboard="numbers"
          disabled={saving}
          hint={problems.accounts ?? AVALON_BANK_SENDERS.accountsHelp}
          onChangeText={(value) => edit("accounts", value)}
        />
      </ListSection>
    </AvalonWorkFrame>
  );
}
