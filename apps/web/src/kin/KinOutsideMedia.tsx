import { useAtomValue } from "@effect/atom-react";
import { kinImageText } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  KIN_OUTSIDE_MEDIA_COPY,
  kinOutsideFaviconPlan,
  kinOutsideMediaAsk,
  kinOutsideMediaPlan,
  kinOutsideMediaProblem,
  type KinOutsideMediaPlace,
  type KinOutsideMediaPlan,
  type KinOutsideMediaProblem,
} from "@t3tools/client-runtime/kin/kinOutsideMedia";
import type { MarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import { mediaUrlReference } from "@t3tools/client-runtime/media-reference";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { kinLookupOutsideMedia, type EnvironmentId } from "@t3tools/contracts";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import {
  kinLoadsFromOutside,
  kinResolvedAddress,
  kinUserInfo,
} from "@t3tools/shared/kinOutsideAddress";
import * as Cause from "effect/Cause";
import { Atom, AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { createContext, use, useState, type ReactNode, type SyntheticEvent } from "react";

import {
  ChatMarkdownImage,
  ChatMarkdownVideo,
  MarkdownLinkContext,
} from "../components/chat/ChatMarkdownMedia";
import type { ExpandedImagePreview } from "../components/chat/ExpandedImagePreview";
import { InlineAudioPreview } from "../components/files/InlineAudioPreview";
import { resolveProtocolRelativeMediaUrl } from "../components/media/mediaContent";
import type { MediaActionSource } from "../components/media/MediaActions";
import { Button } from "../components/ui/button";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../state/environments";
import { usePreparedConnection } from "../state/session";
import { kinClient } from "./kinClient";

/**
 * Where the markdown below is shown, and on which server. Every outside picture, video, audio
 * file and site icon loads from that server's own address, and only in a message, which says per
 * address whether it loads now or waits for a tap. Elsewhere (coding threads, docs, pull requests)
 * the server has nothing to check an address against, so it shows as a link.
 */
export const KinOutsideMediaPlaceContext = createContext<{
  readonly place: KinOutsideMediaPlace;
  readonly environmentId: EnvironmentId | null;
}>({ place: { _tag: "none" }, environmentId: null });

/**
 * Whether ChatMarkdown would fetch this from outside the app, read as the browser reads the
 * address. An attachment, a workspace file, inline `data:`/`blob:` bytes and source-control media
 * the host fetches are the app's own.
 */
export function kinLoadsOutside(source: MarkdownImageSource, viaHost: boolean): boolean {
  if (source._tag !== "Direct" || !kinLoadsFromOutside(source.uri, kinPage())) return false;
  return !(viaHost && sourceControlClients.mediaUrl(resolveProtocolRelativeMediaUrl(source.uri)));
}

function kinPage() {
  return globalThis.location?.href ?? null;
}

const NO_URL = Atom.make(AsyncResult.initial<never, never>(false));

type OwnServerUrl =
  | { readonly _tag: "waiting" }
  /** Waits for a person's tap before anything is asked or loaded. */
  | { readonly _tag: "waits" }
  | { readonly _tag: "ready"; readonly url: string }
  | { readonly _tag: "refused"; readonly problem: KinOutsideMediaProblem };

/** The plan's own-server address on this environment, absolute so a remote server works too. */
function useOwnServerUrl(
  environmentId: EnvironmentId | null,
  plan: KinOutsideMediaPlan | null,
  tapped = false,
): OwnServerUrl {
  const connection = usePreparedConnection(environmentId);
  const base = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const input = kinOutsideMediaAsk(plan, tapped);
  const asked =
    input !== null && environmentId !== null
      ? kinClient.outsideMediaUrl({ environmentId, input })
      : NO_URL;
  const result = useAtomValue(asked);
  if (plan === null) return { _tag: "refused", problem: "unreachable" };
  if (plan._tag === "refused") return plan;
  if (plan._tag === "hold") return { _tag: "waiting" };
  if (plan._tag === "tap" && !tapped) return { _tag: "waits" };
  if (environmentId === null) return { _tag: "refused", problem: "unreachable" };
  const relative =
    plan._tag === "listed"
      ? plan.url
      : AsyncResult.isSuccess(result)
        ? (result.value.url ?? null)
        : null;
  if (relative === null) {
    // Our server listed it as waiting for a tap: it signed nothing.
    if (AsyncResult.isSuccess(result)) return { _tag: "waits" };
    if (!AsyncResult.isFailure(result)) return { _tag: "waiting" };
    const reason = (Cause.squash(result.cause) as { readonly reason?: string } | null)?.reason;
    return {
      _tag: "refused",
      problem:
        reason === "not_allowed" ? "notPublic" : reason === "not_found" ? "gone" : "unreachable",
    };
  }
  const url = base === null ? null : resolveAssetUrl(base, relative);
  return url === null ? { _tag: "waiting" } : { _tag: "ready", url };
}

/** Our server's status for an address that failed to show; `null` when it can't be read. */
async function ownServerStatus(url: string): Promise<number | null> {
  const controller = new AbortController();
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    return response.status;
  } catch {
    return null;
  } finally {
    // The status is all we need; a file that does load is not read twice.
    controller.abort();
  }
}

/** The whole address with its host in bold, so a person sees where it comes from. */
function KinOutsideAddress(props: {
  readonly alt: string;
  readonly src: string;
  readonly kind: "image" | "video" | "audio";
}) {
  const url = kinResolvedAddress(props.src, kinPage());
  const label =
    props.kind === "image"
      ? kinImageText({ alt: props.alt })
      : props.alt.trim() || url?.pathname.split("/").at(-1) || props.src;
  const web = url !== null && (url.protocol === "https:" || url.protocol === "http:") ? url : null;
  return (
    <span className="inline-flex max-w-full flex-wrap items-baseline gap-x-1.5">
      {use(MarkdownLinkContext) || web === null ? (
        <span>{label}</span>
      ) : (
        <a href={web.href} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      )}
      {web === null ? null : (
        <span className="min-w-0 break-all text-muted-foreground text-xs">
          {`${web.protocol}//${kinUserInfo(web)}`}
          <strong className="font-semibold text-foreground">{web.host}</strong>
          {`${web.pathname}${web.search}${web.hash}`}
        </span>
      )}
    </span>
  );
}

function KinOutsideNote(props: {
  readonly alt: string;
  readonly src: string;
  readonly kind: "image" | "video" | "audio";
  readonly copyMarkdown: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <span
      data-markdown-copy={props.copyMarkdown}
      className="my-1 flex max-w-full flex-col items-start gap-1"
    >
      <KinOutsideAddress alt={props.alt} src={props.src} kind={props.kind} />
      {props.children}
    </span>
  );
}

/**
 * An outside picture, video or audio file in markdown, loaded through our own server. One an
 * agent composed after reading outside content waits for a tap; one our server can't send shows
 * its address and why.
 */
export function KinOutsideMarkdownMedia(props: {
  readonly environmentId: EnvironmentId | null;
  /** Read from the address when not given; a pull request says which its attachment is. */
  readonly kind?: "image" | "video" | "audio";
  readonly alt: string;
  readonly src: string;
  readonly copyMarkdown: string | undefined;
  readonly standalone: boolean;
  readonly onImageExpand: ((preview: ExpandedImagePreview) => void) | undefined;
}) {
  const m = useMessages();
  const scope = use(KinOutsideMediaPlaceContext);
  const primary = usePrimaryEnvironmentId();
  const environmentId = props.environmentId ?? scope.environmentId ?? primary;
  const [asked, setAsked] = useState<KinOutsideMediaPlan | null>(null);
  const [retried, setRetried] = useState(false);
  const [tapped, setTapped] = useState(false);
  const [failed, setFailed] = useState<{
    readonly url: string;
    readonly problem: KinOutsideMediaProblem;
  } | null>(null);
  const plan = asked ?? kinOutsideMediaPlan(scope.place, props.src);
  const source = useOwnServerUrl(environmentId, plan, tapped);
  const kind = props.kind ?? mediaKindFromPath(props.src.split(/[?#]/, 1)[0] ?? "") ?? "image";
  const address = resolveProtocolRelativeMediaUrl(props.src);

  const problem =
    source._tag === "refused"
      ? source.problem
      : source._tag === "ready" && failed !== null && failed.url === source.url
        ? failed.problem
        : null;
  if (problem !== null) {
    return (
      <KinOutsideNote alt={props.alt} src={props.src} kind={kind} copyMarkdown={props.copyMarkdown}>
        <span role="alert" className="text-muted-foreground text-xs">
          {m(KIN_OUTSIDE_MEDIA_COPY.problem[problem])}
        </span>
      </KinOutsideNote>
    );
  }
  if (source._tag === "waits") {
    return (
      <KinOutsideNote alt={props.alt} src={props.src} kind={kind} copyMarkdown={props.copyMarkdown}>
        <span className="text-muted-foreground text-xs">{m(KIN_OUTSIDE_MEDIA_COPY.waits)}</span>
        <Button size="xs" variant="outline" onClick={() => setTapped(true)}>
          {m(KIN_OUTSIDE_MEDIA_COPY.load[kind])}
        </Button>
      </KinOutsideNote>
    );
  }

  const url = source._tag === "ready" ? source.url : null;
  // A picture or player that fails asks our server why once; an expired signed address is asked
  // for again before the reason shows.
  const onError = async (event: SyntheticEvent) => {
    event.stopPropagation();
    if (url === null) return;
    const problem = kinOutsideMediaProblem(await ownServerStatus(url));
    // Once, without showing the reason meanwhile: a fresh address that fails too says why.
    if (problem === "gone" && environmentId !== null && !retried) {
      const input = kinOutsideMediaAsk(plan, tapped);
      if (input !== null) {
        setRetried(true);
        appAtomRegistry.refresh(kinClient.outsideMediaUrl({ environmentId, input }));
        return;
      }
      if (plan._tag === "listed" && scope.place._tag === "message") {
        setRetried(true);
        setAsked(kinOutsideMediaPlan({ ...scope.place, items: undefined }, props.src));
        return;
      }
    }
    setFailed({ url, problem });
  };
  const reference = mediaUrlReference(address);
  const actionsSource = (visual: "image" | "video"): MediaActionSource => ({
    kind: visual,
    name: props.alt || visual,
    src: url,
    ...(reference ? { reference } : {}),
  });
  return (
    <span className="contents" onError={(event) => void onError(event)}>
      {kind === "audio" ? (
        <InlineAudioPreview
          key={url ?? props.src}
          name={props.alt || address.split(/[?#]/, 1)[0]?.split("/").at(-1) || "Audio"}
          {...(props.copyMarkdown === undefined ? {} : { copyMarkdown: props.copyMarkdown })}
          {...(url === null ? {} : { src: url })}
        />
      ) : kind === "video" ? (
        <ChatMarkdownVideo
          src={url}
          alt={props.alt}
          copyMarkdown={props.copyMarkdown}
          originalUrl={address}
          mediaIdentity={address}
          actionsSource={actionsSource("video")}
        />
      ) : (
        <ChatMarkdownImage
          key={address}
          src={url}
          alt={props.alt}
          copyMarkdown={props.copyMarkdown}
          standalone={props.standalone}
          actionsSource={actionsSource("image")}
          originalUrl={address}
          onImageExpand={use(MarkdownLinkContext) ? undefined : props.onImageExpand}
        />
      )}
    </span>
  );
}

/**
 * A link's site icon from our server, or `null` for the plain link glyph: only an icon a message's
 * server listed to load now.
 */
export function useKinOutsideFavicon(host: string | null): string | null {
  const scope = use(KinOutsideMediaPlaceContext);
  const primary = usePrimaryEnvironmentId();
  const plan = host === null ? null : kinOutsideFaviconPlan(scope.place, host);
  const source = useOwnServerUrl(scope.environmentId ?? primary, plan);
  return source._tag === "ready" ? source.url : null;
}

/**
 * Where the viewer opens a link to an outside picture or video: our server's address for one the
 * message lists to load now, `null` for any other outside link (it stays a link, one that waits
 * for a tap included), and `undefined` for an address that isn't from outside, which the viewer
 * opens as it always has.
 */
export function useKinOutsideLinkMedia(href: string | undefined): string | null | undefined {
  const scope = use(KinOutsideMediaPlaceContext);
  const primary = usePrimaryEnvironmentId();
  const connection = usePreparedConnection(scope.environmentId ?? primary);
  if (href === undefined || !kinLoadsFromOutside(href, kinPage())) return undefined;
  if (scope.place._tag !== "message" || connection._tag !== "Some") return null;
  const item = kinLookupOutsideMedia(scope.place.items, resolveProtocolRelativeMediaUrl(href));
  return item?.load !== "auto" || item.url === undefined
    ? null
    : resolveAssetUrl(connection.value.httpBaseUrl, item.url);
}

/**
 * A tool's icon props with an outside logo dropped (""), so the plain tool glyph shows: no message
 * holds that address for our server to check it against. The app's own icons pass through.
 */
export function kinToolIconProps<P extends { readonly src: string; readonly own?: true }>(
  props: P,
): P {
  const outside = props.own !== true && kinLoadsFromOutside(props.src, kinPage());
  return outside ? { ...props, src: "" } : props;
}
