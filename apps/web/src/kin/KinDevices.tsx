import { useAtomValue } from "@effect/atom-react";
import {
  KIN_DEVICE_BACK_IN,
  KIN_DEVICES_COPY,
  KIN_OWNER_DEVICE_COPY,
  kinActiveDevices,
  kinBlockedDevices,
  kinDeviceJustLinked,
  kinDeviceLabel,
  kinDeviceLine,
  kinDeviceLinkLeft,
  kinDeviceLinkProblem,
  kinDeviceRemovable,
  kinLetBackInTitle,
  kinLinkLifetimeMinutes,
  kinOwnerDeviceJustPaired,
  kinOwnerMayLink,
  kinOwnerPairLink,
  kinOwnerSignOutCopy,
  kinOwnerSignOutDetail,
  kinRemoveDeviceCopy,
  kinRemoveDeviceProblem,
} from "@t3tools/client-runtime/kin/kinDevices";
import { deadlineStore } from "@t3tools/client-runtime/clock";
import { kinFailure, kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinNowMs } from "@t3tools/client-runtime/kin/kinNow";
import { kinShareLink } from "@t3tools/client-runtime/kin/kinTeam";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessWriteScope,
  AuthStandardClientScopes,
  type EnvironmentId,
  type KinOrgId,
  type KinPersonDevice,
  type KinPersonId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { CheckIcon, CopyIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useGT, useMessages } from "gt-react";
import { useState, useSyncExternalStore } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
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
import { QRCodeSvg } from "../components/ui/qr-code";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { authEnvironment } from "../state/auth";
import { useManagedPolicy } from "../state/managedPolicy";
import {
  useEnvironmentScope,
  useEnvironmentSessionState,
  usePreparedConnection,
} from "../state/session";
import { useKinPublicUrl } from "./useKinOwnerLevel";
import { useAtomCommand } from "../state/use-atom-command";
import { KinConfirm } from "./KinConfirm";
import { kinClient } from "./kinClient";
import {
  KinSettingsEmpty,
  KinSettingsLoadFailed,
  KinSettingsLoading,
  KinSettingsRow,
  KinSettingsSection,
} from "./settings/KinSettingsLayout";
import { useNowMinuteMs } from "./useKinClock";

interface KinDevicesTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
}

/** A link on screen: a teammate's join link, or the owner's pairing link. */
interface KinDeviceLinkMade {
  readonly linkId: string;
  readonly secret: string;
  readonly expiresAt: string;
  /** The owner's link: how long it lives, and the devices already signed in when it was made. */
  readonly owner?: { readonly lifetimeMinutes: number; readonly known: ReadonlySet<string> };
}

const devicesAtom = ({ environmentId, orgId, personId }: KinDevicesTarget) =>
  kinClient.devices({ environmentId, input: { orgId, personId } });

const refreshDevices = (target: KinDevicesTarget) =>
  executeAtomQuery(appAtomRegistry, devicesAtom(target), {
    refresh: true,
    reportFailure: false,
  });

/** The person's devices signed in now, or null while the first read is out. */
function useActiveDevices(target: KinDevicesTarget) {
  const m = useMessages();
  const result = useAtomValue(devicesAtom(target));
  const nowMs = useNowMinuteMs();
  const held = Option.getOrNull(AsyncResult.value(result));
  return {
    devices: held === null ? null : kinActiveDevices(held.devices, nowMs),
    failure:
      held === null && AsyncResult.isFailure(result)
        ? kinFailure(
            squashAtomCommandFailure(result),
            `${m(KIN_DEVICES_COPY.loadFailed)}.`,
            undefined,
            m,
          )
        : null,
    now: new Date(nowMs),
  };
}

/**
 * The signed-in person's own devices and the way to link one more. The owner's devices are this
 * computer's pairings: only a session that may manage access removes them.
 */
export function KinMyDevices(props: KinDevicesTarget & { readonly owner?: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const owner = props.owner === true;
  const { devices } = useActiveDevices(props);
  const link = useAtomCommand(kinClient.deviceLink, { reportFailure: false });
  // The owner's devices pair with the host, so their link is the one Sharing & access makes.
  const pair = useAtomCommand(authEnvironment.createPairingCredential, { reportFailure: false });
  const managesAccess = useEnvironmentScope(props.environmentId, AuthAccessWriteScope);
  const readOnly = owner && !managesAccess;
  const session = useEnvironmentSessionState(props.environmentId).data;
  const policy = useManagedPolicy(props.environmentId);
  const mayLink = !owner || kinOwnerMayLink(session, policy);
  const removal = useDeviceRemoval(props, true, owner);
  const letting = useLetBackIn(props);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The link on screen; dropped when the dialog closes.
  const [made, setMade] = useState<KinDeviceLinkMade | null>(null);
  // A device that joined with it: its join refreshes "people", which reads this list again.
  const joined =
    made === null || devices === null
      ? null
      : made.owner === undefined
        ? kinDeviceJustLinked(devices, made.linkId)
        : kinOwnerDeviceJustPaired(devices, made.owner.known);
  const makeLink = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    if (owner) {
      const result = await pair({
        environmentId: props.environmentId,
        input: { scopes: AuthStandardClientScopes },
      });
      setBusy(false);
      if (AsyncResult.isSuccess(result)) {
        const expiresAt = DateTime.formatIso(result.value.expiresAt);
        setMade({
          linkId: result.value.id,
          secret: result.value.credential,
          expiresAt,
          owner: {
            lifetimeMinutes: kinLinkLifetimeMinutes(expiresAt, kinNowMs()),
            known: new Set((devices ?? []).map((device) => device.sessionId)),
          },
        });
      } else setProblem(kinDeviceLinkProblem(squashAtomCommandFailure(result)));
      return;
    }
    const result = await link({
      environmentId: props.environmentId,
      input: { orgId: props.orgId },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result)) setMade(result.value);
    else setProblem(kinDeviceLinkProblem(squashAtomCommandFailure(result)));
  };
  return (
    <KinSettingsSection
      title={m(KIN_DEVICES_COPY.title)}
      {...(readOnly
        ? {
            description: gt`To remove one, use Sharing & access in Settings on a device that can manage access.`,
          }
        : {})}
      {...(readOnly || !mayLink
        ? {}
        : {
            action: (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void makeLink()}
              >
                <PlusIcon />
                {KIN_DEVICES_COPY.link}
              </Button>
            ),
          })}
      problem={(made === null ? problem : null) ?? removal.problem}
    >
      <KinDeviceRows
        {...props}
        removal={removal}
        readOnly={readOnly}
        empty={KIN_DEVICES_COPY.empty}
      />
      {/* A teammate can't let their own device back in; the owner's kept-out ones are here. */}
      {owner ? <KinBlockedDeviceRows letting={letting} /> : null}
      {removal.confirm}
      {made === null ? null : (
        <KinLinkDeviceDialog
          made={made}
          owner={owner}
          joined={joined === null ? null : kinDeviceLabel(joined)}
          environmentId={props.environmentId}
          busy={busy}
          problem={problem}
          onRenew={() => void makeLink()}
          onClose={() => {
            setMade(null);
            void refreshDevices(props);
          }}
        />
      )}
    </KinSettingsSection>
  );
}

/** A teammate's devices on their page in Team, each with Remove. */
export function KinTeammateDevices(props: KinDevicesTarget) {
  const removal = useDeviceRemoval(props, false, false);
  const letting = useLetBackIn(props);
  return (
    <KinSettingsSection title={KIN_DEVICES_COPY.theirTitle} problem={removal.problem}>
      <KinDeviceRows
        {...props}
        removal={removal}
        readOnly={false}
        empty={KIN_DEVICES_COPY.theirEmpty}
      />
      <KinBlockedDeviceRows letting={letting} />
      {removal.confirm}
    </KinSettingsSection>
  );
}

/**
 * One row per device. A device has nothing to open, so Remove is the row's one quiet control,
 * and it asks first.
 */
function KinDeviceRows(
  props: KinDevicesTarget & {
    readonly removal: ReturnType<typeof useDeviceRemoval>;
    readonly readOnly: boolean;
    readonly empty: string;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const { removal } = props;
  if (removal.shown === null)
    return removal.failure === null ? (
      <KinSettingsLoading rows={2} />
    ) : removal.failure.kind === "refused" ? (
      <KinSettingsEmpty>
        <span role="alert">{removal.failure.text}</span>
      </KinSettingsEmpty>
    ) : (
      <KinSettingsLoadFailed onRetry={() => void refreshDevices(props)}>
        {m(KIN_DEVICES_COPY.loadFailed)}
      </KinSettingsLoadFailed>
    );
  if (removal.shown.length === 0) return <KinSettingsEmpty>{props.empty}</KinSettingsEmpty>;
  return removal.shown.map((device) => (
    <KinSettingsRow
      key={device.sessionId}
      wrap
      title={kinDeviceLabel(device)}
      detail={
        device.current === true
          ? `${gt`This browser`} · ${kinDeviceLine(device, removal.now, m)}`
          : kinDeviceLine(device, removal.now, m)
      }
      control={
        !props.readOnly && device.current !== true && kinDeviceRemovable(device) ? (
          <button
            type="button"
            className="inline-flex size-6 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-label={`${KIN_DEVICES_COPY.remove} ${kinDeviceLabel(device)}`}
            onClick={() => removal.ask(device)}
          >
            <MinusIcon aria-hidden="true" className="size-3.5" />
          </button>
        ) : null
      }
    />
  ));
}

/**
 * The owner's Sign out of this browser, last in Profile where a teammate has Leave. It asks
 * first, saying whether their other devices stay signed in or, on the last one, how they get back in.
 * The host lets the owner sign a session out only from one that manages access.
 */
export function KinOwnerSignOut(
  props: KinDevicesTarget & { readonly onSignOut: () => Promise<boolean> },
) {
  const m = useMessages();
  const managesAccess = useEnvironmentScope(props.environmentId, AuthAccessWriteScope);
  const listed = useAtomValue(devicesAtom(props));
  const code = useAtomValue(
    kinClient.recoveryCode({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const nowMs = useNowMinuteMs();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!managesAccess) return null;
  const copy = kinOwnerSignOutCopy("browser", m);
  const signOut = async () => {
    setBusy(true);
    setFailed(false);
    if (await props.onSignOut()) return;
    setBusy(false);
    setFailed(true);
  };
  return (
    <KinSettingsSection problem={failed ? m(KIN_OWNER_DEVICE_COPY.signOutFailed) : null}>
      <KinSettingsRow
        title={copy.button}
        wrap
        detail={m(KIN_OWNER_DEVICE_COPY.signOutRow)}
        control={
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={busy}
            aria-busy={busy}
            onClick={() => setAsking(true)}
          >
            {m(KIN_OWNER_DEVICE_COPY.signOutAction)}
          </Button>
        }
      />
      <KinConfirm
        ask={
          asking
            ? {
                title: copy.title,
                detail: kinOwnerSignOutDetail(
                  {
                    devices: Option.getOrNull(AsyncResult.value(listed))?.devices ?? null,
                    recoveryCode: Option.getOrNull(AsyncResult.value(code))?.code ?? null,
                    nowMs,
                  },
                  m,
                ),
                action: m(KIN_OWNER_DEVICE_COPY.signOutAction),
                destructive: true,
              }
            : null
        }
        onConfirm={() => void signOut()}
        onClose={() => setAsking(false)}
      />
    </KinSettingsSection>
  );
}

/**
 * Devices signed out on purpose and kept out, and Let back in for whoever may: the owner, from a
 * session that manages access. It only lifts the block; the device still has to pair.
 */
function useLetBackIn(props: KinDevicesTarget) {
  const m = useMessages();
  const result = useAtomValue(devicesAtom(props));
  const held = Option.getOrNull(AsyncResult.value(result));
  const may = useAtomValue(kinClient.deviceLetBackIn.permissionAtom(props.environmentId));
  const letBackIn = useAtomCommand(kinClient.deviceLetBackIn, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<KinPersonDevice | null>(null);
  const [said, setSaid] = useState<{ readonly text: string; readonly failed: boolean } | null>(
    null,
  );
  const letIn = async (device: KinPersonDevice) => {
    setBusy(true);
    setSaid(null);
    const result = await letBackIn({
      environmentId: props.environmentId,
      input: {
        orgId: props.orgId,
        personId: props.personId,
        sessionId: device.sessionId,
        ...(device.keptOutSince === undefined ? {} : { keptOutSince: device.keptOutSince }),
      },
    });
    setBusy(false);
    setSaid(
      AsyncResult.isSuccess(result)
        ? {
            text: m(
              result.value.letBackIn ? KIN_DEVICE_BACK_IN.done : KIN_DEVICE_BACK_IN.notKeptOut,
            ),
            failed: false,
          }
        : {
            text: kinFailureText(
              squashAtomCommandFailure(result),
              m(KIN_DEVICE_BACK_IN.failed),
              undefined,
              m,
            ),
            failed: true,
          },
    );
    await refreshDevices(props);
  };
  return {
    blocked: held === null ? [] : kinBlockedDevices(held.devices),
    failure:
      held === null && AsyncResult.isFailure(result)
        ? kinFailure(
            squashAtomCommandFailure(result),
            `${m(KIN_DEVICES_COPY.loadFailed)}.`,
            undefined,
            m,
          )
        : null,
    may,
    busy,
    said,
    ask: setAsked,
    confirm: (
      <KinConfirm
        ask={
          asked === null
            ? null
            : {
                title: kinLetBackInTitle(asked, m),
                detail: m(KIN_DEVICE_BACK_IN.confirm),
                action: m(KIN_DEVICE_BACK_IN.action),
              }
        }
        onConfirm={() => {
          if (asked !== null) void letIn(asked);
        }}
        onClose={() => setAsked(null)}
      />
    ),
  };
}

function KinBlockedDeviceRows(props: { readonly letting: ReturnType<typeof useLetBackIn> }) {
  const m = useMessages();
  const { blocked, may, busy, said, ask, confirm } = props.letting;
  return (
    <>
      {blocked.map((device) => (
        <KinSettingsRow
          key={device.sessionId}
          wrap
          title={kinDeviceLabel(device)}
          detail={
            may
              ? `${m(KIN_DEVICE_BACK_IN.detail)} ${m(KIN_DEVICE_BACK_IN.connect)}`
              : m(KIN_DEVICE_BACK_IN.readOnly)
          }
          control={
            may ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                aria-label={`${m(KIN_DEVICE_BACK_IN.action)} ${kinDeviceLabel(device)}`}
                onClick={() => ask(device)}
              >
                {m(KIN_DEVICE_BACK_IN.action)}
              </Button>
            ) : null
          }
        />
      ))}
      {said === null ? null : (
        <Alert variant={said.failed ? "error" : "info"}>
          <AlertDescription>{said.text}</AlertDescription>
        </Alert>
      )}
      {confirm}
    </>
  );
}

/** Removing one of `mine`'s or a teammate's devices: asks first, then signs it out. */
function useDeviceRemoval(target: KinDevicesTarget, mine: boolean, owner: boolean) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId, personId } = target;
  const { devices, failure, now } = useActiveDevices(target);
  const remove = useAtomCommand(kinClient.deviceRemove, { reportFailure: false });
  const [asked, setAsked] = useState<KinPersonDevice | null>(null);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const copy = asked === null ? null : kinRemoveDeviceCopy(asked, mine, m);

  const removeDevice = async (device: KinPersonDevice) => {
    setProblem(null);
    setRemoving((held) => new Set(held).add(device.sessionId));
    const result = await remove({
      environmentId,
      input: { orgId, personId, sessionId: device.sessionId },
    });
    // This browser's own session just ended: a full load shows the signed-out screen.
    if (AsyncResult.isSuccess(result) && device.current === true) {
      window.location.reload();
      return;
    }
    if (!AsyncResult.isSuccess(result))
      setProblem(
        owner
          ? kinFailureText(
              squashAtomCommandFailure(result),
              gt`Couldn't remove that device.`,
              {
                refused: gt`This device isn't allowed to remove your devices. Use one that can manage access.`,
              },
              m,
            )
          : kinRemoveDeviceProblem(squashAtomCommandFailure(result)),
      );
    await refreshDevices(target);
    setRemoving((held) => {
      const next = new Set(held);
      next.delete(device.sessionId);
      return next;
    });
  };

  return {
    shown: devices?.filter((device) => !removing.has(device.sessionId)) ?? null,
    failure,
    now,
    problem,
    ask: setAsked,
    confirm: (
      <KinConfirm
        ask={
          copy === null
            ? null
            : { title: copy.title, detail: copy.detail, action: gt`Remove`, destructive: true }
        }
        onConfirm={() => {
          if (asked !== null) void removeDevice(asked);
        }}
        onClose={() => setAsked(null)}
      />
    ),
  };
}

function CopyButton(props: {
  readonly text: string;
  readonly label: string;
  readonly what: string;
}) {
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget(props.what),
  });
  return (
    <Button size="sm" variant="outline" onClick={() => copyToClipboard(props.text)}>
      {isCopied ? <CheckIcon /> : <CopyIcon />}
      {isCopied ? "Copied" : props.label}
    </Button>
  );
}

/** The link the host just made, shown once; dropped when the dialog closes. */
function KinLinkDeviceDialog(props: {
  readonly made: KinDeviceLinkMade;
  /** The owner's link is a pairing link: it runs out on the host's clock and replaces nothing. */
  readonly owner: boolean;
  /** The label of a device that joined with it, once one has. */
  readonly joined: string | null;
  readonly environmentId: EnvironmentId;
  readonly busy: boolean;
  /** Why the last "Make a new link" failed. */
  readonly problem: string | null;
  readonly onRenew: () => void;
  readonly onClose: () => void;
}) {
  const { made } = props;
  const m = useMessages();
  const connection = Option.getOrNull(usePreparedConnection(props.environmentId));
  const publicUrl = useKinPublicUrl(props.environmentId);
  // The minute tick can trail the link's end by a minute; its own deadline ends it on time.
  const deadline = deadlineStore(Date.parse(made.expiresAt));
  const ended = useSyncExternalStore(
    deadline.subscribe,
    deadline.getSnapshot,
    deadline.getSnapshot,
  );
  const counted = kinDeviceLinkLeft(made.expiresAt, useNowMinuteMs(), made.owner?.lifetimeMinutes);
  const left = ended ? ({ expired: true } as const) : counted;
  const address = connection === null ? null : { publicUrl, httpBaseUrl: connection.httpBaseUrl };
  const shared =
    address === null
      ? null
      : props.owner
        ? kinOwnerPairLink(address, made.secret)
        : kinShareLink(address, made.secret);
  const link = shared?.link ?? null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{KIN_DEVICES_COPY.link}</DialogTitle>
          <DialogDescription>
            The device signs in as you. Anyone with this link can do the same until it's used, so
            only open it on your own device.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {props.joined !== null ? (
            <Alert variant="success">
              <AlertDescription>{props.joined} is linked and signed in as you.</AlertDescription>
            </Alert>
          ) : left.expired ? (
            <div className="flex flex-col gap-3">
              <Alert variant="warning">
                <AlertDescription>
                  {props.owner
                    ? m(KIN_OWNER_DEVICE_COPY.linkExpired)
                    : KIN_DEVICES_COPY.expiredDetail}
                </AlertDescription>
              </Alert>
              {props.problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{props.problem}</AlertDescription>
                </Alert>
              )}
            </div>
          ) : link === null ? (
            <Alert variant="error">
              <AlertDescription>{KIN_DEVICES_COPY.dropped}</AlertDescription>
            </Alert>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-4">
                <div className="shrink-0 rounded-lg bg-white p-1.5">
                  <QRCodeSvg
                    value={link}
                    size={128}
                    level="M"
                    marginSize={2}
                    title="Link for your new device"
                  />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <p className="text-sm text-foreground">{KIN_DEVICES_COPY.scan}</p>
                  <p className="text-xs text-muted-foreground">
                    {props.owner ? left.text : `${left.text} ${KIN_DEVICES_COPY.replaces}`}
                  </p>
                  <div>
                    <CopyButton text={link} label="Copy link" what="device link" />
                  </div>
                </div>
              </div>
              {shared === null || shared.note === null ? null : (
                <Alert variant="warning">
                  <AlertDescription>{m(shared.note)}</AlertDescription>
                </Alert>
              )}
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          {left.expired && props.joined === null ? (
            <Button
              variant="outline"
              disabled={props.busy}
              aria-busy={props.busy}
              onClick={props.onRenew}
            >
              {KIN_DEVICES_COPY.renew}
            </Button>
          ) : null}
          <Button onClick={props.onClose}>Done</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
