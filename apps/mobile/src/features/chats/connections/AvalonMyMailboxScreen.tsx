import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonFailureText, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonBrokenFirst,
  avalonPersonalStatus,
} from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import {
  AVALON_CONNECTIONS_LIST as LIST,
  AVALON_MY_MAILBOX_COPY as COPY,
  avalonMyMailboxes,
  avalonMyMailboxLine,
  avalonMyMailboxNote,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_SETTINGS_PAGE_TITLES } from "@t3tools/client-runtime/avalon/avalonNavigation";
import type {
  AvalonConnectionId,
  AvalonConnectionPreset,
  AvalonOwnMailbox,
} from "@t3tools/contracts/avalonConnections";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../../../components/ui/AppBar";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { AvalonGuideLink } from "../components/AvalonGuideLink";
import { AvalonFoldSection } from "../components/AvalonWorkPieces";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";
import { avalonConnectionBrandKind } from "@t3tools/client-runtime/avalon/avalonConnectionBrand";
import { AVALON_ACTION_ICONS } from "../components/avalonMenus";
import { AvalonConnectionIcon } from "./AvalonConnectionIcon";
import { AvalonConnectionItem } from "./AvalonConnectionItem";
import { AvalonMailWatchSection } from "./AvalonMailWatchSection";
import { AvalonMailRulesSettingsRow } from "./AvalonMailRules";
import { avalonSignInInApp, avalonSignInReturn } from "./avalonConnectionSignIn";
import { AvalonOwnConnectionsSection } from "./AvalonOwnConnections";
import {
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";

/**
 * Settings › Your mailbox: anyone's own Google or Microsoft mail, connected and disconnected here,
 * and their own key connections below it.
 */
export function AvalonMyMailboxScreen({ route }: StaticScreenProps<AvalonConnectionsParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <AvalonConnectionsMissing title={m(AVALON_SETTINGS_PAGE_TITLES.connections)} />
  ) : (
    <AvalonMyMailboxPage params={route.params} target={target} />
  );
}

/** Only the reader's own: what Connections is to someone who doesn't hold the company's. */
export function AvalonMyMailboxPage(props: {
  readonly params: AvalonConnectionsParams;
  readonly target: AvalonConnectionsTarget;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(AVALON_SETTINGS_PAGE_TITLES.connections)}
        onBack={() => navigation.goBack()}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <AvalonGuideLink context="connections" {...props.target} />
          <AvalonMyConnections {...props} />
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** The reader's own mail and connections: a page of its own, or Connections' Mine. */
export function AvalonMyConnections(props: {
  readonly params: AvalonConnectionsParams;
  readonly target: AvalonConnectionsTarget;
}) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props.target;
  const atom = avalonClient.myMailbox({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const start = useAtomCommand(avalonClient.myMailboxSignInStart, { reportFailure: false });
  const finish = useAtomCommand(avalonClient.myMailboxSignInFinish, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.myMailboxRemove, { reportFailure: false });
  const move = useAtomCommand(avalonClient.mailboxMove, { reportFailure: false });
  const canMove = useAtomValue(avalonClient.mailboxMove.permissionAtom(environmentId));
  const viewer = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const all = view === null ? [] : avalonMyMailboxes(view);
  /** A first mailbox, another beside those connected, or one of them again. */
  const signIn = async (service: AvalonConnectionPreset, again?: AvalonConnectionId) => {
    setBusy(true);
    setProblem(null);
    const started = await start({
      environmentId,
      input: {
        orgId,
        service,
        returnTo: avalonSignInReturn(),
        ...(again !== undefined
          ? { connectionId: again }
          : all.length > 0
            ? { another: true }
            : {}),
      },
    });
    if (!AsyncResult.isSuccess(started)) {
      setBusy(false);
      setProblem(avalonFailureText(started, m(COPY.signInStartFailed), undefined, m));
      return;
    }
    const response = await avalonSignInInApp(
      started.value.authorizationUrl,
      started.value.signInId,
    );
    const done =
      response === null ? null : await finish({ environmentId, input: { orgId, response } });
    setBusy(false);
    if (done === null) return;
    if (!AsyncResult.isSuccess(done))
      setProblem(avalonFailureText(done, m(COPY.signInFinishFailed), undefined, m));
    // A member's screen hears no "connections" refresh, so it reads its own list again.
    else reload();
  };
  const disconnect = async (connectionId: AvalonConnectionId) => {
    setBusy(true);
    setProblem(null);
    const done = await remove({ environmentId, input: { orgId, connectionId } });
    setBusy(false);
    if (!AsyncResult.isSuccess(done))
      setProblem(avalonFailureText(done, m(COPY.disconnectFailed), undefined, m));
    else reload();
  };
  const confirmDisconnect = (mailbox: AvalonOwnMailbox) => {
    const address = mailbox.account ?? m(COPY.title);
    Dialog.confirm({
      title: gt`Disconnect ${{ address }}?`,
      message: gt`Avalon Flow stops reading it and can't draft or send from it. You can connect it again later.`,
      confirmText: m(COPY.disconnect),
      destructive: true,
      onConfirm: () => void disconnect(mailbox.connectionId),
    });
  };

  const line = view === null ? null : avalonMyMailboxLine(view, m);
  const confirmGive = (connected: AvalonOwnMailbox) => {
    // iOS cuts an alert title after two lines, so a long address goes in the message.
    Dialog.alert(
      `${m(COPY.makeCompanys)}?`,
      `${connected.account ?? m(COPY.title)}\n\n${m(COPY.makeCompanysDetail)}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: m(COPY.makeCompanysAction),
          onPress: () => {
            setBusy(true);
            setProblem(null);
            void move({
              environmentId,
              input: { orgId, connectionId: connected.connectionId, to: "company" },
            }).then((done) => {
              setBusy(false);
              if (!AsyncResult.isSuccess(done))
                setProblem(avalonFailureText(done, m(COPY.moveFailed), undefined, m));
              else reload();
            });
          },
        },
      ],
      { cancelable: true },
    );
  };
  const providers = view?.services.map((service, index) => {
    const brand = avalonConnectionBrandKind(service.service);
    return (
      <View
        key={service.service}
        className={index === 0 ? undefined : "border-t border-border-subtle"}
      >
        <ListActionRow
          tone="accent"
          {...(brand === null ? {} : { leading: <AvalonConnectionIcon service={brand} /> })}
          label={COPY.connect(service.label, m)}
          {...(service.ready
            ? {}
            : {
                description: COPY.notReady(service.label, { connectionsInSettings: false }, m),
              })}
          disabled={!service.ready}
          loading={busy}
          onPress={() => void signIn(service.service)}
        />
      </View>
    );
  });
  return (
    <>
      {problem === null ? null : <Notice tone="danger" message={problem} />}
      {view === null || line === null ? (
        AsyncResult.isFailure(result) ? (
          <Notice
            tone="danger"
            message={m(COPY.loadFailed)}
            action={{ label: m(AVALON_RETRY), onPress: reload }}
          />
        ) : (
          <AppActivityIndicator />
        )
      ) : all.length === 0 ? (
        <ListSection footer={line.text}>{providers}</ListSection>
      ) : (
        <>
          <ListSection title={m(LIST.ownMail)} footer={avalonMyMailboxNote(view, viewer, m)}>
            {avalonBrokenFirst(all).map((mailbox, index) => {
              const { preset } = mailbox;
              const status = avalonPersonalStatus(mailbox, m);
              const label = mailbox.account ?? m(COPY.title);
              return (
                <View key={mailbox.connectionId}>
                  <AvalonConnectionItem
                    service={preset}
                    label={label}
                    description={m(COPY.yours)}
                    {...status}
                    separated={index > 0}
                    actions={[
                      ...(canMove
                        ? [
                            {
                              id: "give",
                              title: m(COPY.makeCompanys),
                              image: AVALON_ACTION_ICONS.everyone,
                              attributes: { disabled: busy },
                            },
                          ]
                        : []),
                      {
                        id: "disconnect",
                        title: m(COPY.disconnect),
                        image: AVALON_ACTION_ICONS.remove,
                        attributes: { destructive: true, disabled: busy },
                      },
                    ]}
                    onAction={(action) =>
                      action === "give" ? confirmGive(mailbox) : confirmDisconnect(mailbox)
                    }
                  />
                  {status.dot !== "danger" || preset === null ? null : (
                    <ListActionRow
                      tone="accent"
                      label={m(COPY.signInAgain)}
                      accessibilityLabel={`${m(COPY.signInAgain)}: ${label}`}
                      loading={busy}
                      onPress={() => void signIn(preset, mailbox.connectionId)}
                    />
                  )}
                </View>
              );
            })}
          </ListSection>
          <AvalonMailWatchSection target={props.target} view={view} />
          {view.services.length > 1 && view.services.every((service) => service.ready) ? (
            <AvalonFoldSection title={m(COPY.connectAnother)} summary={null}>
              {providers}
            </AvalonFoldSection>
          ) : (
            <ListSection title={m(COPY.connectAnother)}>{providers}</ListSection>
          )}
        </>
      )}
      <AvalonMailRulesSettingsRow environmentId={environmentId} orgId={orgId} sectionTitle="" />
      {view === null ? null : (
        <AvalonOwnConnectionsSection
          params={props.params}
          target={props.target}
          view={view}
          reload={reload}
        />
      )}
    </>
  );
}
