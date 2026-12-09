import { useAtomValue } from "@effect/atom-react";
import {
  KIN_OUTSIDE_MEDIA_COPY,
  kinOutsideMediaPlan,
  kinOutsideMediaProblem,
  type KinOutsideMediaPlan,
  type KinOutsideMediaProblem,
} from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import type { EnvironmentId } from "@t3tools/contracts";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import { videoMimeType } from "@t3tools/shared/video";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { use, useState } from "react";
import { Pressable, View } from "react-native";

import { MediaVideoPlayer } from "../../../components/MediaVideoPlayer";
import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { FilePreviewModal, type FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { usePreparedConnection } from "../../../state/session";
import { useAtomQueryRunner } from "../../../state/use-atom-query-runner";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { ThreadMarkdownImageView } from "../../threads/ThreadMarkdownImage";
import { kinFromOutside } from "../kinFromOutside";
import { kinClient } from "../state/kinClient";
import { KinAddressText, kinOutsideAddress } from "./KinOutsideCard";
import { KinOutsideMediaPlaceContext } from "./kinOutsidePlace";

export { KinOutsideMediaPlaceContext };

const NO_URL = Atom.make(AsyncResult.initial<never, never>(false));

type OwnServerUrl =
  | { readonly _tag: "waiting" }
  | { readonly _tag: "ready"; readonly url: string; readonly load: "auto" | "tap" }
  | { readonly _tag: "refused"; readonly problem: KinOutsideMediaProblem };

/**
 * The server that fetches for this screen: the place's own, the screen's (a pull request's),
 * else the first connected one. Any of the person's servers fetches the same public address.
 */
function useOwnServer(screen: EnvironmentId | null | undefined): EnvironmentId | null {
  const scope = use(KinOutsideMediaPlaceContext);
  const environments = useWorkspaceEnvironments();
  return (
    scope.environmentId ??
    screen ??
    environments.find((one) => one.connectionState === "connected")?.environmentId ??
    null
  );
}

function refusalOf(cause: Cause.Cause<unknown>): KinOutsideMediaProblem {
  const reason = (Cause.squash(cause) as { readonly reason?: string } | null)?.reason;
  return reason === "not_allowed" ? "notPublic" : reason === "not_found" ? "gone" : "unreachable";
}

function useOwnServerUrl(
  environmentId: EnvironmentId | null,
  plan: KinOutsideMediaPlan | null,
): OwnServerUrl {
  const connection = usePreparedConnection(environmentId);
  const base = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const result = useAtomValue(
    plan?._tag === "ask" && environmentId !== null
      ? kinClient.outsideMediaUrl({ environmentId, input: plan.input })
      : NO_URL,
  );
  if (plan === null || environmentId === null) return { _tag: "refused", problem: "unreachable" };
  if (plan._tag === "refused") return plan;
  if (plan._tag === "hold") return { _tag: "waiting" };
  const relative =
    plan._tag === "listed"
      ? { url: plan.url, load: plan.load }
      : AsyncResult.isSuccess(result)
        ? { url: result.value.url, load: result.value.load }
        : null;
  if (relative === null) {
    return AsyncResult.isFailure(result)
      ? { _tag: "refused", problem: refusalOf(result.cause) }
      : { _tag: "waiting" };
  }
  const url = base === null ? null : resolveAssetUrl(base, relative.url);
  return url === null ? { _tag: "waiting" } : { _tag: "ready", url, load: relative.load };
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

const NO_REQUEST = { uri: "" };

/**
 * The source for an outside picture inside a sentence, which the native view fetches itself: our
 * server's address when it may load now, else an empty source that requests nothing.
 */
export function useKinOutsideInlineSource(screen: EnvironmentId | null | undefined) {
  const scope = use(KinOutsideMediaPlaceContext);
  const environmentId = useOwnServer(screen);
  const connection = usePreparedConnection(environmentId);
  const base = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const ask = useAtomQueryRunner(kinClient.outsideMediaUrl, { reportFailure: false });
  return async (href: string) => {
    const plan = kinOutsideMediaPlan(scope.place, href);
    if (environmentId === null || base === null) return NO_REQUEST;
    const signed =
      plan._tag === "listed"
        ? plan
        : plan._tag === "ask"
          ? await ask({ environmentId, input: plan.input }).then((result) =>
              result._tag === "Success" ? result.value : null,
            )
          : null;
    if (signed === null || signed.load !== "auto") return NO_REQUEST;
    const uri = resolveAssetUrl(base, signed.url);
    return uri === null ? NO_REQUEST : { uri };
  };
}

/** Outside media its tap would load: its words, why it waits, and the whole address. */
function KinOutsideWaits(props: {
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
          {m(KIN_OUTSIDE_MEDIA_COPY.waits)}
        </Text>
        <KinAddressText address={kinOutsideAddress(props.address)} />
        <Text textRole="footnote" className="font-semibold text-accent">
          {m(KIN_OUTSIDE_MEDIA_COPY.load[props.kind])}
        </Text>
      </View>
    </Pressable>
  );
}

/** Outside media our server didn't send: its words, the reason, and its address to open. */
function KinOutsideRefused(props: {
  readonly address: string;
  readonly label: string;
  readonly problem: KinOutsideMediaProblem;
}) {
  const m = useMessages();
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.label}
      accessibilityHint={gt`Opens the address in your browser`}
      onPress={() => void tryOpenWebLink(kinOutsideAddress(props.address))}
      className="gap-0.5 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
    >
      <Text textRole="footnote" className="text-accent">
        {props.label}
      </Text>
      <KinAddressText address={kinOutsideAddress(props.address)} />
      <Text textRole="caption" className="text-foreground-muted">
        {m(KIN_OUTSIDE_MEDIA_COPY.problem[props.problem])}
      </Text>
    </Pressable>
  );
}

function kindOf(address: string): "image" | "video" | "audio" {
  const name = address.split(/[?#]/, 1)[0] ?? address;
  if (videoMimeType({ name, mimeType: "" }) !== null) return "video";
  return mediaKindFromPath(name) === "audio" ? "audio" : "image";
}

/** A pull request's outside picture or video from our own server, or null for one of its own. */
export function kinOutsidePullRequestMedia(
  pullRequest: { readonly environmentId: EnvironmentId } | null,
  props: {
    readonly url: string;
    readonly caption?: string | undefined;
    readonly kind: "image" | "video" | "unknown";
  },
) {
  if (!kinFromOutside(props.url, pullRequest !== null)) return null;
  return (
    <KinOutsideMediaView
      address={props.url}
      label={props.caption || props.url}
      {...(props.kind === "unknown" ? {} : { kind: props.kind })}
      environmentId={pullRequest?.environmentId}
    />
  );
}

/**
 * An outside picture or video on a line of its own, loaded through our own server. One an agent
 * composed after reading outside content waits for a tap; one our server can't send shows its
 * address and why. Audio has no inline player on the phone, so it shows as its address to open.
 */
export function KinOutsideMediaView(props: {
  readonly address: string;
  readonly label: string;
  readonly kind?: "image" | "video";
  /** The screen's own server, when it has one (a pull request's). */
  readonly environmentId?: EnvironmentId | null;
}) {
  const scope = use(KinOutsideMediaPlaceContext);
  const environmentId = useOwnServer(props.environmentId);
  const connection = usePreparedConnection(environmentId);
  const base = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const ask = useAtomQueryRunner(kinClient.outsideMediaUrl, {
    reportFailure: false,
    refresh: true,
  });
  const [renewed, setRenewed] = useState<string | null>(null);
  const [retried, setRetried] = useState(false);
  const [tapped, setTapped] = useState(false);
  const [failed, setFailed] = useState<{
    readonly url: string;
    readonly problem: KinOutsideMediaProblem;
  } | null>(null);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const plan = kinOutsideMediaPlan(scope.place, props.address);
  const source = useOwnServerUrl(environmentId, plan);
  const kind = props.kind ?? kindOf(props.address);
  const url = renewed ?? (source._tag === "ready" ? source.url : null);

  const problem =
    source._tag === "refused"
      ? source.problem
      : url !== null && failed !== null && failed.url === url
        ? failed.problem
        : null;
  if (problem !== null)
    return <KinOutsideRefused address={props.address} label={props.label} problem={problem} />;
  if (source._tag === "ready" && source.load === "tap" && !tapped)
    return (
      <KinOutsideWaits
        address={props.address}
        label={props.label}
        kind={kind}
        onLoad={() => setTapped(true)}
      />
    );
  // A signed address that expired is asked for again, once, as the message or screen asks it.
  const renew = async (): Promise<string | null> => {
    if (retried || environmentId === null || base === null) return null;
    const again =
      plan._tag === "ask"
        ? plan
        : plan._tag === "listed" && scope.place._tag === "message"
          ? kinOutsideMediaPlan({ ...scope.place, items: undefined }, props.address)
          : null;
    if (again?._tag !== "ask") return null;
    setRetried(true);
    const result = await ask({ environmentId, input: again.input });
    const fresh = result._tag === "Success" ? resolveAssetUrl(base, result.value.url) : null;
    if (fresh !== null) setRenewed(fresh);
    return fresh;
  };
  /** The address to play or open now: this one, or a fresh one when it expired. */
  const current = async (): Promise<string | null> => {
    if (url === null) return null;
    const status = await ownServerStatus(url, "HEAD");
    const found = kinOutsideMediaProblem(status);
    if (status !== null && status >= 200 && status < 300) return url;
    const fresh = found === "gone" ? await renew() : null;
    if (fresh === null) setFailed({ url, problem: found });
    return fresh;
  };
  const onFailed = async () => {
    if (url === null) return;
    const found = kinOutsideMediaProblem(await ownServerStatus(url));
    if (found === "gone" && (await renew()) !== null) return;
    setFailed({ url, problem: found });
  };
  if (kind === "audio")
    return (
      <KinOutsideAudio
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

/** An outside audio file, served by our server: a row that opens it in the system player. */
function KinOutsideAudio(props: {
  readonly address: string;
  readonly label: string;
  /** The address to open, fresh if the one signed expired; `null` while it is signed. */
  readonly open: (() => Promise<string | null>) | null;
}) {
  const gt = useGT();
  const { open } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={gt`Plays it through Avalon Flow`}
      onPress={
        open === null
          ? undefined
          : () =>
              void open().then((url) => {
                if (url !== null) void tryOpenWebLink(url);
              })
      }
      className="flex-row items-center gap-3 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
    >
      <SymbolView name="play" size={16} tintColorClassName="accent-icon-subtle" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="footnote" className="text-foreground">
          {props.label}
        </Text>
        <KinAddressText address={kinOutsideAddress(props.address)} />
      </View>
    </Pressable>
  );
}

/**
 * A tool's logo, or `null` for the plain tool glyph when it is from outside: no message holds that
 * address for our server to check it against. The app's own icons pass through as they are.
 */
export function kinOutsideIcon(src: string, own: boolean): string | null {
  return !own && kinFromOutside(src, false) ? null : src;
}
