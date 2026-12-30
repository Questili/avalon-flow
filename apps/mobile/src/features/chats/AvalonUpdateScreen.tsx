import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_APP_COPY,
  avalonAppScreen,
  type AvalonAppScreen,
  type AvalonOverTheAir,
} from "@t3tools/client-runtime/avalon/avalonAppCopy";
import { avalonAppGate } from "@t3tools/client-runtime/avalon/avalonAppGate";
import { AVALON_APP_LEVEL } from "@t3tools/client-runtime/avalon/avalonAppLevel";
import { AVALON_THIS_PHONE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { avalonHostLink, type AvalonRouteHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonAppRequirement } from "@t3tools/contracts/avalonApp";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react-native";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Linking, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { isAppUpdateCheckAvailable, runAppUpdateCheck } from "../updates/app-updates";
import { avalonClient } from "./state/avalonClient";
import { avalonHostAtAtom, avalonHostAtom } from "./state/useAvalonHost";

const noRequirementAtom = Atom.make(AsyncResult.initial<AvalonAppRequirement, unknown>());

// Once per launch: a build without over-the-air updates goes straight to the store.
const overTheAirAtom = Atom.make<AvalonOverTheAir>(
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
 * What the Avalon home's place draws: the home, its loading state, or the update screen. `at` names
 * a route's own host.
 */
export function useAvalonAppScreen(at?: EnvironmentId): AvalonAppScreen {
  const hostAtom: Atom.Atom<AvalonRouteHost> =
    at === undefined ? avalonHostAtom : avalonHostAtAtom(at);
  const host = useAtomValue(hostAtom);
  const requirementAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonAppRequirement, unknown>> =
    host._tag === "host"
      ? avalonClient.appRequirement({ environmentId: host.environmentId, input: {} })
      : noRequirementAtom;
  const requirement = useAtomValue(requirementAtom);
  const overTheAir = useAtomValue(overTheAirAtom);
  return avalonAppScreen({
    link: host._tag === "host" ? avalonHostLink(host) : "offline",
    gate: avalonAppGate({ requirement, ownLevel: AVALON_APP_LEVEL }),
    overTheAir,
  });
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

/** A route that names its host, or the update screen while that host needs a newer app. */
function AvalonUpdateGate(props: {
  readonly environmentId: EnvironmentId;
  readonly children: ReactNode;
}) {
  const navigation = useNavigation();
  const screen = useAvalonAppScreen(props.environmentId);
  if (screen._tag === "home") return props.children;
  return (
    <AvalonUpdateScreen
      screen={screen}
      {...(navigation.canGoBack() ? { onBack: () => navigation.goBack() } : {})}
    />
  );
}

/** Avalon's routes with the gate over each, so a link or a push never opens one the host refuses. */
export function withAvalonUpdateGate(screens: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(screens as Record<string, { readonly screen: ComponentType<RouteProps> }>).map(
      ([name, config]) => {
        const Screen = config.screen;
        const Gated = (props: RouteProps) => {
          const environmentId = decodeEnvironmentId(props.route.params?.environmentId);
          return Option.isNone(environmentId) ? (
            <Screen {...props} />
          ) : (
            <AvalonUpdateGate environmentId={environmentId.value}>
              <Screen {...props} />
            </AvalonUpdateGate>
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
export function AvalonUpdateScreen(props: {
  readonly screen: Extract<AvalonAppScreen, { _tag: "updating" | "store" | "noLink" }>;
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
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 16 }}
        >
          {screen._tag === "updating" ? (
            <View className="items-center">
              <AppActivityIndicator />
              <EmptyState
                variant="plain"
                title={AVALON_APP_COPY.updating.title}
                detail={AVALON_APP_COPY.updating.detail}
              />
            </View>
          ) : (
            <EmptyState
              variant="plain"
              title={AVALON_APP_COPY.update.title}
              detail={AVALON_APP_COPY.update.detail}
              action={
                <View className="items-center gap-3">
                  {screen._tag === "store" ? (
                    <AvalonUpdateAction link={screen.link} label={screen.label} />
                  ) : (
                    <AvalonUpdateLine text={AVALON_APP_COPY.update.noLink} />
                  )}
                  <View className="flex-row flex-wrap justify-center gap-2 pt-1">
                    {canRetryOta ? (
                      <Button
                        tone="secondary"
                        label={m(AVALON_APP_COPY.update.checkAgain)}
                        onPress={retryOverTheAir}
                      />
                    ) : null}
                    <Button
                      tone="secondary"
                      label={AVALON_THIS_PHONE_COPY.title}
                      onPress={() => navigation.navigate("AvalonThisPhone")}
                    />
                  </View>
                </View>
              }
            />
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonUpdateAction(props: { readonly link: string; readonly label: string }) {
  const [openFailed, setOpenFailed] = useState(false);
  const open = () => {
    setOpenFailed(false);
    Linking.openURL(props.link).catch(() => setOpenFailed(true));
  };
  return (
    <View className="items-center gap-3">
      <Button tone="primary" label={props.label} onPress={open} />
      {openFailed ? <AvalonUpdateLine text={AVALON_APP_COPY.update.openFailed} danger /> : null}
      <AvalonUpdateLine text={AVALON_APP_COPY.update.alreadyUpdated} />
    </View>
  );
}

function AvalonUpdateLine(props: { readonly text: string; readonly danger?: boolean }) {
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
