import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  AVALON_CONNECTIONS_COPY as COPY,
  AVALON_MAIL_COPY as MAIL,
  AVALON_MY_MAILBOX_COPY as MINE,
  AVALON_TOOL_AUDIENCES,
  avalonTakesMailbox,
  avalonTeammatesSwitch,
  AVALON_MAIL_PERMISSIONS,
  avalonAcceptAll,
  avalonConnectionStatus,
  avalonIsMailConnection,
  avalonRuleMailboxes,
  avalonMailAccountValue,
  avalonMailModes,
  avalonSuggestedModes,
  avalonToolAudienceOptionLabel,
  avalonToolCopy,
  avalonToolHoldCopy,
  avalonToolMark,
  avalonToolModeOptionLabel,
  avalonToolOwnerOnlyCopy,
  avalonMailToolOrder,
  avalonToolRows,
  avalonUseRow,
  type AvalonConnectionActions,
  type AvalonMailPermission,
  type AvalonToolRow,
  AVALON_ACCOUNT_PAGE as ACCOUNT,
  avalonAccountName,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { avalonMailRuleMailboxOff } from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AvalonConnectionKey,
  type AvalonConnection,
  type AvalonConnectionCallsInput,
  type AvalonConnectionToolMode,
} from "@t3tools/contracts/avalonConnections";
import type { AvalonConnectionToolAudience } from "@t3tools/contracts/avalonDecisionModel";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { openSignInWindow, SignInWaiting } from "./AvalonConnectionSignIn";
import { avalonClient } from "./avalonClient";
import { AvalonMailRulesBlock } from "./settings/AvalonMailRules";
import {
  AvalonSettingsChoice,
  AvalonSettingsDialog,
  AvalonSettingsField,
  AvalonSettingsFormDialog,
  useAvalonSettingsSave,
} from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonConnectionSecrets } from "./useAvalonConnectionSecrets";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";

const makeKey = Schema.decodeSync(AvalonConnectionKey);

type Waiting = {
  readonly host: string;
  readonly url: string;
  readonly signInId: string;
  readonly popup: Window | null;
};
type Editing = "rename" | "key" | "note";
/** Which section the last instant change came from, so its failure shows under that card. */
type Place = "permissions" | "tools" | "account" | "end";

/**
 * One connection's own page: what agents may do in it, the account, each tool, recent use, and
 * Pause and Remove last. A mail account sets its own three permissions here.
 */
export function AvalonConnectionPage(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly connection: AvalonConnection;
  readonly actions: AvalonConnectionActions;
  readonly signInAddress: string;
  /** Opened from Connections' Needs attention notice: starts sign-in immediately on mount. */
  readonly askSignIn?: boolean;
  /** That sign-in has started, so coming back to this page doesn't start another. */
  readonly onSignInAsked?: () => void;
  readonly onRemoved: () => void;
  /** A company mailbox's Rules open one rule's page. */
  readonly onOpenRule?: (ruleId: string, removed: boolean) => void;
}) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const ref = { orgId, connectionId: props.connection.connectionId };
  const detailAtom = avalonClient.connection({ environmentId, input: ref });
  const detail = Option.getOrNull(AsyncResult.value(useAtomValue(detailAtom)));
  const reload = useAtomRefresh(detailAtom);
  const nowMs = useNowMinuteMs();
  // Recent use lists every call's arguments, owners' included, so the host keeps it to owners.
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const setModes = useAtomCommand(avalonClient.connectionSetToolModes, { reportFailure: false });
  const canSetAudience = useAtomValue(
    avalonClient.connectionSetToolAudience.permissionAtom(environmentId),
  );
  const setTeammatesAllowed = useAtomCommand(avalonClient.connectionSetTeammatesAllowed, {
    reportFailure: false,
  });
  const canSetTeammates = useAtomValue(
    avalonClient.connectionSetTeammatesAllowed.permissionAtom(environmentId),
  );
  const accept = useAtomCommand(avalonClient.connectionAccept, { reportFailure: false });
  const refresh = useAtomCommand(avalonClient.connectionRefresh, { reportFailure: false });
  const update = useAtomCommand(avalonClient.connectionUpdate, { reportFailure: false });
  const setReach = useAtomCommand(avalonClient.connectionSetReach, { reportFailure: false });
  const setKey = useAtomCommand(avalonClient.connectionSetKey, { reportFailure: false });
  const move = useAtomCommand(avalonClient.mailboxMove, { reportFailure: false });
  const canMove = useAtomValue(avalonClient.mailboxMove.permissionAtom(environmentId));
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  const takes = avalonTakesMailbox(me?.access);
  const [taking, setTaking] = useState(false);
  const save = useAvalonSettingsSave();
  const [place, setPlace] = useState<Place | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [looking, setLooking] = useState<AvalonToolRow | null>(null);
  // The tool whose "Who can use it" is open.
  const [sharing, setSharing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  // Sign-in and Remove answer in their own words rather than through a command's result.
  const [aside, setAside] = useState<string | null>(null);
  const [earlierCalls, setEarlierCalls] = useState(0);

  const connection = detail?.connection ?? props.connection;
  const mail = avalonIsMailConnection(connection);
  const opening = avalonTeammatesSwitch(connection, { personId: me?.personId, ownerLevel }, m);
  const openToTeammates = (teammatesAllowed: boolean) =>
    void run("account", "teammates", "change that", () =>
      setTeammatesAllowed({ environmentId, input: { ...ref, teammatesAllowed } }),
    );
  const may = useAvalonConnectionSecrets(environmentId);
  const status = avalonConnectionStatus(connection, m, may.key);
  const tools = detail?.tools ?? [];
  const rows = mail ? avalonMailToolOrder(avalonToolRows(tools)) : avalonToolRows(tools);
  // On a mail account the three choices above say what "suggested" would.
  const suggested = mail ? [] : avalonSuggestedModes(rows);
  const changed = rows.filter((row) => row.state === "changed");
  const address = connection.accountLabel ?? connection.label;
  const problemAt = (here: Place) => (place === here ? (aside ?? save.problem) : null);

  const run = async (
    here: Place,
    key: string,
    doing: string,
    sent: Parameters<typeof save.run>[2],
  ) => {
    setPlace(here);
    setAside(null);
    await save.run(key, `Couldn't ${doing}.`, sent);
    reload();
  };
  const signInAgain = async () => {
    setPlace("account");
    setAside(null);
    const popup = openSignInWindow();
    const started = await props.actions.signInAgain(connection.connectionId, "web");
    if (!started.ok) {
      popup?.close();
      return setAside(started.problem);
    }
    if (popup !== null) popup.location.href = started.value.authorizationUrl;
    setWaiting({
      host: started.value.host,
      url: started.value.authorizationUrl,
      signInId: started.value.signInId,
      popup,
    });
  };
  const startSignInOnMount = useEffectEvent(() => {
    props.onSignInAsked?.();
    void signInAgain();
  });
  const askedOnMount = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens OAuth sign-in immediately when navigated here from Needs attention's "Sign in again" button
  useEffect(() => {
    if (!props.askSignIn || askedOnMount.current) return;
    askedOnMount.current = true;
    startSignInOnMount();
  }, [props.askSignIn]);
  const markTool = (row: AvalonToolRow, mode: AvalonConnectionToolMode) =>
    run("tools", `tool:${row.name}`, "change that tool", () =>
      setModes({ environmentId, input: { ...ref, modes: avalonToolMark(row, mode) } }),
    );
  const markPermission = (permission: AvalonMailPermission, mode: AvalonConnectionToolMode) => {
    const modes = avalonMailModes(tools, permission, mode);
    if (modes.length === 0) return;
    void run("permissions", `mail:${permission}`, "change that", () =>
      setModes({ environmentId, input: { ...ref, modes } }),
    );
  };
  const signInNeeded =
    connection.auth === "oauth" &&
    (connection.state === "needs_sign_in" || connection.needsSignInToSend === true);
  const notFine = status.tone === "error" || status.tone === "attention";
  // A stopped sign-in has its own notice; everything agents do here waits for it.
  const stopped = mail && connection.state === "needs_sign_in" && !connection.paused;

  const canShare = (row: AvalonToolRow) =>
    !mail && row.audience !== null && canSetAudience && connection.teammatesAllowed !== false;
  const shared = rows.find((row) => row.name === sharing && canShare(row)) ?? null;
  // Closed for good, so it doesn't come back by itself if the permission does.
  if (sharing !== null && shared === null) setSharing(null);
  const toolRows = rows.map((row) => {
    const rawCopy = mail ? avalonToolCopy(row) : { title: row.title, line: null };
    const copy = mail
      ? { title: m(rawCopy.title), line: rawCopy.line === null ? null : m(rawCopy.line) }
      : rawCopy;
    const description = mail ? copy.line : row.description;
    const holdCopy = avalonToolHoldCopy(row);
    const reasonLine = holdCopy === null ? null : m(holdCopy);
    const ownerOnlyCopy = mail ? null : avalonToolOwnerOnlyCopy(row, connection);
    const ownerOnlyLine = ownerOnlyCopy === null ? null : m(ownerOnlyCopy);
    const secondLine = row.change !== null ? m(COPY.changedDetail) : reasonLine;
    const openWebLine = row.openWeb ? m(COPY.openWeb) : null;
    const showAudience = canShare(row);
    const hasDetail =
      (description !== null && description !== "") ||
      secondLine !== null ||
      ownerOnlyLine !== null ||
      openWebLine !== null ||
      showAudience;
    return (
      <AvalonSettingsRow
        key={row.name}
        title={copy.title}
        wrap
        stack={!mail}
        detail={
          hasDetail ? (
            <span className="flex flex-col gap-0.5">
              {description !== null && description !== "" ? (
                // A vendor's description can run long; the reason under it always shows.
                <span className="line-clamp-2">{description}</span>
              ) : null}
              {secondLine !== null ? (
                <span className="text-foreground/80">{secondLine}</span>
              ) : null}
              {ownerOnlyLine !== null ? (
                <span className="text-foreground/80">{ownerOnlyLine}</span>
              ) : null}
              {openWebLine !== null ? <span>{openWebLine}</span> : null}
              {showAudience && row.audience !== null ? (
                <span>{m(avalonToolAudienceOptionLabel(row.audience))}</span>
              ) : null}
            </span>
          ) : undefined
        }
        status={
          row.state === "changed" ? (
            <AvalonSettingsStatus tone="attention">{m(COPY.changedShort)}</AvalonSettingsStatus>
          ) : null
        }
        {...(row.change === null
          ? {
              control: (
                <AvalonSettingsChoice
                  label={copy.title}
                  value={row.mode}
                  options={row.modes.map((mode) => ({
                    value: mode,
                    label: m(avalonToolModeOptionLabel(mode, mail)),
                  }))}
                  disabled={save.busy !== null}
                  onChange={(mode) => void markTool(row, mode)}
                />
              ),
              ...(showAudience
                ? {
                    onOpen: () => setSharing(row.name),
                    openLabel: `${copy.title}: ${m(COPY.audienceLabel)}`,
                  }
                : {}),
            }
          : { onOpen: () => setLooking(row), openLabel: `${m(COPY.lookAt)}: ${copy.title}` })}
      />
    );
  });

  return (
    <AvalonSettingsPage
      purpose={
        connection.paused && connection.reachesInside === true ? (
          <>
            {m(COPY.pausedDetail)}
            <br />
            {COPY.reachesInside(connection.urlHost, m)}
          </>
        ) : connection.paused ? (
          m(COPY.pausedDetail)
        ) : mail || connection.url === null ? undefined : connection.reachesInside === true ? (
          COPY.reachesInside(connection.urlHost, m)
        ) : (
          connection.urlHost
        )
      }
    >
      {stopped ? (
        <Alert variant="error">
          <AlertTitle>{m(ACCOUNT.stoppedTitle)}</AlertTitle>
          <AlertDescription>{m(ACCOUNT.stoppedDetail)}</AlertDescription>
          {waiting === null ? (
            <AlertAction>
              <Button size="sm" disabled={save.busy !== null} onClick={() => void signInAgain()}>
                {m(COPY.signInAgain)}
              </Button>
            </AlertAction>
          ) : null}
        </Alert>
      ) : null}
      {(notFine && !stopped) || waiting !== null ? (
        // The row says what is wrong; a heading repeating the status said it twice.
        <AvalonSettingsSection>
          {notFine && !stopped ? (
            <AvalonSettingsRow
              wrap
              title={signInNeeded ? m(MAIL.signInLapsed) : status.detail}
              control={
                signInNeeded && waiting === null ? (
                  <Button
                    size="sm"
                    disabled={save.busy !== null}
                    onClick={() => void signInAgain()}
                  >
                    {m(COPY.signInAgain)}
                  </Button>
                ) : changed.length > 1 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={save.busy !== null}
                    onClick={() =>
                      void run("tools", "accept", "allow the changes", () =>
                        accept({ environmentId, input: avalonAcceptAll(ref, connection, rows) }),
                      )
                    }
                  >
                    {m(COPY.acceptAll)}
                  </Button>
                ) : null
              }
            />
          ) : null}
          {waiting === null ? null : (
            <div className="px-4 py-3">
              <SignInWaiting
                host={waiting.host}
                authorizationUrl={waiting.url}
                signInAddress={props.signInAddress}
                signInId={waiting.signInId}
                popup={waiting.popup}
                onFinish={async (response) => {
                  const done = await props.actions.signInFinish(response);
                  if (!done.ok) return done.problem;
                  setWaiting(null);
                  reload();
                  return null;
                }}
              />
            </div>
          )}
        </AvalonSettingsSection>
      ) : null}

      {mail ? (
        <div className={stopped ? "opacity-60" : undefined}>
          <AvalonSettingsSection
            title={m(MAIL.agentsMay)}
            description={stopped ? m(ACCOUNT.pausedUntil) : m(MAIL.accountDetail)}
            problem={problemAt("permissions")}
          >
            {detail === null ? (
              <AvalonSettingsLoading rows={3} />
            ) : (
              AVALON_MAIL_PERMISSIONS.map((one) => {
                const value = avalonMailAccountValue(tools, one.permission);
                if (value === null) return null;
                return (
                  <AvalonSettingsRow
                    key={one.permission}
                    wrap
                    title={m(one.title)}
                    detail={value === "mixed" ? m(MAIL.differsByTool) : undefined}
                    control={
                      <AvalonSettingsChoice
                        label={m(one.title)}
                        value={value === "mixed" ? null : value}
                        options={one.options.map((opt) => ({ ...opt, label: m(opt.label) }))}
                        disabled={save.busy !== null || stopped}
                        onChange={(mode) => markPermission(one.permission, mode)}
                      />
                    }
                  />
                );
              })
            )}
          </AvalonSettingsSection>
        </div>
      ) : null}

      {mail && props.onOpenRule !== undefined ? (
        <AvalonMailRulesBlock
          environmentId={environmentId}
          orgId={orgId}
          connectionId={connection.connectionId}
          mailboxes={avalonRuleMailboxes([connection])}
          mailboxOff={avalonMailRuleMailboxOff(connection, m)}
          onOpen={props.onOpenRule}
        />
      ) : null}

      <AvalonSettingsSection title={MAIL.accountSection(mail, m)} problem={problemAt("account")}>
        <AvalonSettingsRow
          title={mail ? m(ACCOUNT.nameTitle) : m(MAIL.nameTitle)}
          detail={mail ? (avalonAccountName(connection) ?? m(ACCOUNT.addName)) : connection.label}
          openLabel={COPY.renameTitle(mail, m)}
          onOpen={() => setEditing("rename")}
        />
        {connection.kind === "builtin" ? (
          <AvalonSettingsRow
            title={m(MAIL.noteTitle)}
            detail={connection.note ?? m(MAIL.noteNone)}
            openLabel={m(COPY.noteTitle)}
            onOpen={() => setEditing("note")}
          />
        ) : null}
        {(connection.sendAs ?? []).length === 0 ? null : (
          <AvalonSettingsRow
            title={m(MAIL.sendsFromTitle)}
            detail={(connection.sendAs ?? [])
              .map((one) => (one.name === null ? one.address : `${one.name} <${one.address}>`))
              .join(", ")}
          />
        )}
        {connection.auth === "key" ? (
          <AvalonSettingsRow
            title={m(COPY.keyLabel)}
            wrap
            detail={m(may.key ? MAIL.keyDetail : COPY.ownerReplacesKey)}
            {...(may.key
              ? { openLabel: m(COPY.replaceKeyTitle), onOpen: () => setEditing("key") }
              : {})}
          />
        ) : null}
        {connection.auth === "oauth" && !signInNeeded ? (
          <AvalonSettingsRow
            title={m(MAIL.signInTitle)}
            wrap
            detail={m(MAIL.signInDetail)}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={save.busy !== null || waiting !== null}
                onClick={() => void signInAgain()}
              >
                {m(COPY.signInAgain)}
              </Button>
            }
          />
        ) : null}
        {!mail && connection.teammatesAllowed !== undefined && canSetTeammates ? (
          <AvalonSettingsRow
            title={m(COPY.teammatesTitle)}
            wrap
            detail={opening.detail}
            control={
              opening.control === "takeBack" ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={save.busy !== null}
                  onClick={() => openToTeammates(false)}
                >
                  {m(COPY.openTakeBack)}
                </Button>
              ) : (
                <Switch
                  aria-label={m(COPY.teammatesTitle)}
                  checked={connection.teammatesAllowed}
                  disabled={save.busy !== null || opening.control === "waits"}
                  onCheckedChange={openToTeammates}
                />
              )
            }
          />
        ) : null}
        <AvalonSettingsRow
          title={m(COPY.reachRow)}
          wrap
          detail={m(COPY.reachShort)}
          control={
            <Switch
              aria-label={m(COPY.reachRow)}
              checked={connection.reach === "closed"}
              disabled={save.busy !== null}
              onCheckedChange={(checked) =>
                void run("account", "reach", "change that", () =>
                  setReach({
                    environmentId,
                    input: { ...ref, reach: checked ? "closed" : "open" },
                  }),
                )
              }
            />
          }
        />
      </AvalonSettingsSection>

      <AvalonSettingsSection
        {...(mail ? {} : { title: m(COPY.toolsTitle) })}
        problem={problemAt("tools")}
      >
        {mail ? (
          <AvalonSettingsRow
            title={m(MAIL.eachTool)}
            wrap
            detail={
              detail === null
                ? undefined
                : MAIL.eachToolDetail(rows.filter((row) => row.on).length, rows.length, m)
            }
            status={
              changed.length === 0 ? null : (
                <AvalonSettingsStatus tone="attention">{m(COPY.changedShort)}</AvalonSettingsStatus>
              )
            }
            control={
              <Button
                size="xs"
                variant="outline"
                aria-expanded={toolsOpen}
                onClick={() => setToolsOpen(!toolsOpen)}
              >
                {toolsOpen ? m(MAIL.hide) : m(MAIL.show)}
              </Button>
            }
          />
        ) : null}
        {mail && !toolsOpen ? null : detail === null ? (
          <AvalonSettingsLoading rows={4} />
        ) : rows.length === 0 ? (
          <AvalonSettingsEmpty>{m(COPY.noTools)}</AvalonSettingsEmpty>
        ) : (
          <>
            {suggested.length > 0 ? (
              <AvalonSettingsRow
                title={m(COPY.suggested)}
                wrap
                detail={m(COPY.suggestedDetail)}
                control={
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={save.busy !== null}
                    onClick={() =>
                      void run("tools", "suggested", "turn those on", () =>
                        setModes({ environmentId, input: { ...ref, modes: suggested } }),
                      )
                    }
                  >
                    {MAIL.turnOn(suggested.length, m)}
                  </Button>
                }
              />
            ) : null}
            {toolRows}
            <AvalonSettingsRow
              title={m(COPY.refresh)}
              wrap
              detail={m(MAIL.refreshDetail)}
              control={
                <Button
                  size="xs"
                  variant="outline"
                  disabled={save.busy !== null}
                  onClick={() =>
                    void run("tools", "refresh", "check for changes", () =>
                      refresh({ environmentId, input: ref }),
                    )
                  }
                >
                  {save.busy === "refresh" ? m(COPY.refreshing) : m(MAIL.check)}
                </Button>
              }
            />
          </>
        )}
      </AvalonSettingsSection>

      {ownerLevel ? (
        <AvalonSettingsSection title={m(COPY.callsTitle)}>
          <CallsPage
            environmentId={environmentId}
            input={ref}
            before={null}
            earlier={earlierCalls}
            onEarlier={() => setEarlierCalls(earlierCalls + 1)}
            nowMs={nowMs}
            rows={rows}
          />
        </AvalonSettingsSection>
      ) : null}

      <AvalonSettingsSection title={m(MAIL.pauseOrRemove)} problem={problemAt("end")}>
        <AvalonSettingsRow
          title={connection.paused ? m(MAIL.resumeTitle) : m(MAIL.pauseTitle)}
          wrap
          detail={connection.paused ? m(MAIL.pausedDetail) : m(MAIL.pauseDetail)}
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={save.busy !== null}
              onClick={() =>
                void run("end", "pause", connection.paused ? "resume it" : "pause it", () =>
                  update({ environmentId, input: { ...ref, paused: !connection.paused } }),
                )
              }
            >
              {connection.paused ? m(COPY.resume) : m(COPY.pause)}
            </Button>
          }
        />
        {mail && canMove && takes ? (
          <AvalonSettingsRow
            title={m(MINE.makeMine)}
            wrap
            detail={m(MINE.makeMineRow)}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={save.busy !== null}
                onClick={() => setTaking(true)}
              >
                {m(MINE.makeMineAction)}
              </Button>
            }
          />
        ) : null}
        <AvalonSettingsRow
          title={mail ? m(MAIL.removeAccount) : m(MAIL.removeService)}
          wrap
          detail={m(MAIL.removeRowDetail)}
          control={
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={save.busy !== null}
              onClick={() => setConfirming(true)}
            >
              {m(COPY.removeConfirm)}
            </Button>
          }
        />
      </AvalonSettingsSection>

      {editing === null ? null : (
        <EditDialog
          editing={editing}
          mail={mail}
          value={editing === "note" ? (connection.note ?? "") : connection.label}
          onClose={() => setEditing(null)}
          onSave={async (value) => {
            const text = value.trim();
            const ok = await save.run(
              editing,
              editing === "rename"
                ? "Couldn't rename it."
                : editing === "note"
                  ? "Couldn't save the note."
                  : "Couldn't replace the key.",
              () =>
                editing === "rename"
                  ? update({ environmentId, input: { ...ref, label: text } })
                  : editing === "note"
                    ? update({ environmentId, input: { ...ref, note: text === "" ? null : text } })
                    : setKey({ environmentId, input: { ...ref, key: makeKey(text) } }),
            );
            reload();
            if (ok) setEditing(null);
            return ok;
          }}
          problem={save.problem}
        />
      )}
      {shared === null || shared.audience === null ? null : (
        <ToolAudienceDialog
          key={shared.name}
          environmentId={environmentId}
          connection={ref}
          row={shared}
          audience={shared.audience}
          waiting={save.busy !== null}
          onSaved={reload}
          onClose={() => setSharing(null)}
        />
      )}
      {looking === null ? null : (
        <ToolChangeDialog
          row={looking}
          title={mail ? m(avalonToolCopy(looking).title) : looking.title}
          busy={save.busy !== null}
          problem={save.problem}
          onClose={() => setLooking(null)}
          onAccept={async () => {
            const ok = await save.run(`accept:${looking.name}`, "Couldn't allow it.", () =>
              accept({
                environmentId,
                input: { ...ref, tools: [{ tool: looking.name, digest: looking.digest }] },
              }),
            );
            reload();
            if (ok) setLooking(null);
          }}
        />
      )}
      <AvalonConfirm
        ask={
          confirming
            ? {
                title: COPY.removeTitle(address, m),
                detail: mail ? m(MAIL.removeAccountDetail) : m(COPY.removeDetail),
                action: m(COPY.removeConfirm),
                destructive: true,
              }
            : null
        }
        onConfirm={() => {
          setPlace("end");
          setAside(null);
          void props.actions.remove(connection.connectionId).then((outcome) => {
            if (outcome.ok) props.onRemoved();
            else setAside(outcome.problem);
          });
        }}
        onClose={() => setConfirming(false)}
      />
      <AvalonConfirm
        ask={
          taking
            ? {
                title: MINE.makeMineTitle(address, m),
                detail: m(MINE.makeMineDetail),
                action: m(MINE.makeMineAction),
              }
            : null
        }
        onConfirm={() => {
          setPlace("end");
          setAside(null);
          void move({
            environmentId,
            input: { orgId, connectionId: connection.connectionId, to: "mine" },
          }).then((done) => {
            if (AsyncResult.isSuccess(done)) props.onRemoved();
            else setAside(avalonFailureText(done, m(MINE.moveFailed), undefined, m));
          });
        }}
        onClose={() => setTaking(false)}
      />
    </AvalonSettingsPage>
  );
}

/** Rename, the account's note, or a new key: one field, saved on its button. */
function EditDialog(props: {
  readonly editing: Editing;
  readonly mail: boolean;
  readonly value: string;
  readonly problem: string | null;
  readonly onSave: (value: string) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const rename = props.editing === "rename";
  const note = props.editing === "note";
  const [opened] = useState(rename || note ? props.value : "");
  const [value, setValue] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const max = note ? 200 : Infinity;
  const notReady =
    !note && value.trim() === ""
      ? rename
        ? m(MAIL.nameNeeded)
        : m(MAIL.keyNeeded)
      : value.trim().length > max
        ? m(MAIL.tooLong)
        : rename && value.trim() === opened.trim()
          ? ""
          : null;
  return (
    <AvalonSettingsFormDialog
      title={
        rename
          ? COPY.renameTitle(props.mail, m)
          : note
            ? m(COPY.noteTitle)
            : m(COPY.replaceKeyTitle)
      }
      description={rename ? undefined : note ? m(COPY.noteHint) : m(COPY.replaceKeyDetail)}
      submitLabel={rename || note ? AVALON_SETTINGS_COPY.save : m(COPY.replaceKey)}
      busy={busy}
      notReady={notReady}
      problem={tried ? props.problem : null}
      typed={value.trim() !== opened.trim()}
      onSubmit={() => {
        setBusy(true);
        setTried(true);
        void props.onSave(value).then(() => setBusy(false));
      }}
      onClose={props.onClose}
    >
      <AvalonSettingsField
        label={
          rename
            ? props.mail
              ? m(ACCOUNT.nameTitle)
              : m(COPY.nameLabel)
            : note
              ? m(COPY.noteLabel)
              : m(COPY.keyLabel)
        }
        help={
          rename
            ? props.mail
              ? m(COPY.renameHint)
              : undefined
            : note
              ? undefined
              : m(MAIL.keyHint)
        }
      >
        {(ids) => (
          <Input
            id={ids.control}
            type={rename || note ? "text" : "password"}
            value={value}
            maxLength={note ? max : undefined}
            placeholder={
              rename
                ? m(COPY.namePlaceholder)
                : note
                  ? m(COPY.notePlaceholder)
                  : m(COPY.keyPlaceholder)
            }
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}

/** Who can use one tool. It saves for itself, so what fails here is said here only. */
function ToolAudienceDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly connection: {
    readonly orgId: AvalonOrgId;
    readonly connectionId: AvalonConnection["connectionId"];
  };
  readonly row: AvalonToolRow;
  readonly audience: AvalonConnectionToolAudience;
  /** The page behind is still saving another change. */
  readonly waiting: boolean;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const { row } = props;
  const m = useMessages();
  const save = useAvalonSettingsSave();
  const setAudience = useAtomCommand(avalonClient.connectionSetToolAudience, {
    reportFailure: false,
  });
  const mark = async (audience: AvalonConnectionToolAudience) => {
    await save.run(`audience:${row.name}`, "Couldn't change who can use that tool.", () =>
      setAudience({
        environmentId: props.environmentId,
        input: { ...props.connection, tool: row.name, audience, digest: row.digest },
      }),
    );
    props.onSaved();
  };
  return (
    <AvalonSettingsDialog
      title={row.title}
      busy={save.busy !== null}
      problem={save.problem}
      onClose={props.onClose}
    >
      <AvalonSettingsSection>
        <AvalonSettingsRow
          title={m(COPY.audienceLabel)}
          stack
          control={
            <AvalonSettingsChoice
              label={m(COPY.audienceLabel)}
              value={props.audience}
              options={AVALON_TOOL_AUDIENCES.map((audience) => ({
                value: audience,
                label: m(avalonToolAudienceOptionLabel(audience)),
              }))}
              disabled={props.waiting || save.busy !== null}
              onChange={(audience) => void mark(audience)}
            />
          }
        />
      </AvalonSettingsSection>
    </AvalonSettingsDialog>
  );
}

/** A tool the service changed: what it said before and now, then Allow the new version. */
function ToolChangeDialog(props: {
  readonly row: AvalonToolRow;
  readonly title: string;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onAccept: () => Promise<void>;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const change = props.row.change;
  return (
    <AvalonSettingsFormDialog
      title={props.title}
      description={m(COPY.changedDetail)}
      submitLabel={m(COPY.accept)}
      busy={props.busy}
      problem={props.problem}
      typed={false}
      onSubmit={() => void props.onAccept()}
      onClose={props.onClose}
    >
      {change === null ? null : (
        <div className="flex flex-col gap-3 text-sm">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{m(MAIL.before)}</span>
            <p className="whitespace-pre-line text-muted-foreground">
              {change.before ?? m(MAIL.noDescription)}
            </p>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{m(MAIL.now)}</span>
            <p className="whitespace-pre-line text-foreground">
              {change.after ?? m(MAIL.noDescription)}
            </p>
          </div>
          {change.inputsChanged ? <p className="text-xs">{m(COPY.inputsChanged)}</p> : null}
          {change.labelsChanged ? <p className="text-xs">{m(COPY.describedChanged)}</p> : null}
        </div>
      )}
    </AvalonSettingsFormDialog>
  );
}

/**
 * One page of recent use, then the next one chained off this page's own `next`: a refresh that
 * shifts page one moves every later page with it, so nothing falls between two pages.
 */
function CallsPage(props: {
  readonly environmentId: EnvironmentId;
  readonly input: AvalonConnectionCallsInput;
  readonly before: string | null;
  /** How many pages past this one are open. */
  readonly earlier: number;
  readonly onEarlier: () => void;
  readonly nowMs: number;
  readonly rows: ReadonlyArray<AvalonToolRow>;
}) {
  const m = useMessages();
  const result = useAtomValue(
    avalonClient.connectionCalls({
      environmentId: props.environmentId,
      input: {
        ...props.input,
        limit: 20,
        ...(props.before === null ? {} : { before: props.before }),
      },
    }),
  );
  const calls = Option.getOrNull(AsyncResult.value(result));
  if (calls === null)
    return AsyncResult.isFailure(result) ? (
      <AvalonSettingsEmpty>{m(MAIL.callsFailed)}</AvalonSettingsEmpty>
    ) : (
      <AvalonSettingsLoading rows={2} />
    );
  if (calls.calls.length === 0 && props.before === null)
    return <AvalonSettingsEmpty>{m(COPY.noCalls)}</AvalonSettingsEmpty>;
  return (
    <>
      {calls.calls.map((call) => {
        const line = avalonUseRow(call, new Date(props.nowMs), props.rows, m);
        return <AvalonSettingsRow key={line.key} title={line.title} detail={line.detail} />;
      })}
      {calls.next === null ? null : props.earlier > 0 ? (
        <CallsPage {...props} before={calls.next} earlier={props.earlier - 1} />
      ) : (
        <div className="px-4 py-2">
          <Button size="xs" variant="outline" onClick={props.onEarlier}>
            {m(COPY.earlierCalls)}
          </Button>
        </div>
      )}
    </>
  );
}
