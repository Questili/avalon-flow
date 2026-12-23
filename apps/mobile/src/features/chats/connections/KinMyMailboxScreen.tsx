import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinFailureText, KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_MY_MAILBOX_COPY as COPY,
  kinMyMailboxes,
  kinMyMailboxLine,
  kinOwnMailboxReads,
} from "@t3tools/client-runtime/kin/kinConnections";
import { KIN_SETTINGS_PAGE_TITLES } from "@t3tools/client-runtime/kin/kinNavigation";
import type { KinConnectionId, KinConnectionPreset, KinOwnMailbox } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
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
import { KinGuideLink } from "../components/KinGuideLink";
import { KinFoldSection } from "../components/KinWorkPieces";
import { KinScrollView } from "../components/KinScrollView";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { useAtomCommand } from "../../../state/use-atom-command";
import { kinClient } from "../state/kinClient";
import { kinConnectionBrandKind } from "@t3tools/client-runtime/kin/kinConnectionBrand";
import { KinConnectionIcon } from "./KinConnectionIcon";
import { KinMailRulesSettingsRow } from "./KinMailRules";
import { kinSignInInApp, kinSignInReturn } from "./kinConnectionSignIn";
import { KinOwnConnectionsSection } from "./KinOwnConnections";
import {
  decodeConnectionsTarget,
  KinConnectionsMissing,
  type KinConnectionsParams,
  type KinConnectionsTarget,
} from "./kinConnectionTarget";

/**
 * Settings › Your mailbox: anyone's own Google or Microsoft mail, connected and disconnected here,
 * and their own key connections below it.
 */
export function KinMyMailboxScreen({ route }: StaticScreenProps<KinConnectionsParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <KinConnectionsMissing title={m(KIN_SETTINGS_PAGE_TITLES.connections)} />
  ) : (
    <MyMailbox params={route.params} target={target} />
  );
}

function MyMailbox(props: {
  readonly params: KinConnectionsParams;
  readonly target: KinConnectionsTarget;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId } = props.target;
  const atom = kinClient.myMailbox({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const start = useAtomCommand(kinClient.myMailboxSignInStart, { reportFailure: false });
  const finish = useAtomCommand(kinClient.myMailboxSignInFinish, { reportFailure: false });
  const remove = useAtomCommand(kinClient.myMailboxRemove, { reportFailure: false });
  const move = useAtomCommand(kinClient.mailboxMove, { reportFailure: false });
  const canMove = useAtomValue(kinClient.mailboxMove.permissionAtom(environmentId));
  const viewer = useAtomValue(kinAccessAtom(connectionAtomRuntime, environmentId));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const all = view === null ? [] : kinMyMailboxes(view);
  /** A first mailbox, another beside those connected, or one of them again. */
  const signIn = async (service: KinConnectionPreset, again?: KinConnectionId) => {
    setBusy(true);
    setProblem(null);
    const started = await start({
      environmentId,
      input: {
        orgId,
        service,
        returnTo: kinSignInReturn(),
        ...(again !== undefined
          ? { connectionId: again }
          : all.length > 0
            ? { another: true }
            : {}),
      },
    });
    if (!AsyncResult.isSuccess(started)) {
      setBusy(false);
      setProblem(kinFailureText(started, "start the sign-in", undefined, m));
      return;
    }
    const response = await kinSignInInApp(started.value.authorizationUrl, started.value.signInId);
    const done =
      response === null ? null : await finish({ environmentId, input: { orgId, response } });
    setBusy(false);
    if (done === null) return;
    if (!AsyncResult.isSuccess(done))
      setProblem(kinFailureText(done, "finish the sign-in", undefined, m));
    // A member's screen hears no "connections" refresh, so it reads its own list again.
    else reload();
  };
  const disconnect = async (connectionId: KinConnectionId) => {
    setBusy(true);
    setProblem(null);
    const done = await remove({ environmentId, input: { orgId, connectionId } });
    setBusy(false);
    if (!AsyncResult.isSuccess(done))
      setProblem(kinFailureText(done, "disconnect your mailbox", undefined, m));
    else reload();
  };
  const confirmDisconnect = (mailbox: KinOwnMailbox) => {
    const address = mailbox.account ?? m(COPY.title);
    Dialog.confirm({
      title: gt`Disconnect ${{ address }}?`,
      message: gt`Avalon Flow stops reading it and can't draft or send from it. You can connect it again later.`,
      confirmText: m(COPY.disconnect),
      destructive: true,
      onConfirm: () => void disconnect(mailbox.connectionId),
    });
  };

  const line = view === null ? null : kinMyMailboxLine(view, m);
  const confirmGive = (connected: KinOwnMailbox) => {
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
                setProblem(kinFailureText(done, m(COPY.moving), undefined, m));
              else reload();
            });
          },
        },
      ],
      { cancelable: true },
    );
  };
  const providers = view?.services.map((service, index) => {
    const brand = kinConnectionBrandKind(service.service);
    return (
      <View
        key={service.service}
        className={index === 0 ? undefined : "border-t border-border-subtle"}
      >
        <ListActionRow
          tone="accent"
          {...(brand === null ? {} : { leading: <KinConnectionIcon service={brand} /> })}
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
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={m(KIN_SETTINGS_PAGE_TITLES.connections)} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <KinGuideLink context="connections" environmentId={environmentId} orgId={orgId} />
          {problem === null ? null : <Notice tone="danger" message={problem} />}
          {view === null || line === null ? (
            AsyncResult.isFailure(result) ? (
              <Notice
                tone="danger"
                message={m(COPY.loadFailed)}
                action={{ label: m(KIN_RETRY), onPress: reload }}
              />
            ) : (
              <AppActivityIndicator />
            )
          ) : all.length === 0 ? (
            <ListSection footer={line.text}>{providers}</ListSection>
          ) : (
            <>
              {all.map((mailbox, index) => (
                <ListSection
                  key={mailbox.connectionId}
                  title={`${mailbox.account ?? m(COPY.title)} · ${m(COPY.yours)}`}
                  {...(index === all.length - 1
                    ? { footer: `${line.text} ${kinOwnMailboxReads(viewer, all.length, m)}` }
                    : {})}
                >
                  {(mailbox.state === "needs_sign_in" || mailbox.needsSignInToSend === true) &&
                  mailbox.preset !== null ? (
                    <ListActionRow
                      tone="accent"
                      label={m(COPY.signInAgain)}
                      loading={busy}
                      onPress={() => void signIn(mailbox.preset!, mailbox.connectionId)}
                    />
                  ) : null}
                  {canMove ? (
                    <ListActionRow
                      tone="accent"
                      label={m(COPY.makeCompanys)}
                      loading={busy}
                      onPress={() => confirmGive(mailbox)}
                    />
                  ) : null}
                  <ListActionRow
                    label={m(COPY.disconnect)}
                    tone="danger"
                    loading={busy}
                    onPress={() => confirmDisconnect(mailbox)}
                  />
                </ListSection>
              ))}
              {view.services.length > 1 && view.services.every((service) => service.ready) ? (
                <KinFoldSection title={m(COPY.connectAnother)} summary={null}>
                  {providers}
                </KinFoldSection>
              ) : (
                <ListSection title={m(COPY.connectAnother)}>{providers}</ListSection>
              )}
            </>
          )}
          <KinMailRulesSettingsRow environmentId={environmentId} orgId={orgId} sectionTitle="" />
          {view === null ? null : (
            <KinOwnConnectionsSection
              params={props.params}
              target={props.target}
              view={view}
              reload={reload}
            />
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
