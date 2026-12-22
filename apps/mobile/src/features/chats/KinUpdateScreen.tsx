import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  KIN_APP_COPY,
  kinAppScreen,
  type KinAppScreen,
  type KinOverTheAir,
} from "@t3tools/client-runtime/kin/kinAppCopy";
import { kinAppGate } from "@t3tools/client-runtime/kin/kinAppGate";
import { KIN_APP_LEVEL } from "@t3tools/client-runtime/kin/kinAppLevel";
import { KIN_THIS_PHONE_COPY } from "@t3tools/client-runtime/kin/kinDevice";
import { kinHostLink, type KinRouteHost } from "@t3tools/client-runtime/kin/kinHost";
import { EnvironmentId, type KinAppRequirement } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Linking, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { isAppUpdateCheckAvailable, runAppUpdateCheck } from "../updates/app-updates";
import { kinClient } from "./state/kinClient";
import { kinHostAtAtom, kinHostAtom } from "./state/useKinHost";

const noRequirementAtom = Atom.make(AsyncResult.initial<KinAppRequirement, unknown>());

// Once per launch: a build without over-the-air updates goes straight to the store.
const overTheAirAtom = Atom.make<KinOverTheAir>(
  isAppUpdateCheckAvailable() ? "running" : "unavailable",
).pipe(Atom.keepAlive);
let overTheAirStarted = false;

function startOverTheAir() {
  if (overTheAirStarted || appAtomRegistry.get(overTheAirAtom) !== "running") return;
  overTheAirStarted = true;
  let last: string | undefined;
  const finish = () => appAtomRegistry.set(overTheAirAtom, "finished");
  void runAppUpdateCheck({
    applyMode: "immediate",
    onStateChange: (state) => {
      last = state;
    },
  }).then(
    // Still `restarting` means the update installed and the app is reloading into it.
    () => {
      if (last !== "restarting") finish();
    },
    finish,
  );
}

function retryOverTheAir() {
  if (!isAppUpdateCheckAvailable()) return;
  overTheAirStarted = false;
  appAtomRegistry.set(overTheAirAtom, "running");
  startOverTheAir();
}

/**
 * What the Kin home's place draws: the home, its loading state, or the update screen. `at` names
 * a route's own host.
 */
export function useKinAppScreen(at?: EnvironmentId): KinAppScreen {
  const hostAtom: Atom.Atom<KinRouteHost> = at === undefined ? kinHostAtom : kinHostAtAtom(at);
  const host = useAtomValue(hostAtom);
  const requirementAtom: Atom.Atom<AsyncResult.AsyncResult<KinAppRequirement, unknown>> =
    host._tag === "host"
      ? kinClient.appRequirement({ environmentId: host.environmentId, input: {} })
      : noRequirementAtom;
  const requirement = useAtomValue(requirementAtom);
  const overTheAir = useAtomValue(overTheAirAtom);
  return kinAppScreen({
    link: host._tag === "host" ? kinHostLink(host) : "offline",
    gate: kinAppGate({ requirement, ownLevel: KIN_APP_LEVEL }),
    overTheAir,
  });
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

/** A route that names its host, or the update screen while that host needs a newer app. */
function KinUpdateGate(props: {
  readonly environmentId: EnvironmentId;
  readonly children: ReactNode;
}) {
  const navigation = useNavigation();
  const screen = useKinAppScreen(props.environmentId);
  if (screen._tag === "home") return props.children;
  return (
    <KinUpdateScreen
      screen={screen}
      {...(navigation.canGoBack() ? { onBack: () => navigation.goBack() } : {})}
    />
  );
}

/** Kin's routes with the gate over each, so a link or a push never opens one the host refuses. */
export function withKinUpdateGate(screens: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(screens as Record<string, { readonly screen: ComponentType<RouteProps> }>).map(
      ([name, config]) => {
        const Screen = config.screen;
        const Gated = (props: RouteProps) => {
          const environmentId = decodeEnvironmentId(props.route.params?.environmentId);
          return Option.isNone(environmentId) ? (
            <Screen {...props} />
          ) : (
            <KinUpdateGate environmentId={environmentId.value}>
              <Screen {...props} />
            </KinUpdateGate>
          );
        };
        return [name, { ...config, screen: Gated }];
      },
    ),
  );
}

type RouteProps = {
  readonly route: { readonly params?: { readonly environmentId?: unknown } };
};

/** Full screen, in place of what it covers, when this app is older than the host accepts. */
export function KinUpdateScreen(props: {
  readonly screen: Extract<KinAppScreen, { _tag: "updating" | "store" | "noLink" }>;
  readonly onBack?: () => void;
}) {
  const { screen } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const updating = screen._tag === "updating";
  const canRetryOta = isAppUpdateCheckAvailable();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the launch's one over-the-air check, which reloads the app when it installs
  useEffect(() => {
    if (updating) startOverTheAir();
  }, [updating]);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <NativeStackScreenOptions options={{ headerTitle: undefined }} />
      <AppBar
        title="Avalon Flow"
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 16 }}
        >
          {screen._tag === "updating" ? (
            <View className="items-center">
              <AppActivityIndicator />
              <EmptyState
                variant="plain"
                title={KIN_APP_COPY.updating.title}
                detail={KIN_APP_COPY.updating.detail}
              />
            </View>
          ) : (
            <EmptyState
              variant="plain"
              title={KIN_APP_COPY.update.title}
              detail={KIN_APP_COPY.update.detail}
              action={
                <View className="items-center gap-3">
                  {screen._tag === "store" ? (
                    <KinUpdateAction link={screen.link} label={screen.label} />
                  ) : (
                    <KinUpdateLine text={KIN_APP_COPY.update.noLink} />
                  )}
                  <View className="flex-row flex-wrap justify-center gap-2 pt-1">
                    {canRetryOta ? (
                      <Button
                        tone="secondary"
                        label={m(KIN_APP_COPY.update.checkAgain)}
                        onPress={retryOverTheAir}
                      />
                    ) : null}
                    <Button
                      tone="secondary"
                      label={KIN_THIS_PHONE_COPY.title}
                      onPress={() => navigation.navigate("KinThisPhone")}
                    />
                  </View>
                </View>
              }
            />
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

function KinUpdateAction(props: { readonly link: string; readonly label: string }) {
  const [openFailed, setOpenFailed] = useState(false);
  const open = () => {
    setOpenFailed(false);
    Linking.openURL(props.link).catch(() => setOpenFailed(true));
  };
  return (
    <View className="items-center gap-3">
      <Button tone="primary" label={props.label} onPress={open} />
      {openFailed ? <KinUpdateLine text={KIN_APP_COPY.update.openFailed} danger /> : null}
      <KinUpdateLine text={KIN_APP_COPY.update.alreadyUpdated} />
    </View>
  );
}

function KinUpdateLine(props: { readonly text: string; readonly danger?: boolean }) {
  return (
    <AppText
      textRole="footnote"
      accessibilityLiveRegion={props.danger === true ? "polite" : "none"}
      className={
        props.danger === true
          ? "text-center font-sans text-danger-foreground"
          : "text-center font-sans text-foreground-muted"
      }
    >
      {props.text}
    </AppText>
  );
}
