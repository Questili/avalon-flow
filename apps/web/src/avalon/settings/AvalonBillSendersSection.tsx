import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_OFFLINE_PAGE,
  avalonFailureText,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_BILL_SENDERS,
  AVALON_BILL_SENDER_LIST as LIST,
  avalonBillSenderAddInput,
  AVALON_BILL_SENDERS_SHOWN,
  avalonBillSenderConfirm,
  avalonBillSenderFold,
  avalonBillSenderGroups,
  avalonBillSenderPermissions,
  avalonBillSenderReadResult,
  avalonBillSenderSinceDefault,
  avalonBillSenderToday,
  type AvalonBillSenderAction,
  type AvalonBillSenderRowView,
  type AvalonBillSenderState,
} from "@t3tools/client-runtime/avalon/avalonBillSenders";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { useId, useState, type ReactNode } from "react";

import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonConfirm } from "../AvalonConfirm";
import { avalonClient } from "../avalonClient";
import { AvalonGateFailed } from "../AvalonWorkParts";
import { avalonHostConnected, useAvalonGate } from "../useAvalonHost";
import { useAvalonBillSenders } from "../useAvalonMoney";
import { useAvalonSectionOn } from "../useAvalonShell";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { AvalonSenderAddress } from "./AvalonSenderAddress";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./AvalonSettingsControls";
import {
  AvalonSettingsEmpty,
  AvalonSettingsEnd,
  AvalonSettingsFold,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsShowAll,
} from "./AvalonSettingsLayout";

type Ask = { readonly action: AvalonBillSenderAction | "add"; readonly address: string };
/** The last read-since answer under a row: the host's sentence, and whether pressing again does more. */
type ReadLine = {
  readonly line: string;
  readonly problem: boolean;
  readonly again: boolean;
  readonly since: string;
};

/** Settings → Connections → Billing senders, for the owner and co-owners only. */
export function AvalonBillSendersSection(props: AvalonWorkTarget) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const searchableSetting = useSearchableSetting();
  const searchId = searchableSetting("avalon-bill-senders").id;

  const listPermission = useAtomValue(
    avalonClient.billSendersList.permissionStateAtom(environmentId),
  );
  const canApprove = useAtomValue(avalonClient.billSendersApprove.permissionAtom(environmentId));
  const canDecline = useAtomValue(avalonClient.billSendersDecline.permissionAtom(environmentId));
  const canRemove = useAtomValue(avalonClient.billSendersRemove.permissionAtom(environmentId));
  const canAdd = useAtomValue(avalonClient.billSendersAdd.permissionAtom(environmentId));
  const canReadSince = useAtomValue(
    avalonClient.billSendersReadSince.permissionAtom(environmentId),
  );
  const permissions = avalonBillSenderPermissions({
    list: listPermission,
    grants: {
      approve: canApprove,
      decline: canDecline,
      remove: canRemove,
      addBack: canAdd,
      add: canAdd,
      readSince: canReadSince,
    },
  });
  const gate = useAvalonGate(
    avalonClient.billSendersList.permissionStateAtom(environmentId),
    environmentId,
  );
  const { state, refresh, change } = useAvalonBillSenders(props, gate === null);

  const readSinceCommand = useAtomCommand(avalonClient.billSendersReadSince, {
    reportFailure: false,
  });

  const [ask, setAsk] = useState<Ask | null>(null);
  const [adding, setAdding] = useState<{ draft: string; problem: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [now] = useState(() => avalonNow().getTime());
  const [picking, setPicking] = useState<{
    address: string;
    initial: string;
    since: string;
  } | null>(null);
  const [reading, setReading] = useState<ReadonlySet<string>>(() => new Set());
  const [readLines, setReadLines] = useState<Readonly<Record<string, ReadLine>>>({});
  const [query, setQuery] = useState("");
  const [notReadingOpen, setNotReadingOpen] = useState(false);
  const [allShown, setAllShown] = useState(false);
  const moneyOn = useAvalonSectionOn(environmentId, "money");
  const moneyOffId = useId();

  if (!permissions.visible || state._tag === "refused") return null;

  const section = (children: ReactNode, count?: number) => (
    <AvalonSettingsSection
      title={count ? AVALON_BILL_SENDERS.titleCount(count) : AVALON_BILL_SENDERS.title}
      description={AVALON_BILL_SENDERS.description}
      searchId={searchId}
      problem={problem}
      said={said}
    >
      {children}
    </AvalonSettingsSection>
  );

  if (gate === "offline")
    return section(<AvalonSettingsEmpty>{m(AVALON_OFFLINE_PAGE.detail)}</AvalonSettingsEmpty>);
  if (gate === "failed") return section(<AvalonGateFailed className="px-4 py-3" />);
  if (gate === "loading" || state._tag === "loading")
    return section(<AvalonSettingsLoading rows={2} />);
  if (state._tag !== "ready") {
    const text =
      state._tag === "failed"
        ? avalonFailureText(state.cause, AVALON_BILL_SENDERS.loadFailed, undefined, m)
        : AVALON_BILL_SENDERS.loadFailed;
    return section(<AvalonSettingsLoadFailed onRetry={refresh}>{text}</AvalonSettingsLoadFailed>);
  }

  const total = state.value.rows.length;
  const searching = query.trim() !== "";
  const groups = avalonBillSenderGroups(state.value.rows, { now, query });
  const shown = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const notReading = groups.find((group) => group.state === "declined");
  // Waiting and Reading fold at eight; Not reading has its own fold, and a search shows every match.
  const listed = groups.filter((group) => group.state !== "declined");
  const fold = searching
    ? { groups: listed, toggle: null }
    : avalonBillSenderFold(listed, AVALON_BILL_SENDERS_SHOWN.web, allShown);
  const countOf = (state: AvalonBillSenderState) =>
    groups.find((group) => group.state === state)?.rows.length ?? 0;

  const act = async ({ action, address }: Ask) => {
    setBusy(address);
    setProblem(null);
    setSaid(null);
    const outcome = await change(action, address);
    setBusy(null);
    refresh();
    if (!outcome.ok) {
      const text =
        outcome.problem ||
        (action === "add" ? AVALON_BILL_SENDERS.addFailed : AVALON_BILL_SENDERS.failed[action]);
      // A typed address comes back to its form, so nothing has to be typed again.
      return action === "add" ? setAdding({ draft: address, problem: text }) : setProblem(text);
    }
    const value: unknown = outcome.value;
    if (typeof value === "object" && value !== null && "message" in value)
      setSaid(String(value.message));
  };

  // Runs beside everything else: only this sender's control waits, and nothing presses it again.
  const readSince = async (address: string, since: string) => {
    setReading((current) => new Set(current).add(address));
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => readSinceCommand({ environmentId, input: { orgId, address, since } }),
    });
    setReading((current) => {
      const next = new Set(current);
      next.delete(address);
      return next;
    });
    const line: ReadLine = outcome.ok
      ? { ...avalonBillSenderReadResult(outcome.value), problem: false, since }
      : {
          line: outcome.problem || AVALON_BILL_SENDERS.readSince.failed,
          problem: true,
          again: false,
          since,
        };
    setReadLines((current) => ({ ...current, [address]: line }));
  };
  const today = avalonBillSenderToday(now);

  const addButton = permissions.can("add") ? (
    <Button
      size="xs"
      variant="outline"
      disabled={busy !== null}
      onClick={() => setAdding({ draft: "", problem: null })}
    >
      {AVALON_BILL_SENDERS.add}
    </Button>
  ) : undefined;
  const question = ask === null ? null : avalonBillSenderConfirm(ask.action, ask.address);
  const moneyOff = moneyOn ? null : (
    <p id={moneyOffId} role="note" className="px-4 py-3 text-pretty text-sm text-muted-foreground">
      {AVALON_BILL_SENDERS.moneyOff}
    </p>
  );

  const senderRow = (row: AvalonBillSenderRowView) => (
    <BillSenderRow
      key={row.address}
      row={row}
      can={permissions.can}
      busy={busy !== null}
      onAct={(action) => setAsk({ action, address: row.address })}
      reading={reading.has(row.address)}
      readOffReason={moneyOn ? null : moneyOffId}
      readLine={readLines[row.address] ?? null}
      onReadSince={() => {
        const since = readLines[row.address]?.since ?? avalonBillSenderSinceDefault(now);
        setPicking({ address: row.address, initial: since, since });
      }}
    />
  );

  return (
    <>
      {total === 0 ? (
        section(
          <>
            {moneyOff}
            <AvalonSettingsEmpty action={addButton}>
              {AVALON_BILL_SENDERS.empty}
            </AvalonSettingsEmpty>
          </>,
        )
      ) : (
        <>
          {section(
            <>
              {moneyOff}
              {total < LIST.searchFrom && addButton === undefined ? null : (
                <div className="flex items-center gap-2 px-4 py-3">
                  {total < LIST.searchFrom ? null : (
                    <Input
                      type="search"
                      value={query}
                      placeholder={LIST.search}
                      aria-label={LIST.search}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  )}
                  {addButton === undefined ? null : (
                    <div className="ms-auto shrink-0">{addButton}</div>
                  )}
                </div>
              )}
            </>,
            total,
          )}
          {fold.groups.map((group) => (
            <AvalonSettingsSection
              key={group.state}
              title={`${group.title} · ${countOf(group.state)}`}
            >
              {group.rows.map(senderRow)}
            </AvalonSettingsSection>
          ))}
          {fold.toggle === null ? null : (
            <AvalonSettingsShowAll label={fold.toggle} onShow={() => setAllShown(!allShown)} />
          )}
          {notReading === undefined ? null : (
            <AvalonSettingsFold
              title={notReading.title}
              count={notReading.rows.length}
              open={notReadingOpen || (searching && groups.length === 1)}
              onOpenChange={setNotReadingOpen}
              hideLabel={LIST.hide}
            >
              {notReading.rows.map(senderRow)}
            </AvalonSettingsFold>
          )}
          <AvalonSettingsEnd>
            {searching
              ? shown === 0
                ? LIST.noMatch(query.trim())
                : LIST.matched(shown, total)
              : LIST.end(total)}
          </AvalonSettingsEnd>
        </>
      )}
      <AvalonConfirm
        ask={question}
        onConfirm={() => {
          const target = ask;
          setAsk(null);
          if (target !== null) void act(target);
        }}
        onClose={() => setAsk(null)}
      />
      {picking === null ? null : (
        <AvalonSettingsFormDialog
          title={AVALON_BILL_SENDERS.readSince.title(picking.address)}
          description={AVALON_BILL_SENDERS.readSince.detail}
          submitLabel={AVALON_BILL_SENDERS.readSince.submit}
          busy={false}
          notReady={picking.since === "" ? AVALON_BILL_SENDERS.readSince.day : null}
          typed={picking.since !== picking.initial}
          onSubmit={() => {
            const target = picking;
            setPicking(null);
            void readSince(target.address, target.since);
          }}
          onClose={() => setPicking(null)}
        >
          <AvalonSettingsField name="since" label={AVALON_BILL_SENDERS.readSince.day}>
            {(ids) => (
              <Input
                id={ids.control}
                type="date"
                max={today}
                value={picking.since}
                onChange={(event) => setPicking({ ...picking, since: event.target.value })}
              />
            )}
          </AvalonSettingsField>
        </AvalonSettingsFormDialog>
      )}
      {adding === null ? null : (
        <AvalonSettingsFormDialog
          title={AVALON_BILL_SENDERS.addTitle}
          description={AVALON_BILL_SENDERS.addDescription}
          submitLabel={AVALON_BILL_SENDERS.addSubmit}
          busy={false}
          problem={adding.problem}
          typed={adding.draft.trim() !== ""}
          onSubmit={() => {
            const checked = avalonBillSenderAddInput(orgId, adding.draft);
            if (!checked.ok) return setAdding({ ...adding, problem: checked.problem });
            setAdding(null);
            setAsk({ action: "add", address: checked.input.address });
          }}
          onClose={() => setAdding(null)}
        >
          <AvalonSettingsField name="address" label={AVALON_BILL_SENDERS.addressLabel}>
            {(ids) => (
              <Input
                id={ids.control}
                // Avalon checks the address itself, in the host's own words.
                inputMode="email"
                value={adding.draft}
                placeholder={AVALON_BILL_SENDERS.addressPlaceholder}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={adding.problem !== null}
                onChange={(event) => setAdding({ draft: event.target.value, problem: null })}
              />
            )}
          </AvalonSettingsField>
        </AvalonSettingsFormDialog>
      )}
    </>
  );
}

function BillSenderRow(props: {
  readonly row: AvalonBillSenderRowView;
  readonly can: ReturnType<typeof avalonBillSenderPermissions>["can"];
  readonly busy: boolean;
  readonly onAct: (action: AvalonBillSenderAction) => void;
  readonly reading: boolean;
  /** Set while Money is off: the id of the line that says why Read since waits. */
  readonly readOffReason: string | null;
  readonly readLine: ReadLine | null;
  readonly onReadSince: () => void;
}) {
  const { row, readLine } = props;
  const lines = [row.seenLine, row.askedLine, row.decidedLine].filter((line) => line !== null);
  const actions = row.actions.filter(props.can);
  const canRead = row.state === "approved" && props.can("readSince");
  return (
    <AvalonSettingsRow
      stack
      title={<AvalonSenderAddress segments={row.addressSegments} />}
      detail={
        lines.length === 0 && readLine === null && !props.reading ? null : (
          <span className="flex flex-col gap-0.5">
            {lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
            {props.reading ? (
              <span role="status" className="text-foreground">
                {AVALON_BILL_SENDERS.readSince.reading}
              </span>
            ) : null}
            {readLine === null || !canRead || props.reading ? null : (
              <span
                role={readLine.problem ? "alert" : "status"}
                className={readLine.problem ? "text-destructive-foreground" : "text-foreground"}
              >
                {readLine.line}
              </span>
            )}
          </span>
        )
      }
      control={
        actions.length === 0 && !canRead
          ? null
          : [
              ...(canRead
                ? [
                    <Button
                      key="readSince"
                      size="xs"
                      variant="outline"
                      disabled={props.reading || props.readOffReason !== null}
                      aria-busy={props.reading}
                      aria-describedby={props.readOffReason ?? undefined}
                      aria-label={`${props.reading ? AVALON_BILL_SENDERS.readSince.working : AVALON_BILL_SENDERS.readSince.open} ${row.address}`}
                      onClick={props.onReadSince}
                    >
                      {props.reading
                        ? AVALON_BILL_SENDERS.readSince.working
                        : AVALON_BILL_SENDERS.readSince.open}
                    </Button>,
                  ]
                : []),
              ...actions.map((action) => (
                <Button
                  key={action}
                  size="xs"
                  variant={action === "approve" ? "default" : "outline"}
                  disabled={props.busy}
                  aria-label={`${AVALON_BILL_SENDERS.action[action]}: ${row.address}`}
                  onClick={() => props.onAct(action)}
                >
                  {AVALON_BILL_SENDERS.action[action]}
                </Button>
              )),
            ]
      }
    />
  );
}
