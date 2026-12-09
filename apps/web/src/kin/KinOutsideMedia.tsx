import { useAtomValue } from "@effect/atom-react";
import { kinImageText } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  KIN_OUTSIDE_MEDIA_COPY,
  kinOutsideFaviconPlan,
  kinOutsideIconPlan,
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
import type { EnvironmentId } from "@t3tools/contracts";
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
import { TimelineRowCtx } from "../components/chat/timelineRowContext";
import { Button } from "../components/ui/button";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "../state/environments";
import { usePreparedConnection } from "../state/session";
import { kinClient } from "./kinClient";

/**
 * Where the markdown below is shown, and on which server. Every outside picture, video, audio
 * file and site icon loads from that server's own address; a message says per address whether it
 * loads now or waits for a tap. Elsewhere (coding threads, docs, pull requests) the server signs
 * each address when it is shown.
 */
export const KinOutsideMediaPlaceContext = createContext<{
  readonly place: KinOutsideMediaPlace;
  readonly environmentId: EnvironmentId | null;
}>({ place: { _tag: "surface" }, environmentId: null });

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
  | { readonly _tag: "ready"; readonly url: string; readonly load: "auto" | "tap" }
  | { readonly _tag: "refused"; readonly problem: KinOutsideMediaProblem };

/** The plan's own-server address on this environment, absolute so a remote server works too. */
function useOwnServerUrl(
  environmentId: EnvironmentId | null,
  plan: KinOutsideMediaPlan | null,
): OwnServerUrl {
  const connection = usePreparedConnection(environmentId);
  const base = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const asked =
    plan?._tag === "ask" && environmentId !== null
      ? kinClient.outsideMediaUrl({ environmentId, input: plan.input })
      : NO_URL;
  const result = useAtomValue(asked);
  if (plan === null) return { _tag: "refused", problem: "unreachable" };
  if (plan._tag === "refused") return plan;
  if (plan._tag === "hold") return { _tag: "waiting" };
  if (environmentId === null) return { _tag: "refused", problem: "unreachable" };
  const relative =
    plan._tag === "listed"
      ? { url: plan.url, load: plan.load }
      : AsyncResult.isSuccess(result)
        ? { url: result.value.url, load: result.value.load }
        : null;
  if (relative === null) {
    if (!AsyncResult.isFailure(result)) return { _tag: "waiting" };
    const reason = (Cause.squash(result.cause) as { readonly reason?: string } | null)?.reason;
    return {
      _tag: "refused",
      problem:
        reason === "not_allowed" ? "notPublic" : reason === "not_found" ? "gone" : "unreachable",
    };
  }
  const url = base === null ? null : resolveAssetUrl(base, relative.url);
  return url === null ? { _tag: "waiting" } : { _tag: "ready", url, load: relative.load };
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
  const environmentId = props.environmentId ?? scope.environmentId;
  const [asked, setAsked] = useState<KinOutsideMediaPlan | null>(null);
  const [tapped, setTapped] = useState(false);
  const [failed, setFailed] = useState<{
    readonly url: string;
    readonly problem: KinOutsideMediaProblem;
  } | null>(null);
  const plan = asked ?? kinOutsideMediaPlan(scope.place, props.src);
  const source = useOwnServerUrl(environmentId, plan);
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
  if (source._tag === "ready" && source.load === "tap" && !tapped) {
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
    if (problem === "gone" && environmentId !== null && failed === null) {
      if (plan._tag === "ask") {
        appAtomRegistry.refresh(kinClient.outsideMediaUrl({ environmentId, input: plan.input }));
        setFailed({ url, problem });
        return;
      }
      if (plan._tag === "listed" && scope.place._tag === "message") {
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
 * A link's site icon from our server, or `null` for the plain link glyph: on a message, only an
 * icon the server listed to load now; elsewhere any public host.
 */
export function useKinOutsideFavicon(host: string | null): string | null {
  const scope = use(KinOutsideMediaPlaceContext);
  const primary = usePrimaryEnvironmentId();
  const plan = host === null ? null : kinOutsideFaviconPlan(scope.place, host);
  const source = useOwnServerUrl(scope.environmentId ?? primary, plan);
  return source._tag === "ready" ? source.url : null;
}

/**
 * A tool's icon props with an outside logo swapped for our server's address, or "" while it is
 * signed or when it can't be; the app's own icons pass through as they are.
 */
export function useKinToolIconProps<P extends { readonly src: string; readonly own?: true }>(
  props: P,
): P {
  const primary = usePrimaryEnvironmentId();
  const environmentId = use(TimelineRowCtx).activeThreadEnvironmentId ?? primary;
  const outside = props.own !== true && kinLoadsFromOutside(props.src, kinPage());
  const source = useOwnServerUrl(environmentId, outside ? kinOutsideIconPlan(props.src) : null);
  if (!outside) return props;
  return { ...props, src: source._tag === "ready" ? source.url : "" };
}
