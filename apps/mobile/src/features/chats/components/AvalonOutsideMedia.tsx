import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_OUTSIDE_MEDIA_COPY,
  avalonOutsideMediaAsk,
  avalonOutsideMediaCanRetry,
  avalonOutsideMediaPlan,
  avalonOutsideMediaProblem,
  type AvalonOutsideMediaPlan,
  type AvalonOutsideMediaProblem,
} from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import { videoMimeType } from "@t3tools/shared/video";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { use, useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { MediaVideoPlayer } from "../../../components/MediaVideoPlayer";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { usePreparedConnection } from "../../../state/session";
import { useAtomQueryRunner } from "../../../state/use-atom-query-runner";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { AudioFilePreview } from "../../files/AudioFilePreview";
import { ThreadMarkdownImageView } from "../../threads/ThreadMarkdownImage";
import { avalonClient } from "../state/avalonClient";
import { AvalonAddressText, avalonOutsideAddress } from "./AvalonOutsideCard";
import { AvalonOutsideRefused } from "./AvalonOutsideRefused";
import { AvalonOutsideMediaPlaceContext } from "./avalonOutsidePlace";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

export { AvalonOutsideMediaPlaceContext };

const NO_URL = Atom.make(AsyncResult.initial<never, never>(false));

type OwnServerUrl =
  | { readonly _tag: "waiting" }
  /** Waits for a person's tap before anything is asked or loaded. */
  | { readonly _tag: "waits" }
  | { readonly _tag: "ready"; readonly url: string }
  | { readonly _tag: "refused"; readonly problem: AvalonOutsideMediaProblem };

/**
 * The server that fetches for this screen: the place's own, the screen's (a pull request's),
 * else the first connected one. Any of the person's servers fetches the same public address.
 */
function useOwnServer(screen: EnvironmentId | null | undefined): EnvironmentId | null {
  const scope = use(AvalonOutsideMediaPlaceContext);
  const environments = useWorkspaceEnvironments();
  return (
    scope.environmentId ??
    screen ??
    environments.find((one) => one.connectionState === "connected")?.environmentId ??
    null
  );
}

function refusalOf(cause: Cause.Cause<unknown>): AvalonOutsideMediaProblem {
  const reason = (Cause.squash(cause) as { readonly reason?: string } | null)?.reason;
  return reason === "not_allowed" ? "notPublic" : reason === "not_found" ? "gone" : "unreachable";
}

function useOwnServerUrl(
  environmentId: EnvironmentId | null,
  plan: AvalonOutsideMediaPlan | null,
  tapped: boolean,
): OwnServerUrl {
  const connection = usePreparedConnection(environmentId);
  const base = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const input = avalonOutsideMediaAsk(plan, tapped);
  const result = useAtomValue(
    input !== null && environmentId !== null
      ? avalonClient.outsideMediaUrl({ environmentId, input })
      : NO_URL,
  );
  if (plan === null || environmentId === null) return { _tag: "refused", problem: "unreachable" };
  if (plan._tag === "refused") return plan;
  if (plan._tag === "hold") return { _tag: "waiting" };
  if (plan._tag === "tap" && !tapped) return { _tag: "waits" };
  const relative =
    plan._tag === "listed"
      ? plan.url
      : AsyncResult.isSuccess(result)
        ? (result.value.url ?? null)
        : null;
  if (relative === null) {
    // Our server listed it as waiting for a tap: it signed nothing.
    if (AsyncResult.isSuccess(result)) return { _tag: "waits" };
    return AsyncResult.isFailure(result)
      ? { _tag: "refused", problem: refusalOf(result.cause) }
      : { _tag: "waiting" };
  }
  const url = base === null ? null : resolveAssetUrl(base, relative);
  return url === null ? { _tag: "waiting" } : { _tag: "ready", url };
}

/** Our server's status for an address that failed to show; `null` when it can't be read. */
async function ownServerStatus(
  url: string,
  method: "GET" | "HEAD" = "GET",
): Promise<number | null> {
  const controller = new AbortController();
  try {
    const response = await globalThis.fetch(url, { method, signal: controller.signal });
    return response.status;
  } catch {
    return null;
  } finally {
    controller.abort();
  }
}

/** An outside picture's own-server address; empty, which requests nothing, when there is none. */
type AvalonOutsideInlineSource = {
  readonly uri: string;
  /** Why there is none; absent while it only waits for a tap or for its message to be sent. */
  readonly problem?: AvalonOutsideMediaProblem;
};
const NO_REQUEST: AvalonOutsideInlineSource = { uri: "" };

/**
 * The source for an outside picture inside a sentence, which the native view fetches itself: our
 * server's address when it may load now, or once tapped, else an empty source that requests
 * nothing, with the reason when that isn't only a wait. The answer is kept, a failure too, so a
 * person's own try asks `again`.
 */
export function useAvalonOutsideInlineSource(screen: EnvironmentId | null | undefined) {
  const scope = use(AvalonOutsideMediaPlaceContext);
  const environmentId = useOwnServer(screen);
  const connection = usePreparedConnection(environmentId);
  const base = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const ask = useAtomQueryRunner(avalonClient.outsideMediaUrl, { reportFailure: false });
  const askAgain = useAtomQueryRunner(avalonClient.outsideMediaUrl, {
    reportFailure: false,
    refresh: true,
  });
  return async (
    href: string,
    { tapped = false, again = false }: { readonly tapped?: boolean; readonly again?: boolean } = {},
  ): Promise<AvalonOutsideInlineSource> => {
    const plan = avalonOutsideMediaPlan(scope.place, href);
    if (plan._tag === "refused") return { uri: "", problem: plan.problem };
    if (environmentId === null || base === null) return { uri: "", problem: "unreachable" };
    const input = avalonOutsideMediaAsk(plan, tapped);
    if (plan._tag !== "listed" && input === null) return NO_REQUEST;
    let relative = plan._tag === "listed" ? plan.url : undefined;
    if (input !== null) {
      const result = await (again ? askAgain : ask)({ environmentId, input });
      if (result._tag === "Failure") return { uri: "", problem: refusalOf(result.cause) };
      relative = result.value.url;
      // Our server lists it as waiting for a tap; a tapped ask it signs nothing for has failed.
      if (relative === undefined && !tapped) return NO_REQUEST;
    }
    const uri = relative === undefined ? null : resolveAssetUrl(base, relative);
    return uri === null ? { uri: "", problem: "unreachable" } : { uri };
  };
}

/** Outside media its tap would load: its words, why it waits, and the whole address. */
function AvalonOutsideWaits(props: {
  readonly address: string;
  readonly label: string;
  readonly kind: "image" | "video" | "audio";
  readonly onLoad: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={gt`Loads it through Avalon Flow`}
      onPress={props.onLoad}
      className="flex-row items-center gap-3 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
    >
      <SymbolView
        name={props.kind === "image" ? "photo" : "play"}
        size={16}
        tintColorClassName="accent-icon-subtle"
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="footnote" className="text-foreground">
          {props.label}
        </Text>
        <Text textRole="caption" className="text-foreground-muted">
          {m(AVALON_OUTSIDE_MEDIA_COPY.waits)}
        </Text>
        <AvalonAddressText address={avalonOutsideAddress(props.address)} />
        <Text textRole="footnote" className="font-semibold text-primary-text">
          {m(AVALON_OUTSIDE_MEDIA_COPY.load[props.kind])}
        </Text>
      </View>
    </Pressable>
  );
}

function kindOf(address: string): "image" | "video" | "audio" {
  const name = address.split(/[?#]/, 1)[0] ?? address;
  if (videoMimeType({ name, mimeType: "" }) !== null) return "video";
  return mediaKindFromPath(name) === "audio" ? "audio" : "image";
}

/**
 * An outside picture or video on a line of its own, loaded through our own server. One an agent
 * composed after reading outside content waits for a tap; one our server can't send shows its
 * address and why. Audio has no inline player on the phone, so it shows as its address to open.
 */
export function AvalonOutsideMediaView(props: {
  readonly address: string;
  readonly label: string;
  readonly kind?: "image" | "video";
  /** The screen's own server, when it has one. */
  readonly environmentId?: EnvironmentId | null;
}) {
  const scope = use(AvalonOutsideMediaPlaceContext);
  const environmentId = useOwnServer(props.environmentId);
  const connection = usePreparedConnection(environmentId);
  const base = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const ask = useAtomQueryRunner(avalonClient.outsideMediaUrl, {
    reportFailure: false,
    refresh: true,
  });
  const [renewed, setRenewed] = useState<string | null>(null);
  const [retried, setRetried] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [tapped, setTapped] = useState(false);
  const [failed, setFailed] = useState<{
    readonly url: string;
    readonly problem: AvalonOutsideMediaProblem;
  } | null>(null);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const plan = avalonOutsideMediaPlan(scope.place, props.address);
  const source = useOwnServerUrl(environmentId, plan, tapped);
  const kind = props.kind ?? kindOf(props.address);
  const url = renewed ?? (source._tag === "ready" ? source.url : null);

  const problem =
    source._tag === "refused"
      ? source.problem
      : url !== null && failed !== null && failed.url === url
        ? failed.problem
        : null;
  // What a fresh address is asked with, as the message or screen asks it.
  const input = avalonOutsideMediaAsk(
    plan._tag === "listed" && scope.place._tag === "message"
      ? avalonOutsideMediaPlan({ ...scope.place, items: undefined }, props.address)
      : plan,
    tapped,
  );
  const askFresh = async (): Promise<string | null> => {
    if (environmentId === null || base === null || input === null) return null;
    const result = await ask({ environmentId, input });
    const relative = result._tag === "Success" ? result.value.url : undefined;
    const fresh = relative === undefined ? null : resolveAssetUrl(base, relative);
    if (fresh !== null) setRenewed(fresh);
    return fresh;
  };
  const retry = async () => {
    setRetrying(true);
    const fresh = await askFresh();
    setRetrying(false);
    // The reason stays under it while our server still has nothing to send.
    if (fresh === null) return;
    setFailed(null);
    setRetried(false);
  };
  if (problem !== null)
    return (
      <AvalonOutsideRefused
        address={props.address}
        label={props.label}
        problem={problem}
        retry={
          avalonOutsideMediaCanRetry(problem) &&
          environmentId !== null &&
          base !== null &&
          input !== null
            ? { busy: retrying, onPress: () => void retry() }
            : undefined
        }
      />
    );
  if (source._tag === "waits")
    return (
      <AvalonOutsideWaits
        address={props.address}
        label={props.label}
        kind={kind}
        onLoad={() => setTapped(true)}
      />
    );
  // A signed address that expired is asked for again by itself, once.
  const renew = async (): Promise<string | null> => {
    if (retried) return null;
    setRetried(true);
    return askFresh();
  };
  /** The address to play or open now: this one, or a fresh one when it expired. */
  const current = async (): Promise<string | null> => {
    if (url === null) return null;
    const status = await ownServerStatus(url, "HEAD");
    const found = avalonOutsideMediaProblem(status);
    if (status !== null && status >= 200 && status < 300) return url;
    const fresh = found === "gone" ? await renew() : null;
    if (fresh === null) setFailed({ url, problem: found });
    return fresh;
  };
  const onFailed = async () => {
    if (url === null) return;
    const found = avalonOutsideMediaProblem(await ownServerStatus(url));
    if (found === "gone" && (await renew()) !== null) return;
    setFailed({ url, problem: found });
  };
  if (kind === "audio")
    return (
      <AvalonOutsideAudio
        environmentId={environmentId}
        address={props.address}
        label={props.label}
        open={url === null ? null : current}
      />
    );
  if (kind === "video")
    return (
      <MediaVideoPlayer
        uri={url}
        resolvePlaybackUri={current}
        name={props.label}
        thumbnailKey={props.address}
        unavailable={false}
      />
    );
  return (
    <>
      <ThreadMarkdownImageView
        uri={url}
        sourceKey={props.address}
        unavailable={false}
        alt={props.label}
        onPressPreview={setPreview}
        onFailed={() => void onFailed()}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </>
  );
}

/**
 * An outside audio file, served by our server: a row that plays it in the app's own player, so
 * the signed address never leaves the app.
 */
function AvalonOutsideAudio(props: {
  readonly environmentId: EnvironmentId | null;
  readonly address: string;
  readonly label: string;
  /** The address to play, fresh if the one signed expired; `null` while it is signed. */
  readonly open: (() => Promise<string | null>) | null;
}) {
  const grows = useAvalonTextGrows();
  const gt = useGT();
  const { open } = props;
  const [playing, setPlaying] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState(false);
  const busy = open === null || opening;
  const play = async () => {
    if (open === null || opening) return;
    setOpening(true);
    const url = await open();
    setOpening(false);
    if (url !== null) setPlaying(url);
  };
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityHint={gt`Plays it through Avalon Flow`}
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={() => void play()}
        className="flex-row items-center gap-3 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
      >
        <View className="size-4 items-center justify-center">
          {busy ? (
            <AppActivityIndicator size="small" />
          ) : (
            <SymbolView name="play" size={16} tintColorClassName="accent-icon-subtle" />
          )}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="footnote" className="text-foreground">
            {props.label}
          </Text>
          {busy ? (
            <Text textRole="caption" className="text-foreground-muted">
              {gt`Loading…`}
            </Text>
          ) : null}
          <AvalonAddressText address={avalonOutsideAddress(props.address)} />
        </View>
      </Pressable>
      {playing === null ? null : (
        <Modal
          visible
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setPlaying(null)}
        >
          {/* A Modal is its own native hierarchy, so it measures its own safe area. */}
          <SafeAreaProvider style={{ flex: 1 }}>
            <View accessibilityViewIsModal className="flex-1 bg-sheet">
              <SafeAreaView style={{ flex: 1 }}>
                <View className="flex-row items-center gap-3 border-b border-border px-4 py-3">
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text
                      textRole="headline"
                      numberOfLines={avalonLines(1, grows)}
                      className="text-foreground"
                    >
                      {props.label}
                    </Text>
                    <AvalonAddressText address={avalonOutsideAddress(props.address)} />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={12}
                    onPress={() => setPlaying(null)}
                  >
                    <Text textRole="body" className="font-t3-medium text-primary-text">
                      {gt`Close`}
                    </Text>
                  </Pressable>
                </View>
                <AudioFilePreview
                  key={`${attempt}:${playing}`}
                  uri={playing}
                  environmentId={props.environmentId}
                  onRetry={() => {
                    setAttempt((count) => count + 1);
                    void play();
                  }}
                  failedText={gt`This audio could not be played.`}
                />
              </SafeAreaView>
            </View>
          </SafeAreaProvider>
        </Modal>
      )}
    </>
  );
}
