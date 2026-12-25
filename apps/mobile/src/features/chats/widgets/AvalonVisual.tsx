import { useGT, useMessages } from "gt-react-native";
import { AVALON_VISUAL_HOSTS } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_CARD_COPY } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_CHECK_CONNECTION,
  AVALON_RETRY,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonVisualMoved } from "@t3tools/client-runtime/avalon/react/avalonSettled";
import { useAtomValue } from "@effect/atom-react";
import {
  AssetAttachmentNotFoundError,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonVisualCardState,
  type AvalonVisualHosts,
} from "@t3tools/contracts";
import {
  htmlRenderFileName,
  htmlRenderFrameHeight,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  type HtmlRenderTheme,
} from "@t3tools/shared/htmlRender";
import {
  AVALON_VISUAL_PRELUDE,
  type AvalonVisualMessage,
  avalonVisualSaveFile,
  avalonVisualTapUrl,
  readAvalonVisualMessage,
} from "@t3tools/shared/avalonVisual";
import { avalonVisualSaveBytes } from "@t3tools/shared/avalonVisualSvg";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, AsyncResult } from "effect/reactivity";
import { createContext, memo, type ReactNode, use, useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import {
  downloadAndShareAttachment,
  shareGeneratedAttachment,
} from "../../../lib/attachmentDownload";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { refreshAssetUrl, useAssetUrlState } from "../../../state/assets";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useHtmlRenderTheme } from "../../threads/HtmlRenderWebView";
import { AvalonWorkPrivateMark } from "../components/AvalonWorkPieces";
import { avalonClient } from "../state/avalonClient";
import { fromVisualPage } from "./avalonVisualMessage";
import { AvalonVisualHostAsk } from "./AvalonVisualHostAsk";
import { AvalonVisualOutsideWaits } from "./AvalonVisualOutsideWaits";

// A link request counts only this soon after the reader touched the visual.
const TOUCH_WINDOW_MS = 1500;
const UNAVAILABLE_HEIGHT = 112;
// Kept across remounts, so a card scrolled back into view does not jump or re-prompt.
const measuredHeights = new Map<string, number>();
const sessionVisualTaps = new Map<string, string>();
let mountedFrames = 0;

/** Whether the row holding a frame is on screen; a list row says so, anywhere else it is. */
export const AvalonVisualInView = createContext(true);

const location = (url: string) => url.split(/[?#]/, 1)[0];

function isAllowedVisualRequest(
  request: { readonly url: string; readonly isTopFrame?: boolean },
  expectedUri: string,
): boolean {
  if (request.isTopFrame === false && request.url.startsWith("about:")) return true;
  if (location(request.url) === location(expectedUri)) return true;
  try {
    const actual = new URL(request.url);
    const expected = new URL(expectedUri);
    if (actual.origin !== expected.origin) return false;
    const decode = (path: string) => {
      try {
        return decodeURIComponent(path);
      } catch {
        return path;
      }
    };
    return decode(actual.pathname) === decode(expected.pathname);
  } catch {
    return false;
  }
}
// What a teammate's visual reads for the seal: never asked, since only the owner level can allow.
const NOT_ASKED = Atom.make(AsyncResult.initial<AvalonVisualHosts>());

function readMessage(data: string): AvalonVisualMessage | undefined {
  try {
    return readAvalonVisualMessage(JSON.parse(data));
  } catch {
    return undefined;
  }
}

function postTheme(view: WebView<object> | null, theme: HtmlRenderTheme) {
  view?.injectJavaScript(
    `window.postMessage(${JSON.stringify(htmlRenderThemeMessage(theme))}, "*"); true;`,
  );
}

/**
 * The WebView an agent's page is drawn in. The page is sealed by the policy its URL is served
 * with; here the view refuses to go anywhere but that URL, and a link only ever asks.
 */
function AvalonVisualWebView(props: {
  readonly uri: string;
  readonly title: string;
  readonly onHeight?: (height: number) => void;
  readonly onBlockedHost?: (host: string) => void;
  readonly onWaits?: () => void;
  readonly onShareable?: () => void;
  readonly onLoadError: () => void;
}) {
  const m = useMessages();
  const theme = useHtmlRenderTheme();
  const [initialTheme] = useState(theme);
  const [generation, setGeneration] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const webView = useRef<WebView<object>>(null);
  const crashes = useRef(0);
  // The wrapper reports policy before mounting the child. Android cannot distinguish frames,
  // so a later message from the child must never be able to unlock this WebView.
  const shareable = useRef<boolean | undefined>(undefined);
  const touchedAt = useRef<number | null>(null);
  const asking = useRef(false);
  const shownTheme = useRef<HtmlRenderTheme | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts theme changes into the already loaded WebView
  useEffect(() => {
    if (shownTheme.current === null || shownTheme.current === theme) return;
    shownTheme.current = theme;
    postTheme(webView.current, theme);
  }, [theme]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts live WebViews for the dev-only cost check in Metro's log
  useEffect(() => {
    if (!__DEV__) return;
    mountedFrames += 1;
    console.debug(`[avalon-visual] frames mounted: ${mountedFrames}`);
    return () => {
      mountedFrames -= 1;
      console.debug(`[avalon-visual] frames mounted: ${mountedFrames}`);
    };
  }, []);
  const restart = () => {
    crashes.current += 1;
    if (crashes.current > 1) {
      props.onLoadError();
      return;
    }
    shownTheme.current = null;
    setLoaded(false);
    setGeneration((value) => value + 1);
  };
  // A save counts only after the reader's own touch, like a link; the share sheet is their choice.
  const save = (file: Extract<AvalonVisualMessage, { readonly type: "save" }>) => {
    const touched = touchedAt.current;
    if (touched === null || performance.now() - touched > TOUCH_WINDOW_MS) return;
    touchedAt.current = null;
    const saved = avalonVisualSaveFile(file.name, file.mimeType);
    if (saved === null) return;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
    } catch {
      return;
    }
    const cleaned = avalonVisualSaveBytes(saved.mimeType, bytes);
    if ("error" in cleaned) {
      Dialog.alert(AVALON_CARD_COPY.saveFileFailed, AVALON_CARD_COPY.svgUnsafe(cleaned.error));
      return;
    }
    void shareGeneratedAttachment({
      bytes: cleaned.bytes,
      attachment: { name: saved.name, mimeType: saved.mimeType },
      signal: new AbortController().signal,
    }).then(
      (shared) => {
        if (!shared)
          Dialog.alert(AVALON_CARD_COPY.saveFileFailed, "Sharing is unavailable on this device.");
      },
      () => Dialog.alert(AVALON_CARD_COPY.saveFileFailed, "Sharing didn't finish."),
    );
  };
  const askToOpen = (url: string) => {
    // Any frame can post a message, so a link counts only right after the reader's own touch,
    // and even then it only asks: their tap on the answer is what opens it.
    const touched = touchedAt.current;
    if (asking.current || touched === null || performance.now() - touched > TOUCH_WINDOW_MS) return;
    touchedAt.current = null;
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    Dialog.confirm({
      title: m(AVALON_VISUAL_HOSTS.openLink),
      message: `A link in “${props.title}” goes to:\n\n${url}`,
      confirmText: "Open link",
      onCancel: done,
      onConfirm: () => {
        done();
        void tryOpenExternalUrl(url, "external-link");
      },
    });
  };
  return (
    <View
      style={{ flex: 1 }}
      onTouchStart={() => {
        touchedAt.current = performance.now();
      }}
    >
      <WebView<object>
        key={generation}
        ref={webView}
        source={{ uri: props.uri + htmlRenderThemeFragment(initialTheme) }}
        accessibilityLabel={props.title}
        style={{ flex: 1, backgroundColor: "transparent" }}
        // Every address reaches the check below; the default list hands other schemes to the OS.
        originWhitelist={["*"]}
        // The view and the frame inside it load this visual's own address (including `?frame=1`) and nothing else.
        onShouldStartLoadWithRequest={(request) => isAllowedVisualRequest(request, props.uri)}
        // The server puts the same prelude first in the page; this runs it in every frame below
        // ours too (iOS only). Not in the top frame: the prelude removes frames, ours included.
        injectedJavaScriptBeforeContentLoaded={`if(window.top!==window){${AVALON_VISUAL_PRELUDE}}true;`}
        injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
        mediaCapturePermissionGrantType="deny"
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction
        allowsLinkPreview={false}
        allowFileAccess={false}
        geolocationEnabled={false}
        thirdPartyCookiesEnabled={false}
        sharedCookiesEnabled={false}
        setSupportMultipleWindows={false}
        javaScriptCanOpenWindowsAutomatically={false}
        contentInsetAdjustmentBehavior="never"
        bounces={false}
        scrollEnabled={false}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        overScrollMode="never"
        onMessage={(event) => {
          if (!fromVisualPage(Platform.OS, event.nativeEvent.url, props.uri)) return;
          const message = readMessage(event.nativeEvent.data);
          if (message === undefined) return;
          if (message.type === "height") props.onHeight?.(message.height);
          else if (message.type === "policy") {
            if (shareable.current === undefined) shareable.current = message.shareable;
            if (shareable.current) props.onShareable?.();
          } else if (message.type === "waits") props.onWaits?.();
          else if (message.type === "blocked") props.onBlockedHost?.(message.host);
          else if (!shareable.current) return;
          else if (message.type === "save") save(message);
          else askToOpen(message.url);
        }}
        onLoadEnd={() => {
          setLoaded(true);
          shownTheme.current = theme;
          if (theme !== initialTheme) postTheme(webView.current, theme);
        }}
        onError={props.onLoadError}
        onHttpError={props.onLoadError}
        onContentProcessDidTerminate={restart}
        onRenderProcessGone={restart}
      />
      {loaded ? null : (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <AppActivityIndicator />
        </View>
      )}
    </View>
  );
}

/**
 * The phone's share sheet for the page itself, which offers Save to Files and every app that
 * takes a file. The host keeps the page, not a picture of it, so there is no image to save yet.
 */
function AvalonVisualShare(props: { readonly uri: string; readonly title: string }) {
  const [sharing, setSharing] = useState(false);
  const share = () => {
    setSharing(true);
    downloadAndShareAttachment({
      url: props.uri,
      attachment: { name: htmlRenderFileName(props.title), mimeType: "text/html" },
      signal: new AbortController().signal,
    }).then(
      () => setSharing(false),
      () => {
        setSharing(false);
        Dialog.alert(AVALON_CARD_COPY.saveFileFailed, "Sharing didn't finish.");
      },
    );
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sharing ? "Opening…" : "Save or share"}
      accessibilityState={{ disabled: sharing }}
      disabled={sharing}
      className="size-11 items-center justify-center rounded-full active:opacity-60 disabled:opacity-40"
      onPress={share}
    >
      <SymbolView
        name="square.and.arrow.up"
        size={17}
        tintColorClassName="accent-foreground-secondary"
      />
    </Pressable>
  );
}

/** Why a visual isn't on screen; only `gone` is the host's own answer that there is none. */
type AvalonVisualProblem = "offline" | "failed" | "gone";

type AvalonVisualMint = () => Promise<
  { readonly url: string } | { readonly problem: AvalonVisualProblem }
>;

const isAttachmentGone = Schema.is(AssetAttachmentNotFoundError);

/**
 * How one WebView of a visual recovers: the first load that fails asks for a fresh address by
 * itself, a second one waits for the person, and one that only lost the connection comes back
 * with it.
 */
function useAvalonVisualRecovery(input: {
  readonly mint: AvalonVisualMint;
  /** The address the connection offers now; null while there is none. */
  readonly offered: string | null;
  readonly onAddress: (url: string) => void;
}) {
  const { mint, offered, onAddress } = input;
  const [problem, setProblem] = useState<AvalonVisualProblem | null>(null);
  const [retrying, setRetrying] = useState(false);
  const autoRetried = useRef(false);
  if (problem === "offline" && offered !== null && !retrying) {
    setProblem(null);
    onAddress(offered);
  }
  const retry = async () => {
    setRetrying(true);
    const next = await mint();
    setRetrying(false);
    if ("problem" in next) {
      setProblem(next.problem);
      return;
    }
    setProblem(null);
    onAddress(next.url);
  };
  return {
    problem,
    retrying,
    retry,
    onDrawn: () => {
      autoRetried.current = false;
    },
    onLoadError: () => {
      if (autoRetried.current) {
        setProblem("failed");
        return;
      }
      autoRetried.current = true;
      void retry();
    },
  };
}

function AvalonVisualUnavailable(props: {
  readonly problem: AvalonVisualProblem;
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <View className="flex-1 items-center justify-center gap-2 px-4">
      <Text
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className="text-center text-foreground-muted"
      >
        {props.problem === "gone"
          ? gt`This visual is no longer available.`
          : props.problem === "offline"
            ? m(AVALON_CHECK_CONNECTION)
            : gt`Couldn't load this visual.`}
      </Text>
      {props.problem === "gone" ? null : (
        <View className="items-center">
          <Button
            size="compact"
            tone="outline"
            label={m(AVALON_RETRY)}
            loading={props.retrying}
            onPress={props.onRetry}
          />
        </View>
      )}
    </View>
  );
}

/**
 * The visual on the whole screen, in a WebView of its own: it stays open through a failed load,
 * and nothing it does to recover touches the frame in the chat.
 */
function AvalonVisualFullScreen(props: {
  /** The address to open with. Later ones are signed again for the same page, so they wait. */
  readonly uri: string;
  readonly offered: string | null;
  /** This viewer's own tap on a page that waited. */
  readonly tap: string | null;
  /** Changes when the page must load again: its rule moved, a host was allowed, or it was tapped. */
  readonly generation: number;
  readonly title: string;
  readonly mint: AvalonVisualMint;
  readonly onClose: () => void;
  readonly onDrawn: () => void;
  readonly onWaits: () => void;
  readonly onBlockedHost: (host: string) => void;
  readonly waiting: boolean;
  /** What the page asks of the reader, under it. */
  readonly asks: ReactNode;
}) {
  const gt = useGT();
  const [uri, setUri] = useState(props.uri);
  const [attempt, setAttempt] = useState(0);
  const load = `${props.generation}:${attempt}`;
  const [shareable, setShareable] = useState<string | null>(null);
  const recovery = useAvalonVisualRecovery({
    mint: props.mint,
    offered: props.offered,
    onAddress: (next) => {
      setUri(next);
      setAttempt((value) => value + 1);
    },
  });
  const drawn = recovery.problem === null && !recovery.retrying;
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={props.onClose}
    >
      {/* A Modal is its own native hierarchy, so it measures its own safe area. */}
      <SafeAreaProvider style={{ flex: 1 }}>
        <View accessibilityViewIsModal className="flex-1 bg-screen">
          <SafeAreaView style={{ flex: 1 }}>
            <View className="flex-row items-center gap-3 border-b border-border px-4 py-3">
              <Text
                textRole="headline"
                numberOfLines={1}
                className="min-w-0 flex-1 text-foreground"
              >
                {props.title}
              </Text>
              {drawn && shareable === load && !props.waiting ? (
                <AvalonVisualShare uri={uri} title={props.title} />
              ) : null}
              <Pressable accessibilityRole="button" hitSlop={12} onPress={props.onClose}>
                <Text textRole="body" className="font-t3-medium text-primary">
                  {gt`Close`}
                </Text>
              </Pressable>
            </View>
            <View className="flex-1 px-4 py-3">
              {recovery.problem !== null ? (
                <AvalonVisualUnavailable
                  problem={recovery.problem}
                  retrying={recovery.retrying}
                  onRetry={() => void recovery.retry()}
                />
              ) : recovery.retrying ? (
                <View className="flex-1 items-center justify-center">
                  <AppActivityIndicator />
                </View>
              ) : (
                <AvalonVisualWebView
                  key={load}
                  uri={avalonVisualTapUrl(uri, props.tap)}
                  title={props.title}
                  onHeight={() => {
                    recovery.onDrawn();
                    props.onDrawn();
                  }}
                  onShareable={() => setShareable(load)}
                  onWaits={props.onWaits}
                  onBlockedHost={props.onBlockedHost}
                  onLoadError={recovery.onLoadError}
                />
              )}
            </View>
            {!drawn || props.asks === null ? null : (
              <View className="border-t border-border px-4 py-2.5">{props.asks}</View>
            )}
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}

/**
 * A visual an agent sent: its title and the way to full screen are the app's, and the page sits
 * in a WebView below them, so nothing the page draws can pass for a card of the app's own.
 */
export const AvalonVisual = memo(function AvalonVisual(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly visual: AvalonVisualCardState & {
    readonly heights?: ReadonlyArray<readonly [number, number]> | undefined;
  };
}) {
  const { attachmentId, title } = props.visual;
  const resource = {
    _tag: "attachment" as const,
    attachmentId,
    fileName: htmlRenderFileName(title),
    mimeType: "text/html",
    disposition: "inline" as const,
  };
  const asset = useAssetUrlState(props.environmentId, resource);
  const offered = asset._tag === "Success" ? asset.url : null;
  const mint: AvalonVisualMint = () =>
    refreshAssetUrl(props.environmentId, resource).then(
      (url) => (url === null ? { problem: "offline" } : { url }),
      (cause: unknown) => ({ problem: isAttachmentGone(cause) ? "gone" : "failed" }),
    );
  // Signed URLs are re-minted periodically; following them would reload the page.
  const [uri, setUri] = useState<string | null>(null);
  // This viewer's own tap on a page that waits; kept for this session so switching chats never re-prompts.
  const [tap, setTap] = useState<string | null>(() => sessionVisualTaps.get(attachmentId) ?? null);
  const shown = uri === null ? null : avalonVisualTapUrl(uri, tap);
  if (uri === null && offered !== null) setUri(offered);
  // `generation` loads the page again wherever it is drawn; `attempt` only this frame.
  const [generation, setGeneration] = useState(0);
  const reload = () => setGeneration((value) => value + 1);
  const [attempt, setAttempt] = useState(0);
  const load = `${uri}:${generation}:${attempt}`;
  const recovery = useAvalonVisualRecovery({
    mint,
    offered,
    onAddress: (next) => {
      setUri(next);
      setAttempt((value) => value + 1);
    },
  });
  // An address that never came is a failure too, before any page had the chance to load.
  const problem =
    recovery.problem ??
    (uri !== null || asset._tag !== "Failure"
      ? null
      : asset.reason === "disconnected"
        ? "offline"
        : "failed");
  const [width, setWidth] = useState(0);
  const [contentHeight, setContentHeight] = useState(() => measuredHeights.get(attachmentId));
  const [expanded, setExpanded] = useState(false);
  // One request line at a time; once the reader says not now, this visual asks no more.
  const [blocked, setBlocked] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);
  // Served waiting for a tap: local content is already shown under hosts=[] CSP; this footer
  // appears only if the page actually attempted a blocked external load.
  const [waits, setWaits] = useState(false);
  // Local charts may never request an outside host, so silence is not permission to share.
  const [shareable, setShareable] = useState<string | null>(null);
  const canShare = shareable === load && !waits;
  const [opening, setOpening] = useState(false);
  const notice = (
    <AvalonVisualOutsideWaits
      environmentId={props.environmentId}
      orgId={props.orgId}
      attachmentId={attachmentId}
      opening={opening}
      onLoaded={(next) => {
        if (next !== null) sessionVisualTaps.set(attachmentId, next);
        setTap(next);
        setWaits(false);
        setOpening(true);
        // The same address now answers with the page's outside sources.
        reload();
      }}
    />
  );
  // The company's chart rule moved (sealed, or a website taken off): the page loads again, so an
  // open one is held to the new rule without anyone reloading.
  const ruleMoves = useAtomValue(
    avalonClient.visualRuleMoves({
      environmentId: props.environmentId,
      input: { orgId: props.orgId },
    }),
  );
  const [ruleSeen, setRuleSeen] = useState(ruleMoves);
  if (ruleMoves !== ruleSeen) {
    setRuleSeen(ruleMoves);
    reload();
  }
  const canAllow = useAtomValue(avalonClient.visualHostAllow.permissionAtom(props.environmentId));
  const allow = useAtomCommand(avalonClient.visualHostAllow, { reportFailure: false });
  // Open visuals load what they ask for, so only a sealed one has anything to ask.
  const seal = useAtomValue(
    canAllow
      ? avalonClient.visualHosts({
          environmentId: props.environmentId,
          input: { orgId: props.orgId },
        })
      : NOT_ASKED,
  );
  const sealed = Option.getOrNull(AsyncResult.value(seal))?.sealed === true;
  const asking = canAllow && sealed && blocked !== null;
  // While its own ask is open, this frame keeps its height: its page could slide the tap.
  const frozen = asking;
  const [wasFrozen, setWasFrozen] = useState(frozen);
  if (frozen !== wasFrozen) {
    setWasFrozen(frozen);
    if (!frozen) setContentHeight(measuredHeights.get(attachmentId));
  }
  const frameHeight = htmlRenderFrameHeight(
    {
      attachmentId,
      title,
      height: props.visual.height,
      ...(props.visual.heights === undefined ? {} : { heights: props.visual.heights }),
    },
    width,
    contentHeight,
  );
  // A short chart's box still holds the reason and its button when there is no page to show.
  const height = problem === null ? frameHeight : Math.max(frameHeight, UNAVAILABLE_HEIGHT);
  useAvalonVisualMoved(height);
  const showing = uri !== null && problem === null && !recovery.retrying;
  // A frame off screen gives back its WebView; its box keeps the height, so nothing moves. It
  // comes back on the address minted since, as the one it first loaded may have expired.
  const inView = use(AvalonVisualInView);
  if (!inView && offered !== null && uri !== null && uri !== offered) setUri(offered);
  // Both frames of a visual, in the chat and on the whole screen, answer to these.
  const onWaits = () => {
    // Served waiting (an external load was blocked under hosts=[] CSP): offer the tap.
    setWaits(true);
    setOpening(false);
  };
  const onBlockedHost = (host: string) => {
    // A waiting page asks for nothing: its own tap is what lets it load.
    if (!declined && !waits) setBlocked((held) => held ?? host);
  };
  const asks =
    waits || opening ? (
      notice
    ) : asking && blocked !== null ? (
      <AvalonVisualHostAsk
        key={blocked}
        host={blocked}
        frameHeight={height}
        allow={async (host) => {
          const result = await allow({
            environmentId: props.environmentId,
            input: { orgId: props.orgId, host },
          });
          return AsyncResult.isSuccess(result)
            ? { ok: true }
            : { cause: AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null };
        }}
        onAllowed={() => {
          setBlocked(null);
          // The same address now answers with the wider policy.
          reload();
        }}
        onDecline={() => {
          setBlocked(null);
          setDeclined(true);
        }}
      />
    ) : null;
  return (
    <View className="w-full gap-2 py-1">
      <View className="flex-row items-center gap-1">
        <Text textRole="headline" numberOfLines={2} className="min-w-0 flex-1 text-foreground">
          {title}
        </Text>
        {props.visual.sensitive === true ? <AvalonWorkPrivateMark label="" /> : null}
        {showing && canShare ? <AvalonVisualShare uri={uri} title={title} /> : null}
        {showing ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Full screen"
            className="size-11 items-center justify-center rounded-full active:opacity-60"
            onPress={() => setExpanded(true)}
          >
            <SymbolView
              name="arrow.up.left.and.arrow.down.right"
              size={16}
              tintColorClassName="accent-foreground-secondary"
            />
          </Pressable>
        ) : null}
      </View>
      <View style={{ height }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        {showing && !inView ? null : showing ? (
          <View style={{ flex: 1 }}>
            <AvalonVisualWebView
              key={load}
              uri={shown!}
              title={title}
              onHeight={(next) => {
                recovery.onDrawn();
                measuredHeights.set(attachmentId, next);
                if (!frozen) setContentHeight(next);
                setOpening(false);
              }}
              onShareable={() => setShareable(load)}
              onWaits={onWaits}
              onBlockedHost={onBlockedHost}
              onLoadError={recovery.onLoadError}
            />
          </View>
        ) : problem !== null ? (
          <AvalonVisualUnavailable
            problem={problem}
            retrying={recovery.retrying}
            onRetry={() => void recovery.retry()}
          />
        ) : (
          <View className="flex-1 items-center justify-center">
            <AppActivityIndicator />
          </View>
        )}
      </View>
      {showing ? asks : null}
      {expanded && uri !== null ? (
        <AvalonVisualFullScreen
          uri={offered ?? uri}
          offered={offered}
          tap={tap}
          generation={generation}
          title={title}
          mint={mint}
          onClose={() => setExpanded(false)}
          onDrawn={() => setOpening(false)}
          onWaits={onWaits}
          onBlockedHost={onBlockedHost}
          waiting={waits || opening}
          asks={asks}
        />
      ) : null}
    </View>
  );
});
