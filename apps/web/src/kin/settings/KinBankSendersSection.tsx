import { useAtomValue } from "@effect/atom-react";
import { KIN_OFFLINE_PAGE, kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_BANK_SENDERS,
  KIN_BANK_SENDER_DECIDE as DECIDE,
  KIN_BANK_SENDER_EMPTY_DRAFT,
  kinBankSenderAddInput,
  kinBankSenderAddNotice,
  kinBankSenderKnownBanks,
  kinBankSenderPermissions,
  kinBankSenderRows,
  type KinBankSenderDecision,
  type KinBankSenderDraft,
  type KinBankSenderFieldId,
  type KinBankSenderRowView,
} from "@t3tools/client-runtime/kin/kinBankSenders";
import { kinNow } from "@t3tools/client-runtime/kin/kinNow";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { KinConfirm } from "../KinConfirm";
import { kinClient } from "../kinClient";
import { useKinProfiles } from "../kinPictures";
import { KinGateFailed } from "../KinWorkParts";
import { useKinGate } from "../useKinHost";
import { useKinBankSenders, useKinCompanyProfile } from "../useKinMoney";
import type { KinWorkTarget } from "../useKinWork";
import { KinSettingsField, KinSettingsFormDialog } from "./KinSettingsControls";
import {
  KinSettingsEmpty,
  KinSettingsLoadFailed,
  KinSettingsLoading,
  KinSettingsRow,
  KinSettingsSection,
} from "./KinSettingsLayout";
import { KinSenderAddress } from "./KinSenderAddress";

/** Settings → Connections → Bank alert addresses, for owner and co-owners only. */
export function KinBankSendersSection(props: KinWorkTarget) {
  const { environmentId, orgId } = props;
  const searchableSetting = useSearchableSetting();
  const searchId = searchableSetting("kin-bank-senders").id;

  const listPermission = useAtomValue(kinClient.bankSendersList.permissionStateAtom(environmentId));
  const canAddGrant = useAtomValue(kinClient.bankSendersAdd.permissionAtom(environmentId));
  const canRemoveGrant = useAtomValue(kinClient.bankSendersRemove.permissionAtom(environmentId));
  const canApprove = useAtomValue(kinClient.bankSendersApprove.permissionAtom(environmentId));
  const canDecline = useAtomValue(kinClient.bankSendersDecline.permissionAtom(environmentId));
  const permissions = kinBankSenderPermissions({
    list: listPermission,
    canAdd: canAddGrant,
    canRemove: canRemoveGrant,
    canApprove,
    canDecline,
  });
  const gate = useKinGate(
    kinClient.bankSendersList.permissionStateAtom(environmentId),
    environmentId,
  );

  const m = useMessages();
  const {
    state,
    refresh,
    add,
    remove: removeSender,
    approve,
    decline,
  } = useKinBankSenders(props, gate === null);
  useRefreshWhenShown(refresh, gate === null, state._tag === "ready");
  const companyProfile = useKinCompanyProfile(props, gate === null);
  const profilesResult = useKinProfiles(environmentId, orgId);

  const [adding, setAdding] = useState<KinBankSenderDraft | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{
    readonly decision: KinBankSenderDecision;
    readonly row: KinBankSenderRowView;
  } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now] = useState(() => kinNow().getTime());

  if (!permissions.visible || state._tag === "refused") return null;

  const profiles =
    profilesResult === null ? null : Option.getOrNull(AsyncResult.value(profilesResult));
  const ownerName =
    profiles?.profiles.find((person) => person.personId === profiles.ownerPersonId)?.displayName ??
    null;

  if (gate === "offline") {
    return (
      <KinSettingsSection
        title={KIN_BANK_SENDERS.title}
        description={KIN_BANK_SENDERS.description}
        searchId={searchId}
      >
        <KinSettingsEmpty>{m(KIN_OFFLINE_PAGE.detail)}</KinSettingsEmpty>
      </KinSettingsSection>
    );
  }
  if (gate === "failed") {
    return (
      <KinSettingsSection
        title={KIN_BANK_SENDERS.title}
        description={KIN_BANK_SENDERS.description}
        searchId={searchId}
      >
        <KinGateFailed className="px-4 py-3" />
      </KinSettingsSection>
    );
  }
  if (gate === "loading" || state._tag === "loading") {
    return (
      <KinSettingsSection
        title={KIN_BANK_SENDERS.title}
        description={KIN_BANK_SENDERS.description}
        searchId={searchId}
      >
        <KinSettingsLoading rows={2} />
      </KinSettingsSection>
    );
  }
  if (state._tag !== "ready") {
    const text =
      state._tag === "failed"
        ? kinFailureText(state.cause, KIN_BANK_SENDERS.loadFailed, undefined, m)
        : KIN_BANK_SENDERS.loadFailed;
    return (
      <KinSettingsSection
        title={KIN_BANK_SENDERS.title}
        description={KIN_BANK_SENDERS.description}
        searchId={searchId}
      >
        <KinSettingsLoadFailed onRetry={refresh}>{text}</KinSettingsLoadFailed>
      </KinSettingsSection>
    );
  }

  const rows = kinBankSenderRows(state.value.rows, { ownerName, now });
  const knownBanks = kinBankSenderKnownBanks({
    companyBankName:
      companyProfile.state._tag === "ready" ? companyProfile.state.value.bank.bankName : null,
    rows: state.value.rows,
  });

  const openAdd = (initial?: Partial<KinBankSenderDraft>) => {
    setProblem(null);
    setAdding({ ...KIN_BANK_SENDER_EMPTY_DRAFT, ...initial });
  };

  const remove = async (address: string) => {
    setRemoving(address);
    setProblem(null);
    const outcome = await removeSender(address);
    setRemoving(null);
    refresh();
    if (!outcome.ok) setProblem(outcome.problem || KIN_BANK_SENDERS.removeFailed);
  };

  const decide = async (decision: KinBankSenderDecision, row: KinBankSenderRowView) => {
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

  return (
    <>
      <KinSettingsSection
        title={rows.length > 0 ? KIN_BANK_SENDERS.titleCount(rows.length) : KIN_BANK_SENDERS.title}
        description={KIN_BANK_SENDERS.description}
        searchId={searchId}
        problem={problem}
        action={
          rows.length > 0 && permissions.canAdd ? (
            <Button size="xs" variant="outline" onClick={() => openAdd()}>
              {KIN_BANK_SENDERS.add}
            </Button>
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <KinSettingsEmpty
            action={
              permissions.canAdd ? (
                <Button size="xs" variant="outline" onClick={() => openAdd()}>
                  {KIN_BANK_SENDERS.add}
                </Button>
              ) : undefined
            }
          >
            {KIN_BANK_SENDERS.empty}
          </KinSettingsEmpty>
        ) : (
          rows.map((row) => (
            <BankSenderRow
              key={row.address}
              row={row}
              canAdd={permissions.canAdd}
              canRemove={permissions.canRemove}
              decisions={[
                ...(permissions.canApprove ? (["approve"] as const) : []),
                ...(permissions.canDecline ? (["decline"] as const) : []),
              ]}
              busy={removing !== null}
              onDecide={(decision) => setDeciding({ decision, row })}
              onRemove={() => setConfirmRemove(row.address)}
              onAddAgain={() => openAdd({ address: row.address, bankName: row.bankName })}
            />
          ))
        )}
      </KinSettingsSection>
      <KinConfirm
        ask={
          confirmRemove === null
            ? null
            : {
                title: KIN_BANK_SENDERS.removeTitle(confirmRemove),
                detail: KIN_BANK_SENDERS.removeDetail,
                action: KIN_BANK_SENDERS.removeConfirm,
                destructive: true,
              }
        }
        onConfirm={() => {
          const target = confirmRemove;
          setConfirmRemove(null);
          if (target !== null) void remove(target);
        }}
        onClose={() => setConfirmRemove(null)}
      />
      <KinConfirm
        ask={
          deciding === null
            ? null
            : deciding.decision === "approve"
              ? {
                  title: m(DECIDE.approveTitle(deciding.row.address)),
                  detail: m(
                    DECIDE.approveDetail(deciding.row.bankName, deciding.row.accounts.join(", ")),
                  ),
                  action: m(DECIDE.action.approve),
                  destructive: false,
                }
              : {
                  title: m(DECIDE.declineTitle(deciding.row.address)),
                  detail: m(DECIDE.declineDetail),
                  action: m(DECIDE.action.decline),
                  destructive: true,
                }
        }
        onConfirm={() => {
          const target = deciding;
          setDeciding(null);
          if (target !== null) void decide(target.decision, target.row);
        }}
        onClose={() => setDeciding(null)}
      />
      {adding === null ? null : (
        <AddBankSenderDialog
          orgId={orgId}
          add={add}
          initial={adding}
          knownBanks={knownBanks}
          rows={state.value.rows}
          ownerName={ownerName}
          onAdded={refresh}
          onClose={() => setAdding(null)}
        />
      )}
    </>
  );
}

/** Nothing pushes a change to this list, so read it again whenever Settings comes back into view. */
function useRefreshWhenShown(refresh: () => void, enabled: boolean, cached: boolean) {
  const again = useEffectEvent(() => refresh());
  const cachedAtStart = useEffectEvent(() => cached);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the page's visibility and focus; a card answered elsewhere changes the list without a push
  useEffect(() => {
    if (!enabled) return;
    // A list cached from an earlier visit may be out of date; a first load is already fresh.
    if (cachedAtStart()) again();
    const shown = () => {
      if (document.visibilityState === "visible") again();
    };
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("focus", shown);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("focus", shown);
    };
  }, [enabled]);
}

function BankSenderRow(props: {
  readonly row: KinBankSenderRowView;
  readonly canAdd: boolean;
  readonly canRemove: boolean;
  readonly decisions: ReadonlyArray<KinBankSenderDecision>;
  readonly busy: boolean;
  readonly onDecide: (decision: KinBankSenderDecision) => void;
  readonly onRemove: () => void;
  readonly onAddAgain: () => void;
}) {
  const { row } = props;
  const m = useMessages();
  const decisions = row.canDecide ? props.decisions : [];
  const bankSummary =
    row.accountsLine === null ? row.bankName : `${row.bankName} · ${row.accountsLine}`;
  const stateVariant =
    row.state === "approved" ? "success" : row.state === "waiting" ? "warning" : "secondary";
  return (
    <KinSettingsRow
      stack
      title={<KinSenderAddress segments={row.addressSegments} />}
      detail={
        <span className="flex flex-col gap-0.5">
          <span>{bankSummary}</span>
          {row.waitingLine === null || decisions.length > 0 ? null : <span>{row.waitingLine}</span>}
          {row.countsLine === null ? null : <span>{row.countsLine}</span>}
          {row.decidedLine === null ? null : <span>{row.decidedLine}</span>}
        </span>
      }
      status={<Badge variant={stateVariant}>{row.stateLabel}</Badge>}
      control={
        decisions.length > 0 ? (
          decisions.map((decision) => (
            <Button
              key={decision}
              size="xs"
              variant={decision === "approve" ? "default" : "outline"}
              disabled={props.busy}
              aria-label={`${m(DECIDE.action[decision])}: ${row.address}`}
              onClick={() => props.onDecide(decision)}
            >
              {m(DECIDE.action[decision])}
            </Button>
          ))
        ) : row.canRemove && props.canRemove ? (
          <Button size="xs" variant="outline" disabled={props.busy} onClick={props.onRemove}>
            {KIN_BANK_SENDERS.remove}
          </Button>
        ) : row.canAddAgain && props.canAdd ? (
          <Button size="xs" variant="outline" disabled={props.busy} onClick={props.onAddAgain}>
            {KIN_BANK_SENDERS.countAgain}
          </Button>
        ) : null
      }
    />
  );
}

function AddBankSenderDialog(
  props: Pick<KinWorkTarget, "orgId"> & {
    readonly add: ReturnType<typeof useKinBankSenders>["add"];
    readonly initial: KinBankSenderDraft;
    readonly knownBanks: ReadonlyArray<string>;
    readonly rows: Parameters<typeof kinBankSenderAddNotice>[1];
    readonly ownerName: string | null;
    readonly onAdded: () => void;
    readonly onClose: () => void;
  },
) {
  const { orgId, initial, knownBanks } = props;
  const [draft, setDraft] = useState<KinBankSenderDraft>(initial);
  const [problems, setProblems] = useState<Readonly<Partial<Record<KinBankSenderFieldId, string>>>>(
    {},
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const notice = kinBankSenderAddNotice(draft.address, props.rows, props.ownerName);

  const edit = (field: KinBankSenderFieldId, value: string) => {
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
    const checked = kinBankSenderAddInput(orgId, draft);
    setProblem(null);
    if (!checked.ok) return setProblems(checked.problems);
    setProblems({});
    setSaving(true);
    const outcome = await props.add(checked.input);
    setSaving(false);
    props.onAdded();
    if (!outcome.ok) return setProblem(outcome.problem || KIN_BANK_SENDERS.addFailed);
    props.onClose();
  };

  return (
    <KinSettingsFormDialog
      title={KIN_BANK_SENDERS.addTitle}
      description={KIN_BANK_SENDERS.addDescription}
      submitLabel={KIN_BANK_SENDERS.addSubmit}
      busy={saving}
      problem={problem}
      typed={kinFormTyped(initial, draft)}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    >
      <KinSettingsField
        name="address"
        label={KIN_BANK_SENDERS.addressLabel}
        help={
          problems.address === undefined ? (
            (notice ?? KIN_BANK_SENDERS.addressHelp)
          ) : (
            <span className="text-destructive-foreground">{problems.address}</span>
          )
        }
      >
        {(ids) => (
          <Input
            id={ids.control}
            // Kin checks the address itself; the browser's own email check would hide the other fields' errors.
            inputMode="email"
            value={draft.address}
            placeholder={KIN_BANK_SENDERS.addressPlaceholder}
            disabled={saving}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={problems.address !== undefined}
            onChange={(event) => edit("address", event.target.value)}
          />
        )}
      </KinSettingsField>
      <KinSettingsField
        name="bankName"
        label={KIN_BANK_SENDERS.bankNameLabel}
        help={
          problems.bankName === undefined ? (
            KIN_BANK_SENDERS.bankNameHelp
          ) : (
            <span className="text-destructive-foreground">{problems.bankName}</span>
          )
        }
      >
        {(ids) => (
          <>
            <Input
              id={ids.control}
              value={draft.bankName}
              placeholder={KIN_BANK_SENDERS.bankNamePlaceholder}
              disabled={saving}
              autoComplete="off"
              aria-invalid={problems.bankName !== undefined}
              onChange={(event) => edit("bankName", event.target.value)}
            />
            {knownBanks.length === 0 ? null : (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-xs text-muted-foreground">
                  {KIN_BANK_SENDERS.bankNameKnown}
                </span>
                {knownBanks.map((bank) => {
                  const selected = draft.bankName.trim().toLowerCase() === bank.toLowerCase();
                  return (
                    <Button
                      key={bank}
                      type="button"
                      size="xs"
                      variant={selected ? "secondary" : "outline"}
                      disabled={saving}
                      onClick={() => edit("bankName", bank)}
                    >
                      {bank}
                    </Button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </KinSettingsField>
      <KinSettingsField
        name="accounts"
        label={KIN_BANK_SENDERS.accountsLabel}
        help={
          problems.accounts === undefined ? (
            KIN_BANK_SENDERS.accountsHelp
          ) : (
            <span className="text-destructive-foreground">{problems.accounts}</span>
          )
        }
      >
        {(ids) => (
          <Input
            id={ids.control}
            value={draft.accounts}
            placeholder={KIN_BANK_SENDERS.accountsPlaceholder}
            disabled={saving}
            autoComplete="off"
            spellCheck={false}
            inputMode="numeric"
            aria-invalid={problems.accounts !== undefined}
            onChange={(event) => edit("accounts", event.target.value)}
          />
        )}
      </KinSettingsField>
    </KinSettingsFormDialog>
  );
}
