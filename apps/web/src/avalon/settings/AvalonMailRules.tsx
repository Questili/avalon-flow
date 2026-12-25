import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_MAIL_RULES as COPY,
  AVALON_MAIL_RULES_IDLE,
  AVALON_MAIL_RULE_HISTORY_IDLE,
  avalonMailRuleActions,
  avalonMailRuleHistoryRows,
  avalonMailRuleLimitDraft,
  avalonMailRulePageView,
  avalonMailRulePreviewView,
  avalonMailRuleRowView,
  avalonMailRuleRunNowAnswer,
  avalonMailRuleSetLimitSend,
  avalonMailRuleState,
  avalonMailRuleList,
  avalonMailRuleMailboxName,
  avalonMailRulesRead,
  avalonMailRulesShown,
  AVALON_MAIL_RULE_LIST as LIST,
  type AvalonMailRuleLead,
  type AvalonMailRuleLineView,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import { makeAvalonMailRulesHooks } from "@t3tools/client-runtime/avalon/react/avalonMailRulesHooks";
import type {
  EnvironmentId,
  AvalonAgentId,
  AvalonConnection,
  AvalonMailRule,
  AvalonOrgId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./AvalonSettingsControls";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useAtomCommand } from "../../state/use-atom-command";
import { Breakable } from "../AvalonBreakable";
import { AvalonConfirm } from "../AvalonConfirm";
import { avalonClient } from "../avalonClient";
import { avalonHookApp } from "../avalonHookApp";
import { useNowMinuteMs } from "../useAvalonClock";
import { AvalonMailRuleEdit, AvalonMailRuleNew } from "./AvalonMailRuleNew";
import {
  AVALON_MAIL_RULE_DRAFT,
  avalonMailRuleEditOffered,
  avalonMailRuleNewOffered,
  type AvalonMailRuleMailbox,
} from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import { avalonHostConnected } from "../useAvalonHost";
import { useAvalonMe } from "../useAvalonMe";
import {
  AvalonSettingsEmpty,
  AvalonSettingsEnd,
  AvalonSettingsFacts,
  AvalonSettingsFold,
  AvalonSettingsLines,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsShowAll,
  AvalonSettingsStatus,
} from "./AvalonSettingsLayout";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };

const HISTORY_FIRST = 20;
const {
  useMailRuleRequest,
  useMailRulePermissions,
  useMailRuleLeads,
  useMailRuleSends,
  useMailRuleSettle,
} = makeAvalonMailRulesHooks(avalonHookApp);

/** Pause, Resume (asking which lead only when its own is gone) and Remove (asking once), for list and page. */
function useMailRuleControls(
  target: Target,
  leads: ReadonlyArray<AvalonMailRuleLead>,
  /** Rules aren't pushed: after any answer the list is read again. */
  reload: () => void,
  onRemoved?: () => void,
) {
  const sends = useMailRuleSends(target);
  const { busy, problem, settle } = useMailRuleSettle(reload);
  const [removing, setRemoving] = useState<AvalonMailRule | null>(null);
  const [resuming, setResuming] = useState<AvalonMailRule | null>(null);
  const [chosen, setChosen] = useState<AvalonAgentId | null>(null);
  const active = leads.filter((lead) => lead.retired === undefined);

  const needsLead = (rule: AvalonMailRule) => avalonMailRuleState(rule, { leads }).needsLead;
  const pause = (rule: AvalonMailRule) =>
    void settle(rule.ruleId, COPY.pauseFailed, () => sends.pause(rule.ruleId));
  const askResume = (rule: AvalonMailRule) => {
    if (!needsLead(rule)) {
      void settle(rule.ruleId, COPY.resumeFailed, () => sends.resume(rule, rule.agentId));
      return;
    }
    setChosen(null);
    setResuming(rule);
  };
  const resumingLead = resuming === null ? null : active.find((one) => one.agentId === chosen);

  const dialogs = (
    <>
      <AvalonConfirm
        ask={
          removing === null
            ? null
            : {
                title: COPY.removeTitle,
                detail: COPY.removeDetail,
                action: COPY.removeConfirm,
                destructive: true,
              }
        }
        onConfirm={() => {
          if (removing === null) return;
          const rule = removing;
          void settle(rule.ruleId, COPY.removeFailed, () => sends.remove(rule.ruleId)).then(
            (ok) => {
              if (ok) onRemoved?.();
            },
          );
        }}
        onClose={() => setRemoving(null)}
      />
      <AvalonConfirm
        ask={
          resuming === null
            ? null
            : {
                title: COPY.resumeTitle,
                detail: active.length === 0 ? COPY.resumeNoLeads : COPY.resumeChoose,
                action: COPY.resume,
              }
        }
        notReady={resumingLead == null}
        onConfirm={() => {
          if (resuming === null || resumingLead == null) return;
          const rule = resuming;
          const agentId = resumingLead.agentId as AvalonAgentId;
          void settle(rule.ruleId, COPY.resumeFailed, () => sends.resume(rule, agentId));
        }}
        onClose={() => setResuming(null)}
      >
        {active.length > 0 ? (
          <Select
            items={active.map((lead) => ({ value: lead.agentId, label: lead.name }))}
            value={chosen}
            onValueChange={(value) => setChosen(value as AvalonAgentId | null)}
          >
            <SelectTrigger aria-label={COPY.leadLabel}>
              <SelectValue placeholder={COPY.leadChoose} />
            </SelectTrigger>
            <SelectPopup>
              {active.map((lead) => (
                <SelectItem key={lead.agentId} value={lead.agentId}>
                  {lead.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
      </AvalonConfirm>
    </>
  );
  return { busy, problem, pause, askResume, askRemove: setRemoving, dialogs };
}

function statusOf(tone: "ok" | "quiet" | "attention" | "error", label: string) {
  return tone === "ok" ? null : <AvalonSettingsStatus tone={tone}>{label}</AvalonSettingsStatus>;
}

/** The company's mail rules as `AvalonMailRulesBlock` reads them; null where it would draw nothing. */
export function useAvalonCompanyMailRules({ environmentId, orgId }: Target) {
  const { list, can } = useMailRulePermissions(environmentId);
  const block = avalonMailRulesRead(
    list,
    useAtomValue(
      can.ready
        ? avalonClient.mailRules({ environmentId, input: { orgId } })
        : AVALON_MAIL_RULES_IDLE,
    ),
  );
  return avalonMailRulesShown(block, can) ? block : null;
}

/**
 * Settings → Connections → Rules, with Pause, Resume and Remove: a mailbox's on its page, every
 * mailbox's as the whole page (grouped, searchable once long), or `mine`, a teammate's own as one
 * section. Absent without a company mailbox to read, and on a host that predates rules.
 */
export function AvalonMailRulesBlock(
  props: Target & {
    readonly connectionId?: string;
    /** The reader's connections, so every mailbox's rules say whose each is. */
    readonly connections?: ReadonlyArray<AvalonConnection>;
    /** On the list of every mailbox's rules: the mailboxes New rule offers, as its button has them. */
    readonly mailboxes?: ReadonlyArray<AvalonMailRuleMailbox>;
    readonly mine?: true;
    readonly onOpen?: (ruleId: string, removed: boolean, connectionId: string) => void;
  },
) {
  const { environmentId, orgId, connectionId } = props;
  const all = connectionId === undefined;
  const mine = props.mine === true;
  const viewer = useAvalonMe(environmentId, orgId);
  const scope = all ? { orgId } : { orgId, connectionId };
  const searchId = useSearchableSetting()("avalon-mail-rules").id;
  const m = useMessages();
  const { list, can } = useMailRulePermissions(environmentId);
  const listAtom = avalonClient.mailRules({ environmentId, input: scope });
  const result = useAtomValue(can.ready ? listAtom : AVALON_MAIL_RULES_IDLE);
  const reloadList = useAtomRefresh(listAtom);
  // Removed rules are read only while their group is open, never on every page load.
  const [showRemoved, setShowRemoved] = useState(false);
  const removedAtom = avalonClient.mailRules({
    environmentId,
    input: { ...scope, removed: true },
  });
  const removedResult = useAtomValue(
    can.ready && showRemoved ? removedAtom : AVALON_MAIL_RULES_IDLE,
  );
  const reloadRemoved = useAtomRefresh(removedAtom);
  const reload = () => {
    reloadList();
    if (showRemoved) reloadRemoved();
  };
  const removedGroupId = useId();
  const leads = useMailRuleLeads(props, can.ready);
  const controls = useMailRuleControls(props, leads, reload);
  const now = useNowMinuteMs();
  const [query, setQuery] = useState("");
  const [pausedOpen, setPausedOpen] = useState(false);
  const block = avalonMailRulesRead(list, result);
  if (!avalonMailRulesShown(block, can)) return null;
  const listed = block._tag === "ready" ? block.rules : [];
  const mailboxName = (id: string) =>
    avalonMailRuleMailboxName(id, props.connections ?? [], listed);
  const limitsOn = block._tag !== "ready" || block.limitsOn;
  const onOpen = props.onOpen;

  const ruleRow = (rule: AvalonMailRule) => {
    const row = avalonMailRuleRowView(rule, { leads, now, limitsOn, resolve: m, viewer });
    const actions = avalonMailRuleActions(rule, can, limitsOn);
    const editable = actions.update && avalonMailRuleEditOffered(rule, props);
    const busy = controls.busy !== null;
    return (
      <AvalonSettingsRow
        key={rule.ruleId}
        wrap
        stack
        title={<Breakable text={row.title} />}
        detail={
          <AvalonSettingsLines
            lines={[
              all ? mailboxName(rule.connectionId) : null,
              row.does,
              row.state.tone === "error" && (editable || actions.remove) ? row.state.detail : null,
            ]}
          />
        }
        status={statusOf(row.state.tone, row.state.label)}
        openLabel={`${COPY.open}: ${row.title}`}
        {...(actions.open && onOpen !== undefined
          ? { onOpen: () => onOpen(rule.ruleId, false, rule.connectionId) }
          : {})}
        control={
          editable || actions.pause || actions.resume || actions.remove ? (
            <>
              {editable ? (
                <AvalonMailRuleEdit
                  environmentId={environmentId}
                  orgId={orgId}
                  rule={rule}
                  disabled={busy}
                />
              ) : null}
              {actions.pause ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => controls.pause(rule)}
                >
                  {COPY.pause}
                </Button>
              ) : null}
              {actions.resume ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => controls.askResume(rule)}
                >
                  {COPY.resume}
                </Button>
              ) : null}
              {actions.remove ? (
                <Button
                  size="xs"
                  variant="destructive-outline"
                  disabled={busy}
                  onClick={() => controls.askRemove(rule)}
                >
                  {COPY.remove}
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
    );
  };
  const removedToggle =
    block._tag === "ready" || block._tag === "empty" ? (
      <div className="flex min-h-10 items-center px-2 py-1">
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={showRemoved}
          aria-controls={removedGroupId}
          onClick={() => setShowRemoved((shown) => !shown)}
        >
          {showRemoved ? COPY.removedHide : COPY.removedShow}
        </Button>
      </div>
    ) : null;
  const removedGroup =
    showRemoved && (block._tag === "ready" || block._tag === "empty") ? (
      <div id={removedGroupId} className="contents">
        <RemovedRules
          block={avalonMailRulesRead(list, removedResult)}
          leads={leads}
          now={now}
          onRetry={reloadRemoved}
          {...(onOpen === undefined
            ? {}
            : {
                onOpen: (ruleId: string, ruleMailbox: string) => onOpen(ruleId, true, ruleMailbox),
              })}
        />
      </div>
    ) : null;

  const request =
    can.create && props.mailboxes && (block._tag === "empty" || block._tag === "ready") ? (
      <MailRuleRequest
        key={`${environmentId}:${orgId}:${connectionId ?? ""}`}
        target={props}
        mailboxes={props.mailboxes}
        leads={leads}
      />
    ) : null;

  if (all && !mine && block._tag === "ready") {
    const grouped = avalonMailRuleList(block.rules, { query, leads, mailboxName });
    const total = block.rules.length;
    const searching = query.trim() !== "";
    return (
      <>
        {request}
        {total < LIST.searchFrom ? null : (
          <Input
            type="search"
            value={query}
            placeholder={LIST.search}
            aria-label={LIST.search}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {grouped.waiting.length === 0 ? null : (
          <AvalonSettingsSection
            title={`${LIST.waiting} · ${grouped.waiting.length}`}
            searchId={searchId}
            problem={controls.problem}
          >
            {grouped.waiting.map(ruleRow)}
          </AvalonSettingsSection>
        )}
        {grouped.on.length === 0 ? null : (
          <AvalonSettingsSection
            title={`${LIST.on} · ${grouped.on.length}`}
            {...(grouped.waiting.length === 0 ? { searchId, problem: controls.problem } : {})}
          >
            {grouped.on.map(ruleRow)}
          </AvalonSettingsSection>
        )}
        {grouped.paused.length === 0 ? null : (
          <AvalonSettingsFold
            title={LIST.paused}
            count={grouped.paused.length}
            open={pausedOpen || (searching && grouped.on.length + grouped.waiting.length === 0)}
            onOpenChange={setPausedOpen}
            hideLabel={LIST.hide}
          >
            {grouped.paused.map(ruleRow)}
          </AvalonSettingsFold>
        )}
        <AvalonSettingsEnd>
          {searching
            ? grouped.shown === 0
              ? LIST.noMatch(query.trim())
              : LIST.matched(grouped.shown, total)
            : LIST.end(total)}
        </AvalonSettingsEnd>
        <AvalonSettingsSection plain>{removedToggle}</AvalonSettingsSection>
        {removedGroup}
        {controls.dialogs}
      </>
    );
  }

  return (
    <>
      {request}
      <AvalonSettingsSection
        {...(mine
          ? { title: COPY.allTitle }
          : all
            ? {}
            : {
                title: COPY.title,
                action: (
                  <AvalonMailRuleNew
                    environmentId={environmentId}
                    orgId={orgId}
                    connectionId={connectionId}
                  />
                ),
              })}
        searchId={searchId}
        problem={controls.problem}
      >
        {block._tag === "loading" ? (
          <AvalonSettingsLoading rows={2} />
        ) : block._tag === "failed" ? (
          <AvalonSettingsLoadFailed onRetry={reload}>{block.text}</AvalonSettingsLoadFailed>
        ) : block._tag === "empty" ? (
          <AvalonSettingsEmpty>
            {!can.create
              ? `${COPY.emptyTitle}. ${COPY.empty}`
              : avalonMailRuleNewOffered(props)
                ? m(AVALON_MAIL_RULE_DRAFT.empty)
                : m(AVALON_MAIL_RULE_DRAFT.emptyNoMailbox)}
          </AvalonSettingsEmpty>
        ) : (
          block.rules.map(ruleRow)
        )}
        {removedToggle}
      </AvalonSettingsSection>
      {removedGroup}
      {controls.dialogs}
    </>
  );
}

function MailRuleRequest(props: {
  readonly target: Target;
  readonly mailboxes: ReadonlyArray<AvalonMailRuleMailbox>;
  readonly leads: ReadonlyArray<AvalonMailRuleLead>;
}) {
  const m = useMessages();
  const [opened, setOpened] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const copy = AVALON_MAIL_RULE_DRAFT;
  return (
    <AvalonSettingsSection plain said={sent}>
      {props.mailboxes.length === 0 ? (
        <AvalonSettingsEmpty>{m(copy.connect)}</AvalonSettingsEmpty>
      ) : (
        <Button
          className="self-start"
          size="sm"
          variant="outline"
          onClick={() => {
            setOpened(true);
            setSent(null);
          }}
        >
          {m(copy.request)}
        </Button>
      )}
      {opened ? (
        <MailRuleRequestDialog
          {...props}
          onClose={(message) => {
            setOpened(false);
            setSent(message);
          }}
        />
      ) : null}
    </AvalonSettingsSection>
  );
}

function MailRuleRequestDialog(props: {
  readonly target: Target;
  readonly mailboxes: ReadonlyArray<AvalonMailRuleMailbox>;
  readonly leads: ReadonlyArray<AvalonMailRuleLead>;
  readonly onClose: (sent: string | null) => void;
}) {
  const m = useMessages();
  const copy = AVALON_MAIL_RULE_DRAFT;
  const request = useMailRuleRequest(props.target, props.mailboxes, props.leads, m);
  return (
    <AvalonSettingsFormDialog
      title={m(copy.request)}
      description={m(copy.requestHelp)}
      submitLabel={m(copy.sendRequest)}
      busy={request.busy}
      problem={request.problem}
      notReady={request.notReady}
      typed={request.text.trim() !== ""}
      onSubmit={() =>
        void request.submit().then((sent) => {
          if (sent !== null) props.onClose(sent);
        })
      }
      onClose={() => props.onClose(null)}
    >
      {request.choices.map((choice) => (
        <AvalonSettingsField key={choice.label} label={choice.label}>
          {({ control }) => (
            <Select items={choice.options} value={choice.value} onValueChange={choice.choose}>
              <SelectTrigger id={control} disabled={request.busy}>
                <SelectValue placeholder={choice.placeholder} />
              </SelectTrigger>
              <SelectPopup>
                {choice.options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </AvalonSettingsField>
      ))}
      <AvalonSettingsField label={m(copy.requestText)}>
        {({ control }) => (
          <Textarea
            id={control}
            value={request.text}
            placeholder={m(copy.requestExample)}
            disabled={request.busy}
            onChange={(event) => request.setText(event.target.value)}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}

/** A mailbox's rules removed in the last 30 days: each opens read-only, for its runs. */
function RemovedRules(props: {
  readonly block: ReturnType<typeof avalonMailRulesRead>;
  readonly leads: ReadonlyArray<AvalonMailRuleLead>;
  readonly now: number;
  readonly onRetry: () => void;
  readonly onOpen?: (ruleId: string, connectionId: string) => void;
}) {
  const { block, onOpen } = props;
  return (
    <AvalonSettingsSection title={COPY.removedTitle}>
      {block._tag === "loading" ? (
        <AvalonSettingsLoading rows={1} />
      ) : block._tag === "failed" ? (
        <AvalonSettingsLoadFailed onRetry={props.onRetry}>
          {COPY.removedFailed}
        </AvalonSettingsLoadFailed>
      ) : block._tag === "ready" ? (
        block.rules.map((rule) => {
          const row = avalonMailRuleRowView(rule, { leads: props.leads, now: props.now });
          return (
            <AvalonSettingsRow
              key={rule.ruleId}
              wrap
              stack
              title={<Breakable text={row.title} />}
              detail={<AvalonSettingsLines lines={[row.does, row.counts]} />}
              openLabel={`${COPY.open}: ${row.title}`}
              {...(onOpen === undefined
                ? {}
                : { onOpen: () => onOpen(rule.ruleId, rule.connectionId) })}
            />
          );
        })
      ) : (
        <AvalonSettingsEmpty>{COPY.removedEmpty}</AvalonSettingsEmpty>
      )}
    </AvalonSettingsSection>
  );
}

type Asked<A> =
  | { readonly _tag: "idle" }
  | { readonly _tag: "busy" }
  | { readonly _tag: "done"; readonly value: A }
  | { readonly _tag: "failed"; readonly text: string };

function LineRows(props: { readonly rows: ReadonlyArray<AvalonMailRuleLineView> }) {
  return (
    <>
      {props.rows.map((row) => (
        <AvalonSettingsRow
          key={row.key}
          wrap
          title={<Breakable text={row.title} />}
          detail={row.detail ?? undefined}
        />
      ))}
    </>
  );
}

/** One rule's own page: its words whole, who set it, its limit, Run now, Preview and its runs. */
export function AvalonMailRulePage(
  props: Target & {
    readonly connectionId: string;
    readonly ruleId: string;
    /** Opened from the Removed group: read from the removed list, and read-only. */
    readonly removed?: boolean;
    /** The mailbox's address, as its row says it; else the rule's own label. */
    readonly mailbox?: string;
    readonly onGone: () => void;
  },
) {
  const { environmentId, orgId, connectionId, ruleId } = props;
  const m = useMessages();
  const gt = useGT();
  const { list, can } = useMailRulePermissions(environmentId);
  const listAtom = avalonClient.mailRules({
    environmentId,
    input:
      props.removed === true ? { orgId, connectionId, removed: true } : { orgId, connectionId },
  });
  const result = useAtomValue(can.ready ? listAtom : AVALON_MAIL_RULES_IDLE);
  const reload = useAtomRefresh(listAtom);
  const leads = useMailRuleLeads(props, can.ready);
  const controls = useMailRuleControls(props, leads, reload, props.onGone);
  const now = useNowMinuteMs();
  const block = avalonMailRulesRead(list, result);
  const listed =
    block._tag === "ready" ? (block.rules.find((one) => one.ruleId === ruleId) ?? null) : null;
  // The host's answer to a limit change shows at once, until the list read again catches up.
  const [saved, setSaved] = useState<AvalonMailRule | null>(null);
  const rule =
    listed !== null && saved !== null && saved.ruleId === listed.ruleId
      ? saved.updatedAt >= listed.updatedAt
        ? saved
        : listed
      : listed;
  const limitsOn = block._tag !== "ready" || block.limitsOn;
  const actions = rule === null ? null : avalonMailRuleActions(rule, can, limitsOn);
  const historyAtom = avalonClient.mailRuleHistory({ environmentId, input: { orgId, ruleId } });
  const history = useAtomValue(
    actions?.history === true ? historyAtom : AVALON_MAIL_RULE_HISTORY_IDLE,
  );
  const reloadHistory = useAtomRefresh(historyAtom);
  const previewCommand = useAtomCommand(avalonClient.mailRulePreview, { reportFailure: false });
  const runNowCommand = useAtomCommand(avalonClient.mailRuleRunNow, { reportFailure: false });
  const setLimitCommand = useAtomCommand(avalonClient.mailRuleSetLimit, { reportFailure: false });
  const [preview, setPreview] = useState<Asked<ReturnType<typeof avalonMailRulePreviewView>>>({
    _tag: "idle",
  });
  const [ran, setRan] = useState<Asked<string>>({ _tag: "idle" });
  const [allRuns, setAllRuns] = useState(false);
  const [limit, setLimit] = useState<{ readonly text: string; readonly busy: boolean } | null>(
    null,
  );
  const [limitProblem, setLimitProblem] = useState<string | null>(null);
  const limitFieldId = useId();
  const refocusChange = useRef(false);
  const online = () => avalonHostConnected(environmentId);

  if (block._tag === "absent") return null;
  if (block._tag === "loading")
    return (
      <AvalonSettingsPage>
        <AvalonSettingsSection>
          <AvalonSettingsLoading rows={4} />
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );
  if (block._tag === "failed")
    return (
      <AvalonSettingsPage>
        <AvalonSettingsSection>
          <AvalonSettingsLoadFailed onRetry={reload}>{block.text}</AvalonSettingsLoadFailed>
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );
  if (rule === null || actions === null)
    return (
      <AvalonSettingsPage>
        <AvalonSettingsSection>
          <AvalonSettingsEmpty
            action={
              <Button size="xs" variant="outline" onClick={props.onGone}>
                {COPY.backToMailbox}
              </Button>
            }
          >
            {COPY.gone}
          </AvalonSettingsEmpty>
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );

  const view = avalonMailRulePageView(rule, {
    leads,
    mailbox: props.mailbox ?? rule.mailboxLabel ?? COPY.goneMailbox,
    now,
    limitsOn,
    resolve: m,
  });
  const closeLimit = () => {
    refocusChange.current = true;
    setLimit(null);
  };
  const saveLimit = async (text: string) => {
    setLimit({ text, busy: true });
    setLimitProblem(null);
    const outcome = await avalonMailRuleSetLimitSend({
      rule,
      text,
      online,
      send: (input) => setLimitCommand({ environmentId, input }),
    });
    if (outcome.ok) {
      setSaved(outcome.rule);
      closeLimit();
      reload();
      return;
    }
    // A number out of range stays in the field to fix; a refusal keeps the old limit.
    if (avalonMailRuleLimitDraft(text).ok) closeLimit();
    else setLimit({ text, busy: false });
    setLimitProblem(outcome.problem);
  };
  const changeLimit = (
    <Button
      size="xs"
      variant="ghost"
      ref={(node: HTMLButtonElement | null) => {
        if (node !== null && refocusChange.current) {
          refocusChange.current = false;
          node.focus();
        }
      }}
      onClick={() => {
        setLimitProblem(null);
        setLimit({ text: String(rule.monthlyCap), busy: false });
      }}
    >
      {COPY.limitChange}
    </Button>
  );
  const runPreview = async () => {
    setPreview({ _tag: "busy" });
    const sent = await avalonListSend({
      online,
      send: () => previewCommand({ environmentId, input: { orgId, ruleId } }),
    });
    setPreview(
      sent.ok
        ? { _tag: "done", value: avalonMailRulePreviewView(sent.value, { now }) }
        : { _tag: "failed", text: sent.problem || COPY.previewFailed },
    );
  };
  const runNow = async () => {
    setRan({ _tag: "busy" });
    const sent = await avalonListSend({
      online,
      send: () => runNowCommand({ environmentId, input: { orgId, ruleId } }),
    });
    if (!sent.ok) return setRan({ _tag: "failed", text: sent.problem || COPY.runNowFailed });
    const answer = avalonMailRuleRunNowAnswer(sent.value);
    setRan({ _tag: "done", value: answer.text });
    if (answer.ran) reloadHistory();
  };
  const runs =
    history._tag === "Success" ? avalonMailRuleHistoryRows(history.value.entries, { now }) : [];
  const shownRuns = allRuns ? runs : runs.slice(0, HISTORY_FIRST);
  const busy = controls.busy !== null;

  return (
    <AvalonSettingsPage purpose={view.removed ?? view.state.detail ?? undefined}>
      <AvalonSettingsSection
        title={COPY.matchesTitle}
        action={statusOf(view.state.tone, view.state.label) ?? undefined}
        problem={limit === null ? limitProblem : null}
      >
        <AvalonSettingsFacts
          facts={view.facts.map((fact) => ({
            label: fact.label,
            value:
              fact.label === COPY.facts.limit && actions.setLimit && limit === null ? (
                <>
                  <Breakable text={fact.value} /> {changeLimit}
                </>
              ) : (
                <Breakable text={fact.value} />
              ),
          }))}
        />
        {actions.setLimit && limit !== null ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!limit.busy) void saveLimit(limit.text);
            }}
          >
            <AvalonSettingsRow
              wrap
              stack
              title={<label htmlFor={limitFieldId}>{COPY.limitField}</label>}
              detail={
                limitProblem === null ? COPY.limitHint : <span role="alert">{limitProblem}</span>
              }
              control={
                <>
                  <div className="w-20">
                    <Input
                      id={limitFieldId}
                      size="sm"
                      value={limit.text}
                      inputMode="numeric"
                      autoComplete="off"
                      autoFocus
                      disabled={limit.busy}
                      aria-invalid={limitProblem !== null}
                      onChange={(event) => setLimit({ text: event.target.value, busy: false })}
                      onKeyDown={(event) => {
                        if (event.key === "Escape" && !limit.busy) {
                          event.stopPropagation();
                          closeLimit();
                        }
                      }}
                    />
                  </div>
                  <Button
                    type="submit"
                    size="xs"
                    variant="outline"
                    disabled={limit.busy}
                    aria-busy={limit.busy}
                  >
                    {limit.busy ? COPY.limitSaving : COPY.limitSave}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={limit.busy}
                    onClick={() => {
                      setLimitProblem(null);
                      closeLimit();
                    }}
                  >
                    {COPY.limitCancel}
                  </Button>
                </>
              }
            />
          </form>
        ) : null}
      </AvalonSettingsSection>

      <AvalonSettingsSection title={COPY.pageWhat}>
        <p className="whitespace-pre-line px-4 py-3 text-sm text-foreground">
          <Breakable text={view.what} />
        </p>
      </AvalonSettingsSection>

      {actions.update ? (
        <AvalonSettingsSection title={m(AVALON_MAIL_RULE_DRAFT.editTitle)}>
          <AvalonSettingsRow
            wrap
            title={m(AVALON_MAIL_RULE_DRAFT.editRow)}
            control={
              <AvalonMailRuleEdit
                environmentId={environmentId}
                orgId={orgId}
                rule={rule}
                disabled={busy}
                size="sm"
              />
            }
          />
        </AvalonSettingsSection>
      ) : null}
      {actions.pause || actions.resume || actions.remove ? (
        <AvalonSettingsSection title={COPY.actionsTitle} problem={controls.problem}>
          {actions.pause ? (
            <AvalonSettingsRow
              wrap
              title={COPY.pauseRow}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => controls.pause(rule)}
                >
                  {COPY.pause}
                </Button>
              }
            />
          ) : null}
          {actions.resume ? (
            <AvalonSettingsRow
              wrap
              title={COPY.resumeRow}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => controls.askResume(rule)}
                >
                  {COPY.resume}
                </Button>
              }
            />
          ) : null}
          {actions.remove ? (
            <AvalonSettingsRow
              wrap
              title={COPY.removeRow}
              control={
                <Button
                  size="sm"
                  variant="destructive-outline"
                  disabled={busy}
                  onClick={() => controls.askRemove(rule)}
                >
                  {COPY.remove}
                </Button>
              }
            />
          ) : null}
        </AvalonSettingsSection>
      ) : null}

      {actions.runNow ? (
        <AvalonSettingsSection
          title={COPY.runNowTitle}
          problem={ran._tag === "failed" ? ran.text : null}
        >
          <AvalonSettingsRow
            wrap
            title={limitsOn ? COPY.runNowDescription : COPY.runNowDescriptionLimitsOff}
            detail={ran._tag === "done" ? <span role="status">{ran.value}</span> : undefined}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={ran._tag === "busy"}
                aria-busy={ran._tag === "busy"}
                onClick={() => void runNow()}
              >
                {ran._tag === "busy" ? COPY.running : COPY.runNow}
              </Button>
            }
          />
        </AvalonSettingsSection>
      ) : null}

      {actions.preview || actions.history ? (
        <Collapsible>
          <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md px-1 py-1 text-start text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <ChevronRightIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none"
            />
            {gt({ context: "folded section, a mail rule's preview and past runs" })`Details`}
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="flex flex-col gap-6 pt-3">
              {actions.preview ? (
                <AvalonSettingsSection
                  title={COPY.previewTitle}
                  description={COPY.previewDescription}
                  action={
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={preview._tag === "busy"}
                      aria-busy={preview._tag === "busy"}
                      onClick={() => void runPreview()}
                    >
                      {preview._tag === "busy" ? COPY.previewing : COPY.preview}
                    </Button>
                  }
                  problem={preview._tag === "failed" ? preview.text : null}
                >
                  {preview._tag === "busy" ? (
                    <AvalonSettingsLoading rows={3} />
                  ) : preview._tag === "done" ? (
                    <>
                      {preview.value.empty === null ? null : (
                        <AvalonSettingsEmpty>{preview.value.empty}</AvalonSettingsEmpty>
                      )}
                      <LineRows rows={preview.value.rows} />
                      {preview.value.note === null ? null : (
                        <AvalonSettingsRow wrap title={preview.value.note} />
                      )}
                    </>
                  ) : (
                    <AvalonSettingsEmpty>{COPY.previewIdle}</AvalonSettingsEmpty>
                  )}
                </AvalonSettingsSection>
              ) : null}

              {actions.history ? (
                <AvalonSettingsSection title={COPY.historyTitle}>
                  {history._tag === "Initial" ? (
                    <AvalonSettingsLoading rows={3} />
                  ) : history._tag === "Failure" ? (
                    <AvalonSettingsLoadFailed onRetry={reloadHistory}>
                      {avalonFailureText(history.cause, COPY.historyFailed, undefined, m)}
                    </AvalonSettingsLoadFailed>
                  ) : runs.length === 0 ? (
                    <AvalonSettingsEmpty>{COPY.historyEmpty}</AvalonSettingsEmpty>
                  ) : (
                    <>
                      <LineRows rows={shownRuns} />
                      {shownRuns.length < runs.length ? (
                        <AvalonSettingsShowAll
                          label={COPY.historyShowAll(runs.length)}
                          onShow={() => setAllRuns(true)}
                        />
                      ) : null}
                    </>
                  )}
                </AvalonSettingsSection>
              ) : null}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}

      {controls.dialogs}
    </AvalonSettingsPage>
  );
}
