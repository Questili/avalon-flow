import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  KIN_CONNECTIONS_COPY as COPY,
  KIN_MAIL_COPY as MAIL,
  KIN_MY_MAILBOX_COPY as MINE,
  KIN_TOOL_AUDIENCES,
  kinTakesMailbox,
  KIN_MAIL_PERMISSIONS,
  kinAcceptAll,
  kinConnectionStatus,
  kinIsMailConnection,
  kinRuleMailboxes,
  kinMailAccountValue,
  kinMailModes,
  kinSuggestedModes,
  kinToolAudienceOptionLabel,
  kinToolCopy,
  kinToolHoldCopy,
  kinToolMark,
  kinToolModeOptionLabel,
  kinToolOwnerOnlyCopy,
  kinMailToolOrder,
  kinToolRows,
  kinUseRow,
  type KinConnectionActions,
  type KinMailPermission,
  type KinToolRow,
  KIN_ACCOUNT_PAGE as ACCOUNT,
  kinAccountName,
} from "@t3tools/client-runtime/kin/kinConnections";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_SETTINGS_COPY } from "@t3tools/client-runtime/kin/kinSettingsSpread";
import {
  KinConnectionKey,
  type EnvironmentId,
  type KinConnection,
  type KinConnectionCallsInput,
  type KinConnectionToolAudience,
  type KinConnectionToolMode,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { KinConfirm } from "./KinConfirm";
import { openSignInWindow, SignInWaiting } from "./KinConnectionSignIn";
import { kinClient } from "./kinClient";
import { KinMailRulesBlock } from "./settings/KinMailRules";
import {
  KinSettingsChoice,
  KinSettingsField,
  KinSettingsFormDialog,
  useKinSettingsSave,
} from "./settings/KinSettingsControls";
import {
  KinSettingsEmpty,
  KinSettingsLoading,
  KinSettingsPage,
  KinSettingsRow,
  KinSettingsSection,
  KinSettingsStatus,
} from "./settings/KinSettingsLayout";
import { useNowMinuteMs } from "./useKinClock";
import { useKinOwnerLevel } from "./useKinOwnerLevel";

const makeKey = Schema.decodeSync(KinConnectionKey);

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
export function KinConnectionPage(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly connection: KinConnection;
  readonly actions: KinConnectionActions;
  readonly signInAddress: string;
  /** Opened from Connections' Needs attention notice: starts sign-in immediately on mount. */
  readonly askSignIn?: boolean;
  readonly onRemoved: () => void;
  /** A company mailbox's Rules open one rule's page. */
  readonly onOpenRule?: (ruleId: string, removed: boolean) => void;
}) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const ref = { orgId, connectionId: props.connection.connectionId };
  const detailAtom = kinClient.connection({ environmentId, input: ref });
  const detail = Option.getOrNull(AsyncResult.value(useAtomValue(detailAtom)));
  const reload = useAtomRefresh(detailAtom);
  const nowMs = useNowMinuteMs();
  // Recent use lists every call's arguments, owners' included, so the host keeps it to owners.
  const ownerLevel = useKinOwnerLevel(environmentId);
  const setModes = useAtomCommand(kinClient.connectionSetToolModes, { reportFailure: false });
  const setAudience = useAtomCommand(kinClient.connectionSetToolAudience, { reportFailure: false });
  const canSetAudience = useAtomValue(
    kinClient.connectionSetToolAudience.permissionAtom(environmentId),
  );
  const setTeammatesAllowed = useAtomCommand(kinClient.connectionSetTeammatesAllowed, {
    reportFailure: false,
  });
  const canSetTeammates = useAtomValue(
    kinClient.connectionSetTeammatesAllowed.permissionAtom(environmentId),
  );
  const accept = useAtomCommand(kinClient.connectionAccept, { reportFailure: false });
  const refresh = useAtomCommand(kinClient.connectionRefresh, { reportFailure: false });
  const update = useAtomCommand(kinClient.connectionUpdate, { reportFailure: false });
  const canUpdate = useAtomValue(kinClient.connectionUpdate.permissionAtom(environmentId));
  const setReach = useAtomCommand(kinClient.connectionSetReach, { reportFailure: false });
  const setKey = useAtomCommand(kinClient.connectionSetKey, { reportFailure: false });
  const move = useAtomCommand(kinClient.mailboxMove, { reportFailure: false });
  const canMove = useAtomValue(kinClient.mailboxMove.permissionAtom(environmentId));
  const takes = kinTakesMailbox(useAtomValue(kinAccessAtom(connectionAtomRuntime, environmentId)));
  const [taking, setTaking] = useState(false);
  const save = useKinSettingsSave();
  const [place, setPlace] = useState<Place | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [looking, setLooking] = useState<KinToolRow | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  // Sign-in and Remove answer in their own words rather than through a command's result.
  const [aside, setAside] = useState<string | null>(null);
  const [earlierCalls, setEarlierCalls] = useState(0);

  const connection = detail?.connection ?? props.connection;
  const mail = kinIsMailConnection(connection);
  const status = kinConnectionStatus(connection, m);
  const tools = detail?.tools ?? [];
  const rows = mail ? kinMailToolOrder(kinToolRows(tools)) : kinToolRows(tools);
  // On a mail account the three choices above say what "suggested" would.
  const suggested = mail ? [] : kinSuggestedModes(rows);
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
    void signInAgain();
  });
  const askedOnMount = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens OAuth sign-in immediately when navigated here from Needs attention's "Sign in again" button
  useEffect(() => {
    if (!props.askSignIn || askedOnMount.current) return;
    askedOnMount.current = true;
    startSignInOnMount();
  }, [props.askSignIn]);
  const markTool = (row: KinToolRow, mode: KinConnectionToolMode) =>
    run("tools", `tool:${row.name}`, "change that tool", () =>
      setModes({ environmentId, input: { ...ref, modes: kinToolMark(row, mode) } }),
    );
  const markAudience = (row: KinToolRow, audience: KinConnectionToolAudience) =>
    run("tools", `audience:${row.name}`, "change who can use that tool", () =>
      setAudience({
        environmentId,
        input: { ...ref, tool: row.name, audience, digest: row.digest },
      }),
    );
  const markPermission = (permission: KinMailPermission, mode: KinConnectionToolMode) => {
    const modes = kinMailModes(tools, permission, mode);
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

  const toolRows = rows.map((row) => {
    const rawCopy = mail ? kinToolCopy(row) : { title: row.title, line: null };
    const copy = mail
      ? { title: m(rawCopy.title), line: rawCopy.line === null ? null : m(rawCopy.line) }
      : rawCopy;
    const description = mail ? copy.line : row.description;
    const holdCopy = kinToolHoldCopy(row);
    const reasonLine = holdCopy === null ? null : m(holdCopy);
    const ownerOnlyCopy = mail ? null : kinToolOwnerOnlyCopy(row, connection);
    const ownerOnlyLine = ownerOnlyCopy === null ? null : m(ownerOnlyCopy);
    const secondLine = row.change !== null ? m(COPY.changedDetail) : reasonLine;
    const openWebLine = row.openWeb ? m(COPY.openWeb) : null;
    const hasDetail =
      (description !== null && description !== "") ||
      secondLine !== null ||
      ownerOnlyLine !== null ||
      openWebLine !== null;
    const showAudience =
      !mail && row.audience !== null && canSetAudience && connection.teammatesAllowed !== false;
    const modeChoice = (
      <KinSettingsChoice
        label={showAudience ? `${copy.title}: ${m(COPY.modeLabel)}` : copy.title}
        value={row.mode}
        options={row.modes.map((mode) => ({
          value: mode,
          label: m(kinToolModeOptionLabel(mode, mail)),
        }))}
        disabled={save.busy !== null}
        onChange={(mode) => void markTool(row, mode)}
      />
    );
    return (
      <KinSettingsRow
        key={row.name}
        title={copy.title}
        wrap
        stack={mail ? false : showAudience ? "wide" : true}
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
            </span>
          ) : undefined
        }
        status={
          row.state === "changed" ? (
            <KinSettingsStatus tone="attention">{m(COPY.changedShort)}</KinSettingsStatus>
          ) : null
        }
        {...(row.change === null
          ? {
              control: showAudience ? (
                <div className="flex flex-wrap items-end gap-2">
                  {/* Each choice's name is in its aria-label already; this is its visible label. */}
                  <div className="flex flex-col gap-1">
                    <span aria-hidden className="text-xs text-muted-foreground">
                      {m(COPY.modeLabel)}
                    </span>
                    {modeChoice}
                  </div>
                  <div className="flex flex-col gap-1">
                    <span aria-hidden className="text-xs text-muted-foreground">
                      {m(COPY.audienceLabel)}
                    </span>
                    <KinSettingsChoice
                      label={`${copy.title}: ${m(COPY.audienceLabel)}`}
                      value={row.audience}
                      options={KIN_TOOL_AUDIENCES.map((audience) => ({
                        value: audience,
                        label: m(kinToolAudienceOptionLabel(audience)),
                      }))}
                      disabled={save.busy !== null}
                      onChange={(audience) => void markAudience(row, audience)}
                    />
                  </div>
                </div>
              ) : (
                modeChoice
              ),
            }
          : { onOpen: () => setLooking(row), openLabel: `${m(COPY.lookAt)}: ${copy.title}` })}
      />
    );
  });

  return (
    <KinSettingsPage
      purpose={
        connection.paused
          ? m(COPY.pausedDetail)
          : mail || connection.url === null
            ? undefined
            : connection.urlHost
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
        <KinSettingsSection>
          {notFine && !stopped ? (
            <KinSettingsRow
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
                        accept({ environmentId, input: kinAcceptAll(ref, connection, rows) }),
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
        </KinSettingsSection>
      ) : null}

      {mail ? (
        <div className={stopped ? "opacity-60" : undefined}>
          <KinSettingsSection
            title={m(MAIL.agentsMay)}
            description={stopped ? m(ACCOUNT.pausedUntil) : m(MAIL.accountDetail)}
            problem={problemAt("permissions")}
          >
            {detail === null ? (
              <KinSettingsLoading rows={3} />
            ) : (
              KIN_MAIL_PERMISSIONS.map((one) => {
                const value = kinMailAccountValue(tools, one.permission);
                if (value === null) return null;
                return (
                  <KinSettingsRow
                    key={one.permission}
                    wrap
                    title={m(one.title)}
                    detail={value === "mixed" ? m(MAIL.differsByTool) : undefined}
                    control={
                      <KinSettingsChoice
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
          </KinSettingsSection>
        </div>
      ) : null}

      {mail && props.onOpenRule !== undefined ? (
        <KinMailRulesBlock
          environmentId={environmentId}
          orgId={orgId}
          connectionId={connection.connectionId}
          mailboxes={kinRuleMailboxes([connection])}
          onOpen={props.onOpenRule}
        />
      ) : null}

      <KinSettingsSection title={MAIL.accountSection(mail, m)} problem={problemAt("account")}>
        <KinSettingsRow
          title={mail ? m(ACCOUNT.nameTitle) : m(MAIL.nameTitle)}
          detail={mail ? (kinAccountName(connection) ?? m(ACCOUNT.addName)) : connection.label}
          openLabel={COPY.renameTitle(mail, m)}
          onOpen={() => setEditing("rename")}
        />
        {connection.kind === "builtin" ? (
          <KinSettingsRow
            title={m(MAIL.noteTitle)}
            detail={connection.note ?? m(MAIL.noteNone)}
            openLabel={m(COPY.noteTitle)}
            onOpen={() => setEditing("note")}
          />
        ) : null}
        {(connection.sendAs ?? []).length === 0 ? null : (
          <KinSettingsRow
            title={m(MAIL.sendsFromTitle)}
            detail={(connection.sendAs ?? [])
              .map((one) => (one.name === null ? one.address : `${one.name} <${one.address}>`))
              .join(", ")}
          />
        )}
        {connection.auth === "key" ? (
          <KinSettingsRow
            title={m(COPY.keyLabel)}
            wrap
            detail={m(MAIL.keyDetail)}
            openLabel={m(COPY.replaceKeyTitle)}
            onOpen={() => setEditing("key")}
          />
        ) : null}
        {connection.auth === "oauth" && !signInNeeded ? (
          <KinSettingsRow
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
          <KinSettingsRow
            title={m(COPY.teammatesTitle)}
            wrap
            detail={m(COPY.teammatesDetail)}
            control={
              <Switch
                aria-label={m(COPY.teammatesTitle)}
                checked={connection.teammatesAllowed}
                disabled={save.busy !== null}
                onCheckedChange={(checked) =>
                  void run("account", "teammates", "change that", () =>
                    setTeammatesAllowed({
                      environmentId,
                      input: { ...ref, teammatesAllowed: checked },
                    }),
                  )
                }
              />
            }
          />
        ) : null}
        {connection.teammatesAllowed && connection.confidential !== undefined && canUpdate ? (
          <KinSettingsRow
            title={m(COPY.confidentialTitle)}
            wrap
            detail={m(COPY.confidentialDetail)}
            control={
              <Switch
                aria-label={m(COPY.confidentialTitle)}
                checked={connection.confidential}
                disabled={save.busy !== null}
                onCheckedChange={(confidential) =>
                  void run("account", "confidential", "change that", () =>
                    update({ environmentId, input: { ...ref, confidential } }),
                  )
                }
              />
            }
          />
        ) : null}
        <KinSettingsRow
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
      </KinSettingsSection>

      <KinSettingsSection
        {...(mail ? {} : { title: m(COPY.toolsTitle) })}
        problem={problemAt("tools")}
      >
        {mail ? (
          <KinSettingsRow
            title={m(MAIL.eachTool)}
            wrap
            detail={
              detail === null
                ? undefined
                : MAIL.eachToolDetail(rows.filter((row) => row.on).length, rows.length, m)
            }
            status={
              changed.length === 0 ? null : (
                <KinSettingsStatus tone="attention">{m(COPY.changedShort)}</KinSettingsStatus>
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
          <KinSettingsLoading rows={4} />
        ) : rows.length === 0 ? (
          <KinSettingsEmpty>{m(COPY.noTools)}</KinSettingsEmpty>
        ) : (
          <>
            {suggested.length > 0 ? (
              <KinSettingsRow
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
            <KinSettingsRow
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
      </KinSettingsSection>

      {ownerLevel ? (
        <KinSettingsSection title={m(COPY.callsTitle)}>
          <CallsPage
            environmentId={environmentId}
            input={ref}
            before={null}
            earlier={earlierCalls}
            onEarlier={() => setEarlierCalls(earlierCalls + 1)}
            nowMs={nowMs}
            rows={rows}
          />
        </KinSettingsSection>
      ) : null}

      <KinSettingsSection title={m(MAIL.pauseOrRemove)} problem={problemAt("end")}>
        <KinSettingsRow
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
          <KinSettingsRow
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
        <KinSettingsRow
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
      </KinSettingsSection>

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
      {looking === null ? null : (
        <ToolChangeDialog
          row={looking}
          title={mail ? m(kinToolCopy(looking).title) : looking.title}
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
      <KinConfirm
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
      <KinConfirm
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
            else setAside(kinFailureText(done, m(MINE.moving), undefined, m));
          });
        }}
        onClose={() => setTaking(false)}
      />
    </KinSettingsPage>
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
    <KinSettingsFormDialog
      title={
        rename
          ? COPY.renameTitle(props.mail, m)
          : note
            ? m(COPY.noteTitle)
            : m(COPY.replaceKeyTitle)
      }
      description={rename ? undefined : note ? m(COPY.noteHint) : m(COPY.replaceKeyDetail)}
      submitLabel={rename || note ? KIN_SETTINGS_COPY.save : m(COPY.replaceKey)}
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
      <KinSettingsField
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
      </KinSettingsField>
    </KinSettingsFormDialog>
  );
}

/** A tool the service changed: what it said before and now, then Allow the new version. */
function ToolChangeDialog(props: {
  readonly row: KinToolRow;
  readonly title: string;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onAccept: () => Promise<void>;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const change = props.row.change;
  return (
    <KinSettingsFormDialog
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
    </KinSettingsFormDialog>
  );
}

/**
 * One page of recent use, then the next one chained off this page's own `next`: a refresh that
 * shifts page one moves every later page with it, so nothing falls between two pages.
 */
function CallsPage(props: {
  readonly environmentId: EnvironmentId;
  readonly input: KinConnectionCallsInput;
  readonly before: string | null;
  /** How many pages past this one are open. */
  readonly earlier: number;
  readonly onEarlier: () => void;
  readonly nowMs: number;
  readonly rows: ReadonlyArray<KinToolRow>;
}) {
  const m = useMessages();
  const result = useAtomValue(
    kinClient.connectionCalls({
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
      <KinSettingsEmpty>{m(MAIL.callsFailed)}</KinSettingsEmpty>
    ) : (
      <KinSettingsLoading rows={2} />
    );
  if (calls.calls.length === 0 && props.before === null)
    return <KinSettingsEmpty>{m(COPY.noCalls)}</KinSettingsEmpty>;
  return (
    <>
      {calls.calls.map((call) => {
        const line = kinUseRow(call, new Date(props.nowMs), props.rows, m);
        return <KinSettingsRow key={line.key} title={line.title} detail={line.detail} />;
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
