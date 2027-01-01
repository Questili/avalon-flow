import { StackActions, useNavigation } from "@react-navigation/native";
import { AVALON_PAGE_FAILED, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_HELP_COPY } from "@t3tools/client-runtime/avalon/avalonHelp";
import { useAvalonTryAgain } from "@t3tools/client-runtime/avalon/react/useAvalonTryAgain";
import { useGT, useMessages } from "gt-react-native";
import {
  createElement,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { AccessibilityInfo, Platform, View } from "react-native";

import {
  RenderErrorBoundary,
  type RenderFailureProps,
} from "../../../components/RenderErrorBoundary";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { isPresentedRoute } from "../../../native/workspace-stack-projection";
import { AppBar, AvalonDrawnTitle } from "./AvalonAppBar";
import { AvalonRouteTitle, type AvalonNamedRoute } from "./AvalonScreenTitle";
import { AvalonScrollView } from "./AvalonScrollView";
import { avalonTabFoot, useAvalonTab } from "./AvalonTab";

/** How a failed page is left: a tab by the dock under it, a page by Back, a sheet by Close. */
type AvalonPlace = "tab" | "page" | "sheet";

/**
 * One Avalon page or tab that breaks while drawing says so in its own place, and the rest of the
 * app stays. What breaks outside it, or in this message, still reaches the root stack's own screen.
 */
export function AvalonScreenBoundary(props: {
  /** A tab's name, or the route whose page this is. */
  readonly title: string | AvalonNamedRoute;
  readonly place: AvalonPlace;
  readonly children: ReactNode;
}) {
  const { title, place } = props;
  const [drawn] = useState(() => {
    let last: string | undefined;
    return { read: () => last, draw: (next: string) => void (last = next) };
  });
  const failed = (name: string, failure: RenderFailureProps) => (
    <AvalonDrawnTitle value={null}>
      <AvalonScreenFailed {...failure} title={name} place={place} />
    </AvalonDrawnTitle>
  );
  return (
    <AvalonDrawnTitle value={drawn.draw}>
      <RenderErrorBoundary
        {...(typeof title === "string" ? {} : { resetKeys: [title.params] })}
        renderFallback={(failure) =>
          typeof title === "string" ? (
            failed(title, failure)
          ) : (
            <AvalonRouteTitle route={title} drawn={drawn.read()}>
              {(name) => failed(name, failure)}
            </AvalonRouteTitle>
          )
        }
      >
        {props.children}
      </RenderErrorBoundary>
    </AvalonDrawnTitle>
  );
}

function AvalonScreenFailed(
  props: RenderFailureProps & { readonly title: string; readonly place: AvalonPlace },
) {
  const { details, place, title } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const [copied, setCopied] = useState<boolean | null>(null);
  const { asking, tryAgain } = useAvalonTryAgain(props.retry);
  const message = m(AVALON_PAGE_FAILED);
  const seen = useRef(false);
  const onShown = useEffectEvent(() => {
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message);
    if (seen.current) tryAgain();
    seen.current = true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a hidden tab's effects run again when the person comes back to it: VoiceOver hears the message, and the page is tried again
  useEffect(() => onShown(), []);
  const canGoBack = navigation.canGoBack();
  const leave = canGoBack
    ? () => navigation.goBack()
    : () => navigation.dispatch(StackActions.replace("Home"));
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      {/* The broken page may have turned swipe-back off to guard a draft that is gone now. */}
      <AppBar
        title={title}
        {...(place === "tab"
          ? {}
          : { guardBack: false, ...(place === "sheet" ? { onClose: leave } : { onBack: leave }) })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            alignItems: "center",
            gap: 20,
            padding: 24,
            paddingBottom: tab === null ? 24 : avalonTabFoot(tab.bottomClearance),
          }}
        >
          <Text
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            textRole="body"
            className="max-w-xs text-center text-foreground"
          >
            {message}
          </Text>
          <View className="w-full max-w-xs gap-2">
            <Button
              label={m(AVALON_RETRY)}
              onPress={tryAgain}
              loading={asking}
              tone="primary"
              fullWidth
            />
            <Button
              label={m(copied === true ? AVALON_HELP_COPY.copied : AVALON_HELP_COPY.copy)}
              onPress={() =>
                void tryCopyTextWithHaptic(details, { target: "error details" }).then(setCopied)
              }
              fullWidth
            />
            {place === "tab" ? null : (
              <Button
                label={canGoBack ? gt`Go back` : gt`Return home`}
                onPress={leave}
                tone="text"
                fullWidth
              />
            )}
          </View>
          {copied === false ? (
            <Text textRole="footnote" className="max-w-xs text-center text-danger-foreground">
              {m(AVALON_HELP_COPY.copyFailed)}
            </Text>
          ) : null}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

type RouteProps = { readonly route: AvalonNamedRoute };
type ScreenConfig = {
  readonly screen: ComponentType<RouteProps>;
  readonly options?: { readonly presentation?: string };
};

/** Avalon's routes, each inside its own boundary. */
export function withAvalonScreenBoundary(screens: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(screens as Record<string, ScreenConfig>).map(([name, config]) => {
      const place = isPresentedRoute(config.options) ? "sheet" : "page";
      const Guarded = (props: RouteProps) => (
        <AvalonScreenBoundary title={props.route} place={place}>
          {createElement(config.screen, props)}
        </AvalonScreenBoundary>
      );
      return [name, { ...config, screen: Guarded }];
    }),
  );
}
