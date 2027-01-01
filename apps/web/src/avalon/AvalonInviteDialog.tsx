import { useAtomValue } from "@effect/atom-react";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import {
  AVALON_PERSONAL_PLAN_ADVICE,
  avalonOnPersonalPlan,
} from "@t3tools/client-runtime/avalon/avalonPlanAdvice";
import {
  AVALON_NEW_TEAMMATE_SEES,
  AVALON_PLACE_SWITCHES,
  AVALON_TEAM_COPY,
  AVALON_TEAM_GROUPS as GROUPS,
  AVALON_INVITE_PHONE_NOTE,
  AVALON_INVITE_PUBLIC_HTTP_NOTE,
  AVALON_INVITE_QR_COPY,
  AVALON_TEAMMATE_NAME_MAX,
  AVALON_TEAM_ADD_COPY,
  avalonInviteLinkCopy,
  avalonInviteLiveState,
  avalonInvitePerson,
  avalonInviteSharePayload,
  avalonInviteTargetJoined,
  avalonInviteTyped,
  avalonRemovedNamesake,
  avalonShareLink,
  avalonTeammateNameCheck,
  avalonTeammateNameMatch,
  type AvalonInviteLiveState,
  type AvalonMadeInvite,
  type AvalonTeamActions,
  type AvalonTeamEdits,
  type AvalonTeamList,
} from "@t3tools/client-runtime/avalon/avalonTeam";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonInviteId, AvalonPersonPlaceSwitches } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useRouter } from "@tanstack/react-router";
import { CheckIcon, ChevronDownIcon, CopyIcon, ShareIcon } from "lucide-react";
import { useMessages } from "gt-react";
import { useId, useState, type ReactNode } from "react";

import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { QRCodeSvg } from "../components/ui/qr-code";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { avalonClient } from "./avalonClient";
import { openAvalonAiAccounts } from "./avalonSettingsAddress";
import { EnginePersonSpaces } from "./engine/EnginePersonSpaces";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonOwnerLevel, useAvalonPublicUrl } from "./useAvalonOwnerLevel";
import { useAvalonHeldConnection, useAvalonShownOnce } from "./useAvalonShownOnce";

/** What the dialog is showing: the name form, or a link the host just made. */
export type AvalonInviteDialogState =
  | { readonly stage: "name" }
  | { readonly stage: "link"; readonly invite: AvalonMadeInvite };

/**
 * Adds a teammate by name, then shows their link once. The link lives in the Team page's state
 * only, so closing the dialog is the last anyone sees of it, and asks unless the link was taken.
 */
export function AvalonInviteDialog(props: {
  readonly state: AvalonInviteDialogState;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly actions: AvalonTeamActions;
  readonly list: AvalonTeamList;
  readonly edits: AvalonTeamEdits;
  readonly workspaceName?: string | null | undefined;
  readonly inviterName?: string | null | undefined;
  readonly onMade: (invite: AvalonMadeInvite) => void;
  readonly onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState(false);
  const form = useAvalonFormDiscard(typed, props.onClose);
  const made = props.state.stage === "link" ? props.state.invite : null;
  const liveState = useInviteLiveState(made, props.list, props.edits);
  const connection = useAvalonHeldConnection(props.environmentId);
  const once = useAvalonShownOnce({
    what: "invite",
    id: made?.inviteId ?? null,
    receipt:
      made?.unseenUntil === undefined
        ? null
        : {
            environmentId: props.environmentId,
            input: { orgId: props.orgId, what: { _tag: "invite", inviteId: made.inviteId } },
          },
    // With no address to build the link from, nobody has seen it: nothing to ask or say about it.
    over: liveState !== "waiting" || connection === null,
    onClose: props.onClose,
  });
  const { close } = made === null ? form : once;
  const { history } = useRouter();
  const toAiAccounts = useAvalonFormDiscard(typed, () => {
    props.onClose();
    openAvalonAiAccounts(history);
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className="max-w-lg">
        {props.state.stage === "name" ? (
          <NameForm
            environmentId={props.environmentId}
            orgId={props.orgId}
            busy={busy}
            setBusy={setBusy}
            actions={props.actions}
            list={props.list}
            onMade={props.onMade}
            onTyped={setTyped}
            onClose={close}
            onAiAccounts={toAiAccounts.close}
          />
        ) : (
          <InviteLink
            key={props.state.invite.inviteId}
            invite={props.state.invite}
            environmentId={props.environmentId}
            orgId={props.orgId}
            list={props.list}
            liveState={liveState}
            connection={connection}
            notice={once.notice}
            workspaceName={props.workspaceName}
            inviterName={props.inviterName}
            onTaken={once.take}
            onClose={close}
          />
        )}
        {form.ask}
        {once.ask}
        {toAiAccounts.ask}
      </DialogPopup>
    </Dialog>
  );
}

/** Advice only: adding a teammate works the same with or without it. */
function PersonalPlanAdvice(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly disabled: boolean;
  readonly onAiAccounts: () => void;
}) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const defaults = useAtomValue(avalonClient.agentDefaults({ environmentId, input: { orgId } }));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const mayOpen = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  if (!avalonOnPersonalPlan(defaults, providers)) return null;
  return (
    <Alert variant="info" role="note">
      <AlertDescription>{m(AVALON_PERSONAL_PLAN_ADVICE)}</AlertDescription>
      {mayOpen ? (
        <AlertAction>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={props.disabled}
            onClick={props.onAiAccounts}
          >
            {m(AVALON_GUIDE_COPY.aiAccounts)}
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  );
}

function NameForm(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
  readonly actions: AvalonTeamActions;
  readonly list: AvalonTeamList;
  readonly onMade: (invite: AvalonMadeInvite) => void;
  /** Whether what is typed would be lost on closing (`avalonInviteTyped`), told as it changes. */
  readonly onTyped: (typed: boolean) => void;
  readonly onClose: () => void;
  readonly onAiAccounts: () => void;
}) {
  const m = useMessages();
  const { busy } = props;
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // The host's offer to bring back a removed person by this name, and who that is.
  const [offer, setOffer] = useState<{
    readonly text: string;
    readonly person: ReturnType<typeof avalonRemovedNamesake>;
  } | null>(null);
  const [sees, setSees] = useState<AvalonPersonPlaceSwitches>(AVALON_NEW_TEAMMATE_SEES);
  // What they see starts at the usual and waits behind More, so adding someone is one field.
  const [more, setMore] = useState(false);
  const mayChooseSees = useAtomValue(
    avalonClient.personSetPlaces.permissionAtom(props.environmentId),
  );
  const nameId = useId();
  const checked = avalonTeammateNameCheck(name);
  const match = avalonTeammateNameMatch(props.list, name);

  const make = async (
    person: NonNullable<ReturnType<typeof avalonRemovedNamesake>> | null,
    newPerson?: true,
  ) => {
    if (!checked.ok || busy) return;
    props.setBusy(true);
    setProblem(null);
    setOffer(null);
    const made = await props.actions.makeLink({
      displayName: person?.displayName ?? checked.name,
      personId: person?.personId ?? null,
      ...(newPerson === true ? { newPerson } : {}),
      // Someone coming back gets back what they had; only owners choose what someone new sees.
      ...(person === null && mayChooseSees ? { sees } : {}),
      replaces:
        person === null
          ? null
          : (props.list.invites.find((held) => held.personId === person.personId)?.inviteId ??
            null),
    });
    props.setBusy(false);
    if (made.ok) props.onMade(made.invite);
    else if (made.bringBack === true)
      setOffer({
        text: made.problem,
        person: mayChooseSees ? avalonRemovedNamesake(props.list, checked.name) : null,
      });
    else setProblem(made.problem);
  };
  const save = () => make(null);

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>{AVALON_TEAM_ADD_COPY.title}</DialogTitle>
        <DialogDescription>{AVALON_TEAM_ADD_COPY.detail}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={nameId}>{AVALON_TEAM_ADD_COPY.nameLabel}</Label>
            <Input
              id={nameId}
              value={name}
              maxLength={AVALON_TEAMMATE_NAME_MAX}
              autoComplete="off"
              autoFocus
              onChange={(event) => {
                setName(event.target.value);
                props.onTyped(avalonInviteTyped({ name: event.target.value, sees }));
              }}
            />
          </div>
          {match === null ? null : (
            <Alert variant="warning">
              <AlertDescription>{match}</AlertDescription>
            </Alert>
          )}
          {!mayChooseSees || more ? null : (
            <button
              type="button"
              aria-expanded={false}
              onClick={() => setMore(true)}
              className="-mx-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
            >
              <span className="shrink-0 text-foreground">{GROUPS.more}</span>
              <span className="min-w-0 truncate text-muted-foreground">
                {GROUPS.seesDefault(sees)}
              </span>
              <ChevronDownIcon
                aria-hidden
                className="ms-auto size-4 shrink-0 text-muted-foreground"
              />
            </button>
          )}
          {!mayChooseSees || !more ? null : (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-sm font-medium text-foreground">
                {AVALON_TEAM_COPY.canSee}
              </legend>
              {AVALON_PLACE_SWITCHES.map((entry) => {
                const id = `${nameId}-${entry.place}`;
                return (
                  <div key={entry.place} className="flex items-start justify-between gap-3">
                    <label htmlFor={id} className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm text-foreground">{m(entry.label)}</span>
                      <span className="text-xs text-muted-foreground">{m(entry.detail)}</span>
                    </label>
                    <Switch
                      id={id}
                      checked={sees[entry.place]}
                      disabled={busy}
                      onCheckedChange={(on) => {
                        const next = { ...sees, [entry.place]: on };
                        setSees(next);
                        props.onTyped(avalonInviteTyped({ name, sees: next }));
                      }}
                    />
                  </div>
                );
              })}
              <p className="text-xs text-muted-foreground">{AVALON_TEAM_ADD_COPY.seesFooter}</p>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="self-start"
                aria-expanded
                onClick={() => setMore(false)}
              >
                {GROUPS.less}
              </Button>
            </fieldset>
          )}
          <PersonalPlanAdvice
            environmentId={props.environmentId}
            orgId={props.orgId}
            disabled={busy}
            onAiAccounts={props.onAiAccounts}
          />
          {problem === null ? null : (
            <Alert variant="error">
              <AlertDescription>{m(problem)}</AlertDescription>
            </Alert>
          )}
          {offer === null ? null : (
            <Alert>
              <AlertDescription>
                {offer.text}
                {offer.person === null ? null : (
                  <Button
                    type="button"
                    size="sm"
                    className="self-start"
                    disabled={busy}
                    onClick={() => void make(offer.person)}
                  >
                    Bring back {offer.person.displayName}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="self-start"
                  disabled={busy}
                  onClick={() => void make(null, true)}
                >
                  {AVALON_TEAM_ADD_COPY.someoneElse}
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!checked.ok || busy} aria-busy={busy}>
          {AVALON_TEAM_ADD_COPY.submit}
        </Button>
      </DialogFooter>
    </form>
  );
}

const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

/** Whether a made link still waits for its person; "waiting" while there is none. */
function useInviteLiveState(
  invite: AvalonMadeInvite | null,
  list: AvalonTeamList,
  edits: AvalonTeamEdits,
): AvalonInviteLiveState {
  const nowMs = useNowMinuteMs();
  // What was so when this link came up: whether its person was on the team already.
  const [start, setStart] = useState<{ id: AvalonInviteId; joined: boolean } | null>(null);
  const [seenInviteId, setSeenInviteId] = useState<AvalonInviteId | null>(null);
  if (invite === null) return "waiting";
  if (start?.id !== invite.inviteId)
    setStart({ id: invite.inviteId, joined: avalonInviteTargetJoined(invite, list) });
  const inList = list.invites.some((held) => held.inviteId === invite.inviteId);
  if (inList && seenInviteId !== invite.inviteId) setSeenInviteId(invite.inviteId);
  return avalonInviteLiveState({
    invite,
    list,
    edits,
    seen: inList || seenInviteId === invite.inviteId,
    targetWasJoined:
      start?.id === invite.inviteId ? start.joined : avalonInviteTargetJoined(invite, list),
    nowMs,
  });
}

function InviteLink(props: {
  readonly invite: AvalonMadeInvite;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly list: AvalonTeamList;
  readonly liveState: AvalonInviteLiveState;
  /** Where the link leads; null when the connection dropped before the link could be shown. */
  readonly connection: ReturnType<typeof useAvalonHeldConnection>;
  /** What to know when the connection dropped while the link is on screen. */
  readonly notice: ReactNode;
  readonly workspaceName?: string | null | undefined;
  readonly inviterName?: string | null | undefined;
  /** The link was copied or shared. */
  readonly onTaken: () => void;
  readonly onClose: () => void;
}) {
  const { invite, liveState, connection } = props;
  const m = useMessages();
  const publicUrl = useAvalonPublicUrl(props.environmentId);
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const person = avalonInvitePerson(invite, props.list);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget("invite link"),
    onCopy: props.onTaken,
  });
  const linkId = useId();
  const copy = avalonInviteLinkCopy(invite);
  // The connection can drop while the dialog is up; the link was made, so say how to get another.
  const shared =
    connection === null
      ? null
      : avalonShareLink({ publicUrl, httpBaseUrl: connection.httpBaseUrl }, invite.secret);
  const link = shared?.link ?? null;
  const sharePayload =
    link === null
      ? null
      : avalonInviteSharePayload(
          {
            link,
            displayName: invite.displayName,
            workspaceName: invite.companyName ?? props.workspaceName,
            inviterName: props.inviterName,
          },
          m,
        );
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {liveState === "joined"
            ? AVALON_INVITE_QR_COPY.joinedTitle(invite.displayName, m)
            : liveState === "expired" || liveState === "used"
              ? m(AVALON_INVITE_QR_COPY.expiredTitle)
              : copy.title}
        </DialogTitle>
        {liveState === "waiting" ? <DialogDescription>{copy.detail}</DialogDescription> : null}
      </DialogHeader>
      <DialogPanel>
        {liveState === "joined" ? (
          <div className="flex flex-col gap-5">
            <Alert variant="success">
              <AlertDescription>
                {AVALON_INVITE_QR_COPY.joinedDetail(invite.displayName, m)}
              </AlertDescription>
            </Alert>
            {person === undefined || !ownerLevel ? null : (
              <EnginePersonSpaces
                target={{ environmentId: props.environmentId, orgId: props.orgId }}
                person={person.personId}
                name={person.displayName}
              />
            )}
          </div>
        ) : liveState === "expired" ? (
          <Alert variant="warning">
            <AlertDescription>{m(AVALON_INVITE_QR_COPY.expiredDetail)}</AlertDescription>
          </Alert>
        ) : liveState === "used" ? (
          <Alert variant="info">
            <AlertDescription>{m(AVALON_INVITE_QR_COPY.usedDetail)}</AlertDescription>
          </Alert>
        ) : link === null || shared === null || sharePayload === null ? (
          <Alert variant="error">
            <AlertDescription>
              {AVALON_TEAM_ADD_COPY.linkDropped(invite.displayName)}
            </AlertDescription>
          </Alert>
        ) : (
          <div className="flex flex-col gap-3">
            {props.notice}
            {shared.scannable ? (
              <div className="flex items-center gap-4">
                <div className="shrink-0 rounded-lg bg-white p-1.5">
                  <QRCodeSvg
                    value={link}
                    size={144}
                    level="M"
                    marginSize={2}
                    title={AVALON_INVITE_QR_COPY.qrTitle(invite.displayName, m)}
                  />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <p className="text-sm text-foreground">{m(AVALON_INVITE_QR_COPY.scan)}</p>
                  <p className="text-xs text-muted-foreground">
                    {m(AVALON_INVITE_QR_COPY.waiting)}
                  </p>
                </div>
              </div>
            ) : null}
            {shared.note === null ? null : (
              <Alert variant="warning">
                <AlertDescription>{m(shared.note)}</AlertDescription>
              </Alert>
            )}
            <Label htmlFor={linkId} className="sr-only">
              {AVALON_TEAM_COPY.inviteLinkFor(invite.displayName)}
            </Label>
            <Textarea
              id={linkId}
              readOnly
              rows={3}
              value={link}
              onFocus={(event) => event.currentTarget.select()}
              onClick={(event) => event.currentTarget.select()}
              onCopy={props.onTaken}
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => copyToClipboard(link)}>
                {isCopied ? <CheckIcon /> : <CopyIcon />}
                {isCopied ? "Copied" : "Copy link"}
              </Button>
              {canShare ? (
                <Button
                  variant="outline"
                  // Dismissing the share sheet rejects; there is nothing to report.
                  onClick={() =>
                    void navigator
                      .share({
                        title: sharePayload.title,
                        text: sharePayload.text,
                        url: sharePayload.url,
                      })
                      .then(props.onTaken, () => undefined)
                  }
                >
                  <ShareIcon />
                  Share…
                </Button>
              ) : null}
            </div>
            {shared.note === AVALON_INVITE_PUBLIC_HTTP_NOTE ? null : (
              <p className="text-xs text-muted-foreground">{AVALON_INVITE_PHONE_NOTE}</p>
            )}
          </div>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={props.onClose}>
          Done
        </Button>
      </DialogFooter>
    </>
  );
}
