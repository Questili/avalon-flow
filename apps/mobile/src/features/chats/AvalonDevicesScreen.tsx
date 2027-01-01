import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_DEVICE_BACK_IN,
  AVALON_DEVICES_COPY,
  AVALON_OWNER_DEVICE_COPY,
  avalonActiveDevices,
  avalonBlockedDevices,
  avalonDeviceJustLinked,
  avalonDeviceLabel,
  avalonDeviceLine,
  avalonDeviceLinkLeft,
  avalonDeviceLinkProblem,
  avalonDeviceRemovable,
  avalonLetBackInTitle,
  avalonLinkLifetimeMinutes,
  avalonOwnerDeviceJustPaired,
  avalonOwnerPairLink,
  avalonRemoveDeviceCopy,
  avalonRemoveDeviceProblem,
} from "@t3tools/client-runtime/avalon/avalonDevices";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import { avalonShownOnceAsk } from "@t3tools/client-runtime/avalon/avalonShownOnce";
import { avalonShareLink } from "@t3tools/client-runtime/avalon/avalonTeam";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthAccessWriteScope, AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonPersonDevice } from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, Pressable, Share, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentScope } from "../../state/session";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonQrCode } from "./components/AvalonQrCode";
import {
  useChatOnlyEnvironments,
  useAvalonOwnerMayLink,
  useAvalonPublicUrl,
} from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import {
  useAvalonAskShownOnce,
  useAvalonHeldConnection,
  useAvalonShownOnce,
} from "./state/useAvalonShownOnce";
import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { avalonShareConfirmsSave } from "./avalonLeaveGuards";
import { AvalonRecoveryCodeSection } from "./AvalonRecoveryCode";

export type AvalonDevicesParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly personId: string;
};

/** A link on screen: a teammate's join link, or the owner's pairing link. */
interface AvalonDeviceLinkMade {
  readonly linkId: string;
  readonly secret: string;
  readonly expiresAt: string;
  /**
   * The owner's pairing link: its lifetime on the host's clock, and the sessions signed in when it
   * was made. Owner devices carry no link id, so a new session is how a pairing shows.
   */
  readonly owner?: { readonly lifetimeMinutes: number; readonly known: ReadonlySet<string> };
}

interface AvalonDevicesTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

/**
 * The owner's link for a new device, made as Sharing & access makes one. The auth atoms load on
 * the press: they bring the connection runtime, which this page needs no other time.
 */
async function makeOwnerPairingLink(environmentId: EnvironmentId) {
  const { authEnvironment } = await import("../../state/auth");
  return runAtomCommand(
    appAtomRegistry,
    authEnvironment.createPairingCredential,
    { environmentId, input: { scopes: AuthStandardClientScopes } },
    { reportFailure: false, reportDefect: true },
  );
}
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodePersonId = Schema.decodeUnknownOption(AvalonPersonId);

/** The phones and browsers signed in as you, and the way to add one more. */
export function AvalonDevicesScreen({ route }: StaticScreenProps<AvalonDevicesParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const personId = Option.getOrNull(decodePersonId(route.params.personId));
  // The owner's devices pair with the host: their link is the one Sharing & access makes.
  const teammateIds = useChatOnlyEnvironments();
  const owner = environmentId !== null && !teammateIds.includes(environmentId);
  const mayLink = useAvalonOwnerMayLink(environmentId);
  // The owner's devices are the host's pairings: only a session that manages access removes them.
  const managesAccess = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const readOnly = owner && !managesAccess;
  // Held here and nowhere else; leaving the page drops it.
  const [made, setMade] = useState<AvalonDeviceLinkMade | null>(null);
  const [unsavedLink, setUnsavedLink] = useState(false);
  const askShownOnce = useAvalonAskShownOnce();
  const [unsavedRecoveryCode, setUnsavedRecoveryCode] = useState(false);
  const [makingRecoveryCode, setMakingRecoveryCode] = useState(false);
  const [linking, setLinking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const target =
    environmentId === null || orgId === null || personId === null
      ? null
      : { environmentId, orgId, personId };

  const link = async () => {
    if (target === null || linking || makingRecoveryCode) return;
    setLinking(true);
    setProblem(null);
    if (owner) {
      const paired = await makeOwnerPairingLink(target.environmentId);
      setLinking(false);
      if (AsyncResult.isSuccess(paired)) {
        const expiresAt = DateTime.formatIso(paired.value.expiresAt);
        const listed = Option.getOrNull(
          AsyncResult.value(
            appAtomRegistry.get(
              avalonClient.devices({
                environmentId: target.environmentId,
                input: { orgId: target.orgId, personId: target.personId },
              }),
            ),
          ),
        );
        setUnsavedRecoveryCode(false);
        setMade({
          linkId: paired.value.id,
          secret: paired.value.credential,
          expiresAt,
          owner: {
            lifetimeMinutes: avalonLinkLifetimeMinutes(expiresAt, avalonNowMs()),
            known: new Set((listed?.devices ?? []).map((device) => device.sessionId)),
          },
        });
      } else setProblem(avalonDeviceLinkProblem(squashAtomCommandFailure(paired)));
      return;
    }
    const outcome = await runAtomCommand(
      appAtomRegistry,
      avalonClient.deviceLink,
      { environmentId: target.environmentId, input: { orgId: target.orgId } },
      { reportFailure: false, reportDefect: true },
    );
    setLinking(false);
    if (AsyncResult.isSuccess(outcome)) {
      setUnsavedRecoveryCode(false);
      setMade(outcome.value);
    } else setProblem(avalonDeviceLinkProblem(squashAtomCommandFailure(outcome)));
  };

  const requestLink = () => {
    if (linking || makingRecoveryCode) return;
    const ask = avalonShownOnceAsk({
      what: "recoveryCode",
      unsaved: unsavedRecoveryCode,
      arrival: "works",
    });
    if (ask === null) void link();
    else askShownOnce(ask, () => void link());
  };
  const closeLink = () => {
    const ask = avalonShownOnceAsk({ what: "device", unsaved: unsavedLink, arrival: "works" });
    if (ask === null) setMade(null);
    else askShownOnce(ask, () => setMade(null));
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={made === null ? m(AVALON_DEVICES_COPY.title) : m(AVALON_DEVICES_COPY.link)}
        guardBack={made === null ? unsavedRecoveryCode || makingRecoveryCode : unsavedLink}
        onBack={() => (made === null ? navigation.goBack() : closeLink())}
        {...(made === null ? {} : { confirm: { label: "Done", onPress: closeLink } })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {target === null ? (
            <EmptyState
              variant="plain"
              title="This link doesn't open anything"
              detail="Open Your devices from Settings."
            />
          ) : made !== null ? (
            <AvalonDeviceLinkView
              key={made.linkId}
              made={made}
              owner={owner}
              target={target}
              linking={linking}
              problem={problem}
              onUnsavedChange={setUnsavedLink}
              onRenew={() => void link()}
            />
          ) : (
            <>
              {problem === null ? null : <ErrorBanner message={problem} />}
              {owner && !mayLink ? null : (
                <ListSection {...(owner ? {} : { footer: AVALON_DEVICES_COPY.linkDetail })}>
                  <ListActionRow
                    icon="plus"
                    label={m(AVALON_DEVICES_COPY.link)}
                    loading={linking}
                    disabled={makingRecoveryCode}
                    onPress={requestLink}
                  />
                </ListSection>
              )}
              <AvalonDeviceList target={target} self owner={owner} readOnly={readOnly} />
              <AvalonRecoveryCodeSection
                environmentId={target.environmentId}
                orgId={target.orgId}
                linkingDevice={linking}
                onBusyChange={setMakingRecoveryCode}
                onUnsavedChange={setUnsavedRecoveryCode}
              />
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/**
 * A person's signed-in devices with a way to remove each: your own here, or a teammate's on
 * their sheet for the owner.
 */
export function AvalonDeviceList(props: {
  readonly target: AvalonDevicesTarget;
  readonly self: boolean;
  /** The owner's own list, which also holds their devices kept out. */
  readonly owner?: boolean;
  /** The owner on a session that doesn't manage access: the host refuses every removal there. */
  readonly readOnly?: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId, personId } = props.target;
  const readOnly = props.readOnly === true;
  const atom = avalonClient.devices({ environmentId, input: { orgId, personId } });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const [removing, setRemoving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const held = Option.getOrNull(AsyncResult.value(result));
  const nowMs = useNowMinuteMs();
  const devices = held === null ? null : avalonActiveDevices(held.devices, nowMs);

  const remove = (device: AvalonPersonDevice) => {
    const copy = avalonRemoveDeviceCopy(device, props.self, m);
    Dialog.confirm({
      title: copy.title,
      message: copy.detail,
      confirmText: AVALON_DEVICES_COPY.remove,
      destructive: true,
      onConfirm: () => {
        setRemoving(device.sessionId);
        setProblem(null);
        void runAtomCommand(
          appAtomRegistry,
          avalonClient.deviceRemove,
          { environmentId, input: { orgId, personId, sessionId: device.sessionId } },
          { reportFailure: false, reportDefect: true },
        ).then((outcome) => {
          setRemoving(null);
          if (AsyncResult.isFailure(outcome))
            setProblem(avalonRemoveDeviceProblem(squashAtomCommandFailure(outcome)));
          // This phone is signed out now; the app's access-ended screen takes over.
          else if (device.current === true) return;
          refresh();
        });
      },
    });
  };

  return (
    <>
      {problem === null ? null : <ErrorBanner message={problem} />}
      <ListSection
        title={props.self ? undefined : "Devices"}
        footer={
          readOnly
            ? `${AVALON_DEVICES_COPY.footer} ${gt`To remove one, use a device that can manage access.`}`
            : props.self
              ? AVALON_DEVICES_COPY.footer
              : AVALON_DEVICES_COPY.ownerFooter
        }
      >
        {devices === null ? (
          AsyncResult.isFailure(result) ? (
            <AvalonLoadFailedRow
              title={m(AVALON_DEVICES_COPY.loadFailed)}
              cause={result}
              onRetry={refresh}
            />
          ) : (
            <View className="items-center py-6">
              <AppActivityIndicator />
            </View>
          )
        ) : devices.length === 0 ? (
          <View className="px-4 py-3">
            <Text textRole="body" className="text-foreground-muted">
              {AVALON_DEVICES_COPY.empty}
            </Text>
          </View>
        ) : (
          devices.map((device, index) => (
            <View
              key={device.sessionId}
              className={
                index === 0
                  ? "flex-row items-center bg-grouped-card"
                  : "flex-row items-center border-t border-border-subtle bg-grouped-card"
              }
            >
              <View className="min-w-0 flex-1 px-4 py-3">
                <Text textRole="body" className="font-t3-medium text-foreground">
                  {avalonDeviceLabel(device)}
                </Text>
                <Text textRole="caption" className="text-foreground-muted">
                  {device.current === true
                    ? `This device · ${avalonDeviceLine(device, new Date(nowMs), m)}`
                    : avalonDeviceLine(device, new Date(nowMs), m)}
                </Text>
              </View>
              {!readOnly && avalonDeviceRemovable(device) ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${AVALON_DEVICES_COPY.remove} ${avalonDeviceLabel(device)}`}
                  disabled={removing !== null}
                  hitSlop={10}
                  onPress={() => remove(device)}
                  className="min-h-[44px] min-w-[44px] items-center justify-center pr-3 active:opacity-60"
                >
                  {removing === device.sessionId ? (
                    <AppActivityIndicator />
                  ) : (
                    <View className="size-6 items-center justify-center rounded-full bg-danger-foreground">
                      <Text textRole="body" className="leading-none font-t3-bold text-white">
                        −
                      </Text>
                    </View>
                  )}
                </Pressable>
              ) : null}
            </View>
          ))
        )}
      </ListSection>
      {/* A teammate can't let their own device back in; the owner sees it on their page. */}
      {props.self && props.owner !== true ? null : <AvalonBlockedDevices target={props.target} />}
    </>
  );
}

/**
 * Devices signed out on purpose and kept out, each with Let back in for a session that may: the
 * owner's, managing access. It only lifts the block; the device still has to pair. Nothing shows
 * while there are none. Standing alone (with a title), it says when the list failed to load.
 */
export function AvalonBlockedDevices(props: {
  readonly target: AvalonDevicesTarget;
  readonly title?: string;
}) {
  const m = useMessages();
  const { environmentId, orgId, personId } = props.target;
  const atom = avalonClient.devices({ environmentId, input: { orgId, personId } });
  const result = useAtomValue(atom);
  const held = Option.getOrNull(AsyncResult.value(result));
  const refresh = useAtomRefresh(atom);
  const blocked = held === null ? [] : avalonBlockedDevices(held.devices);
  const mayLetIn = useAtomValue(avalonClient.deviceLetBackIn.permissionAtom(environmentId));
  const [lettingIn, setLettingIn] = useState<string | null>(null);
  const [letIn, setLetIn] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const letBackIn = (device: AvalonPersonDevice) => {
    setLettingIn(device.sessionId);
    setProblem(null);
    setLetIn(null);
    void runAtomCommand(
      appAtomRegistry,
      avalonClient.deviceLetBackIn,
      {
        environmentId,
        input: {
          orgId,
          personId,
          sessionId: device.sessionId,
          ...(device.keptOutSince === undefined ? {} : { keptOutSince: device.keptOutSince }),
        },
      },
      { reportFailure: false, reportDefect: true },
    ).then((outcome) => {
      setLettingIn(null);
      if (AsyncResult.isFailure(outcome))
        setProblem(
          avalonFailureText(
            squashAtomCommandFailure(outcome),
            m(AVALON_DEVICE_BACK_IN.failed),
            undefined,
            m,
          ),
        );
      else
        setLetIn(
          m(
            outcome.value.letBackIn ? AVALON_DEVICE_BACK_IN.done : AVALON_DEVICE_BACK_IN.notKeptOut,
          ),
        );
      refresh();
    });
  };
  const ask = (device: AvalonPersonDevice) =>
    Dialog.confirm({
      title: avalonLetBackInTitle(device, m),
      message: m(AVALON_DEVICE_BACK_IN.confirm),
      confirmText: m(AVALON_DEVICE_BACK_IN.action),
      onConfirm: () => letBackIn(device),
    });
  if (held === null && AsyncResult.isFailure(result) && props.title !== undefined)
    return (
      <ListSection title={props.title}>
        <AvalonLoadFailedRow
          title={m(AVALON_DEVICES_COPY.loadFailed)}
          cause={result}
          onRetry={refresh}
        />
      </ListSection>
    );
  if (blocked.length === 0 && letIn === null && problem === null) return null;
  return (
    <>
      {problem === null ? null : <ErrorBanner message={problem} />}
      {blocked.length === 0 && letIn === null ? null : (
        <ListSection
          {...(props.title === undefined ? {} : { title: props.title })}
          {...(letIn === null ? {} : { footer: letIn })}
        >
          {blocked.map((device, index) => (
            <View
              key={device.sessionId}
              className={index === 0 ? undefined : "border-t border-border-subtle"}
            >
              <ListActionRow
                icon={device.deviceType === "mobile" ? "iphone" : "laptopcomputer"}
                label={avalonDeviceLabel(device)}
                description={
                  mayLetIn
                    ? `${m(AVALON_DEVICE_BACK_IN.detail)} ${m(AVALON_DEVICE_BACK_IN.connect)}`
                    : m(AVALON_DEVICE_BACK_IN.readOnly)
                }
                {...(mayLetIn
                  ? {
                      accessibilityLabel: `${m(AVALON_DEVICE_BACK_IN.action)} ${avalonDeviceLabel(device)}`,
                      detail: m(AVALON_DEVICE_BACK_IN.action),
                    }
                  : {})}
                loading={lettingIn === device.sessionId}
                disabled={!mayLetIn || lettingIn !== null}
                onPress={() => ask(device)}
              />
            </View>
          ))}
        </ListSection>
      )}
    </>
  );
}

/** The link and QR for one more device; shown once, then gone. */
function AvalonDeviceLinkView(props: {
  readonly made: AvalonDeviceLinkMade;
  /** The owner's pairing link runs out on the host's clock and replaces nothing. */
  readonly owner: boolean;
  readonly target: AvalonDevicesTarget;
  readonly linking: boolean;
  /** Why the last "Make a new link" failed. */
  readonly problem: string | null;
  /** Reports whether the link on screen is still to be used, copied or shared. */
  readonly onUnsavedChange: (unsaved: boolean) => void;
  readonly onRenew: () => void;
}) {
  const { made } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId, personId } = props.target;
  const connection = useAvalonHeldConnection(environmentId);
  const listed = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(avalonClient.devices({ environmentId, input: { orgId, personId } })),
    ),
  );
  const publicUrl = useAvalonPublicUrl(environmentId);
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);
  const nowMs = useNowMinuteMs();
  const left = avalonDeviceLinkLeft(made.expiresAt, nowMs, made.owner?.lifetimeMinutes);
  const active = listed === null ? null : avalonActiveDevices(listed.devices, nowMs);
  const joined =
    active === null
      ? null
      : made.owner === undefined
        ? avalonDeviceJustLinked(active, made.linkId)
        : avalonOwnerDeviceJustPaired(active, made.owner.known);
  // A lost answer leaves nothing to take back: these links run out by themselves in minutes.
  const once = useAvalonShownOnce({
    what: "device",
    unsaved: !copied && !shared,
    over: connection === null || joined !== null || left.expired === true,
    receipt: null,
  });
  const reportUnsaved = useEffectEvent(props.onUnsavedChange);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the screen's own Back and Done asking only while the link is still to be used
  useEffect(() => {
    reportUnsaved(once.asks);
    return () => reportUnsaved(false);
  }, [once.asks]);
  useAvalonPreventRemove(once.asks, ({ data }) =>
    once.close(() => navigation.dispatch(data.action)),
  );
  if (connection === null) {
    return <ErrorBanner message={AVALON_DEVICES_COPY.dropped} />;
  }
  const address = { publicUrl, httpBaseUrl: connection.httpBaseUrl };
  const { link, note } = props.owner
    ? avalonOwnerPairLink(address, made.secret)
    : avalonShareLink(address, made.secret);
  if (joined !== null)
    return (
      <EmptyState
        variant="plain"
        title={`${avalonDeviceLabel(joined)} is linked`}
        detail="It's signed in as you."
      />
    );
  if (left.expired)
    return (
      <>
        {props.problem === null ? null : <ErrorBanner message={props.problem} />}
        <EmptyState
          variant="plain"
          title={AVALON_DEVICES_COPY.expired}
          detail={
            props.owner
              ? m(AVALON_OWNER_DEVICE_COPY.linkExpired)
              : AVALON_DEVICES_COPY.expiredDetail
          }
          action={
            <Button
              tone="primary"
              label={AVALON_DEVICES_COPY.renew}
              loading={props.linking}
              onPress={props.onRenew}
            />
          }
        />
      </>
    );
  return (
    <>
      <ListSection
        footer={props.owner ? left.text : `${left.text} ${AVALON_DEVICES_COPY.replaces}`}
      >
        <View className="items-center gap-3 px-4 py-5">
          <AvalonQrCode value={link} size={200} />
          <Text textRole="footnote" className="text-center text-foreground-muted">
            {AVALON_DEVICES_COPY.scan}
          </Text>
        </View>
      </ListSection>
      {note === null ? null : (
        <Text textRole="footnote" className="px-4 text-warning-foreground">
          {m(note)}
        </Text>
      )}
      <View className="gap-3">
        <Button
          tone="primary"
          icon="square.and.arrow.up"
          label="Share link"
          // Closing the share sheet without sending is not a failure.
          onPress={() =>
            void Share.share({ message: link })
              .then((outcome) => {
                if (
                  avalonShareConfirmsSave({
                    platformOs: Platform.OS,
                    action: outcome?.action,
                    dismissedAction: Share.dismissedAction,
                  })
                )
                  setShared(true);
              })
              .catch(() => undefined)
          }
        />
        <Button
          tone="secondary"
          icon={copied ? "checkmark" : "doc.on.doc"}
          label={copied ? "Copied" : "Copy link"}
          onPress={() =>
            void tryCopyTextWithHaptic(link, { target: "link" }).then((ok) => {
              if (ok) setCopied(true);
            })
          }
        />
      </View>
    </>
  );
}
