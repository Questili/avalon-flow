import { AVALON_CARD_BAR_COPY } from "@t3tools/client-runtime/avalon/avalonCardBar";
import { AVALON_VISUAL_HOSTS } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_CARD_COPY } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { AVALON_OUTSIDE_MEDIA_COPY } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_RETRY,
  avalonFailure,
  type AvalonFailure,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  useAvalonHostAskArmed,
  useAvalonVisualMoved,
} from "@t3tools/client-runtime/avalon/react/avalonSettled";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  AvalonOrgId,
  AvalonVisualCardState,
  AvalonVisualHosts,
} from "@t3tools/contracts";
import {
  htmlRenderFileName,
  htmlRenderFrameHeight,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
} from "@t3tools/shared/htmlRender";
import {
  avalonVisualHostUnicode,
  avalonVisualSaveFile,
  avalonVisualTapUrl,
  readAvalonVisualMessage,
} from "@t3tools/shared/avalonVisual";
import { avalonVisualSaveBytes } from "@t3tools/shared/avalonVisualSvg";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { DownloadIcon, Maximize2Icon, ShareIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useAssetUrlRefresh } from "../assets/assetUrls";
import { useLongLivedAssetUrl } from "../assets/longLivedAssetUrls";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { Dialog, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useHtmlRenderTheme } from "../hooks/useHtmlRenderTheme";
import { observeResize } from "../lib/observeResize";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { AvalonWorkPrivateMark } from "./AvalonWorkParts";

// Kept across remounts, so a card scrolled back into view does not jump or re-prompt.
const measuredHeights = new Map<string, number>();
const sessionVisualTaps = new Map<string, string>();
// One file per tap: a page cannot turn the reader's click into a burst of downloads.
const SAVE_GAP_MS = 1000;

function revokeObjectUrlLater(url: string) {
  // Browsers may start downloading after the click's task; defer revocation.
  scheduleAvalonBounded({ delayMs: 60_000, maxRuns: 1 }, () => {
    URL.revokeObjectURL(url);
  });
}

function saveFile(name: string, mimeType: string, data: string) {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  } catch {
    return;
  }
  const saved = avalonVisualSaveBytes(mimeType, bytes);
  if ("error" in saved) {
    toastManager.add({
      type: "error",
      title: AVALON_CARD_COPY.saveFileFailed,
      description: AVALON_CARD_COPY.svgUnsafe(saved.error),
    });
    return;
  }
  const url = URL.createObjectURL(new Blob([saved.bytes], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  revokeObjectUrlLater(url);
}

/**
 * The frame an agent's page is drawn in. The page is sealed by the policy its URL is served
 * with; this only sizes it, passes the theme, turns a tapped link into a question and saves what
 * the reader asked it to, under a name and type the app picks.
 */
function AvalonVisualFrame(props: {
  readonly src: string;
  readonly title: string;
  readonly className: string;
  readonly onHeight?: (height: number) => void;
  readonly onBlockedHost?: (host: string) => void;
  readonly onWaits?: () => void;
  readonly onShareable?: () => void;
}) {
  const theme = useHtmlRenderTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() => `${props.src.split("#", 1)[0]}${htmlRenderThemeFragment(theme)}`);
  const [loaded, setLoaded] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const postTheme = () => {
    frameRef.current?.contentWindow?.postMessage(htmlRenderThemeMessage(theme), "*");
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts the current theme into the sealed frame's window
  useEffect(postTheme, [theme]);
  const { onHeight, onBlockedHost, onWaits, onShareable } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the frame's window messages from commit, before its first height report
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (frame === null) return;
    let savedAt = -Infinity;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const message = readAvalonVisualMessage(event.data);
      if (message === undefined) return;
      if (message.type === "height") {
        onHeight?.(message.height);
        return;
      }
      if (message.type === "policy") {
        if (message.shareable) onShareable?.();
        return;
      }
      if (message.type === "waits") {
        onWaits?.();
        return;
      }
      if (message.type === "blocked") {
        onBlockedHost?.(message.host);
        return;
      }
      // A page can post these by script, so they count only from the reader's own tap in the frame.
      if (document.activeElement !== frame || navigator.userActivation?.isActive === false) return;
      // The link only asks: the reader's tap on the answer opens it.
      if (message.type === "link") {
        setLink(message.url);
        return;
      }
      const file = avalonVisualSaveFile(message.name, message.mimeType);
      if (file === null || event.timeStamp - savedAt < SAVE_GAP_MS) return;
      savedAt = event.timeStamp;
      saveFile(file.name, file.mimeType, message.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onHeight, onBlockedHost, onWaits, onShareable]);
  return (
    <>
      <iframe
        ref={frameRef}
        src={src}
        title={props.title}
        // Never allow-same-origin, allow-popups, allow-forms, downloads or top navigation.
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        loading="lazy"
        onLoad={() => {
          setLoaded(true);
          postTheme();
        }}
        className={props.className}
        // A frame whose scheme differs from the page's gets an opaque backdrop.
        style={loaded ? { colorScheme: theme.appearance } : undefined}
      />
      <AlertDialog open={link !== null} onOpenChange={(open) => !open && setLink(null)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{AVALON_VISUAL_HOSTS.openLink}</AlertDialogTitle>
            <AlertDialogDescription>
              A link in “{props.title}” goes to this address. It opens in your browser.
            </AlertDialogDescription>
            <p className="rounded-md border border-border bg-muted/50 px-3 py-2 font-mono text-xs break-all select-all">
              {link}
            </p>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button
              onClick={() => setLink(null)}
              render={<a href={link ?? undefined} target="_blank" rel="noreferrer noopener" />}
            >
              Open link
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

async function downloadVisualHtml(src: string, title: string): Promise<boolean> {
  try {
    const response = await fetch(src, { credentials: "same-origin" });
    if (!response.ok) return false;
    const blob = await response.blob();
    const url = URL.createObjectURL(new Blob([blob], { type: "text/html" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = htmlRenderFileName(title);
    link.click();
    revokeObjectUrlLater(url);
    return true;
  } catch {
    return false;
  }
}

function AvalonVisualFullScreen(props: {
  readonly src: string;
  /** The page's own address for saving, never a viewer's tap. */
  readonly saveSrc: string;
  readonly title: string;
  readonly onClose: () => void;
  readonly waiting?: ReactNode;
}) {
  const gt = useGT();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const saveHtml = async () => {
    if (saving) return;
    setSaving(true);
    const ok = await downloadVisualHtml(props.saveSrc, props.title);
    if (!ok) {
      toastManager.add({
        type: "error",
        title: AVALON_CARD_COPY.saveFileFailed,
      });
    }
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup
        variant="media"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="row-start-1"
        initialFocus={closeRef}
      >
        <div className="flex h-[min(88vh,calc(100vh-96px))] w-[min(94vw,72rem)] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
          <div className="flex items-center gap-2 border-b border-border px-4 py-2">
            <DialogTitle className="sr-only">{props.title}</DialogTitle>
            <p aria-hidden className="min-w-0 flex-1 truncate text-sm font-medium">
              {props.title}
            </p>
            {canShare && props.waiting === undefined ? (
              <Button size="xs" variant="ghost" disabled={saving} onClick={() => void saveHtml()}>
                <DownloadIcon className="size-3.5" />
                {saving ? gt`Saving…` : gt`Save HTML`}
              </Button>
            ) : null}
            <Button
              ref={closeRef}
              aria-label="Close"
              size="icon-xs"
              variant="ghost"
              onClick={props.onClose}
            >
              <XIcon />
            </Button>
          </div>
          <div className="min-h-0 flex-1 p-3">
            <AvalonVisualFrame
              src={props.src}
              onShareable={() => setCanShare(true)}
              title={props.title}
              className="block size-full border-0"
            />
          </div>
          {props.waiting === undefined ? null : (
            <div className="border-t border-border px-4 py-2.5">{props.waiting}</div>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}

/** The host exactly as the policy will name it, and how it reads when any part is punycode. */
function AvalonVisualHostName(props: { readonly host: string }) {
  const unicode = avalonVisualHostUnicode(props.host);
  return (
    <>
      <span className="font-mono text-foreground break-all">{props.host}</span>
      {unicode === null ? null : <span> (shown as “{unicode}”)</span>}
    </>
  );
}

const rowTop = (row: HTMLDivElement) => row.getBoundingClientRect().top;
// What a teammate's visual reads for the seal: never asked, since only the owner level can allow.
const NOT_ASKED = Atom.make(AsyncResult.initial<AvalonVisualHosts>());

/**
 * Owner only, and only once visuals are sealed: the host a page asks to load from, and the one
 * tap that allows it. The page can raise this by itself, so it reads as the page's request and
 * the warning sits before the tap. The page also sizes the frame above it, so the tap counts only
 * once the row has sat still.
 */
function AvalonVisualBlockedHost(props: {
  readonly host: string;
  /** The frame's height above this row; a change moves the row, so the tap waits again. */
  readonly frameHeight: number;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onAllowed: () => void;
  readonly onDismiss: () => void;
}) {
  const m = useMessages();
  const allow = useAtomCommand(avalonClient.visualHostAllow, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<AvalonFailure | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const settled = useAvalonHostAskArmed(props.host, props.frameHeight, rowRef, rowTop);
  const run = async () => {
    if (!settled || saving) return;
    setSaving(true);
    setProblem(null);
    const result = await allow({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, host: props.host },
    });
    setSaving(false);
    if (AsyncResult.isSuccess(result)) props.onAllowed();
    else
      setProblem(
        avalonFailure(
          squashAtomCommandFailure(result),
          m(AVALON_VISUAL_HOSTS.allowFailed),
          undefined,
          m,
        ),
      );
  };
  return (
    <div ref={rowRef} className="flex flex-col gap-1.5 text-xs text-muted-foreground">
      <p className="min-w-0">
        {AVALON_CARD_COPY.asksToLoadFrom} <AvalonVisualHostName host={props.host} />.
      </p>
      <p className="min-w-0">
        <span className="font-medium text-foreground">{AVALON_CARD_COPY.allowHostTitle}</span>{" "}
        {AVALON_CARD_COPY.allowHostDetail}
      </p>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {problem !== null && !problem.retry ? null : (
          <Button size="xs" disabled={saving || !settled} onClick={() => void run()}>
            {saving
              ? "Allowing…"
              : problem === null
                ? AVALON_CARD_COPY.visualAllowAll
                : m(AVALON_RETRY)}
          </Button>
        )}
        <Button size="xs" variant="outline" disabled={saving} onClick={props.onDismiss}>
          {m(AVALON_CARD_BAR_COPY.no)}
        </Button>
        {problem ? (
          <span role="alert" className="text-destructive-foreground">
            {problem.text}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * A page built after an outside read loads nothing from outside until this viewer taps, as an
 * outside picture in such a turn's message does: the tap is a token for this viewer's session
 * alone, and the server checks it on every serve. Nothing is kept for anyone else.
 */
function AvalonVisualOutsideWaits(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly attachmentId: string;
  /** The viewer's own tap, for their page address; `null` when the page never waited. */
  readonly onLoaded: (tap: string | null) => void;
  /** Tapped, and the page is loading again out of sight: the tap is spent. */
  readonly opening: boolean;
}) {
  const m = useMessages();
  const load = useAtomCommand(avalonClient.visualOutsideLoad, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // As every host ask: the tap counts only once the row has sat still where it is.
  const rowRef = useRef<HTMLDivElement>(null);
  const armed = useAvalonHostAskArmed(`page:${props.attachmentId}`, 0, rowRef, rowTop);
  const run = async () => {
    if (busy || !armed) return;
    setBusy(true);
    setProblem(null);
    const result = await load({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, attachmentId: props.attachmentId },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result) && (result.value.tap !== undefined || !result.value.waits))
      props.onLoaded(result.value.tap ?? null);
    else
      setProblem(
        AsyncResult.isSuccess(result)
          ? m(AVALON_OUTSIDE_MEDIA_COPY.page.failed)
          : avalonFailure(
              squashAtomCommandFailure(result),
              m(AVALON_OUTSIDE_MEDIA_COPY.page.failed),
              undefined,
              m,
            ).text,
      );
  };
  return (
    <div
      ref={rowRef}
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
    >
      <span className="min-w-0 basis-full sm:basis-auto sm:flex-1">
        {m(AVALON_OUTSIDE_MEDIA_COPY.page.waits)}
      </span>
      <Button
        size="xs"
        variant="outline"
        disabled={busy || props.opening || !armed}
        onClick={() => void run()}
      >
        {m(AVALON_OUTSIDE_MEDIA_COPY.page.load)}
      </Button>
      {problem === null ? null : (
        <span role="alert" className="text-destructive-foreground">
          {problem}
        </span>
      )}
    </div>
  );
}

/**
 * A visual an agent sent: its title and the way to full screen are the app's, and the page sits
 * in a frame below them, so nothing the page draws can pass for a card of the app's own.
 */
export function AvalonVisual(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly visual: AvalonVisualCardState & {
    readonly heights?: ReadonlyArray<readonly [number, number]> | undefined;
  };
}) {
  const gt = useGT();
  const m = useMessages();
  const { attachmentId, title } = props.visual;
  const resource = {
    _tag: "attachment" as const,
    attachmentId,
    fileName: htmlRenderFileName(title),
    mimeType: "text/html",
    disposition: "inline" as const,
  };
  // The frame keeps the first URL it loads, so a later mint does not reload the page.
  const [loaded, setLoaded] = useState<string | null>(null);
  // This viewer's own tap on a page that waits; kept for this session so switching chats never re-prompts.
  const [tap, setTap] = useState<string | null>(() => sessionVisualTaps.get(attachmentId) ?? null);
  const shown = loaded === null ? null : avalonVisualTapUrl(loaded, tap);
  const [attempt, setAttempt] = useState(0);
  const [retryFailed, setRetryFailed] = useState(false);
  const assetUrl = useLongLivedAssetUrl(loaded === null ? props.environmentId : null, resource);
  if (loaded === null && assetUrl._tag === "Success") setLoaded(assetUrl.url);
  const refresh = useAssetUrlRefresh(props.environmentId, resource);
  const failed = loaded === null && assetUrl._tag === "Failure";
  const [width, setWidth] = useState(0);
  const [contentHeight, setContentHeight] = useState(() => measuredHeights.get(attachmentId));
  const [expanded, setExpanded] = useState(false);
  // One request line at a time; once the reader says not now, this visual asks no more.
  const [blocked, setBlocked] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);
  // Served waiting for a tap: local content is already shown under hosts=[] CSP; this footer
  // appears only if the page actually attempted a blocked external load.
  const [waits, setWaits] = useState(false);
  const [openAttempt, setOpenAttempt] = useState<number>();
  const canShare = openAttempt === attempt && !waits;
  const [sharing, setSharing] = useState(false);
  const [opening, setOpening] = useState(false);
  const shareHtml = async () => {
    if (loaded === null || sharing) return;
    setSharing(true);
    const ok = await downloadVisualHtml(loaded, title);
    if (!ok) {
      toastManager.add({
        type: "error",
        title: AVALON_CARD_COPY.saveFileFailed,
      });
    }
    setSharing(false);
  };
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
        // The same URL now answers with the page's outside sources.
        setAttempt((value) => value + 1);
      }}
    />
  );
  // The company's chart rule moved (sealed, or a website taken off): the frame loads again, so an
  // open page is held to the new rule without anyone reloading.
  const ruleMoves = useAtomValue(
    avalonClient.visualRuleMoves({
      environmentId: props.environmentId,
      input: { orgId: props.orgId },
    }),
  );
  const [ruleSeen, setRuleSeen] = useState(ruleMoves);
  if (ruleMoves !== ruleSeen) {
    setRuleSeen(ruleMoves);
    setAttempt((value) => value + 1);
  }
  const canAllow = useAtomValue(avalonClient.visualHostAllow.permissionAtom(props.environmentId));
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
  const height = htmlRenderFrameHeight(
    {
      attachmentId,
      title,
      height: props.visual.height,
      ...(props.visual.heights === undefined ? {} : { heights: props.visual.heights }),
    },
    width,
    contentHeight,
  );
  useAvalonVisualMoved(height);
  const observeBox = (box: HTMLDivElement | null) => {
    if (box === null) return;
    setWidth(box.clientWidth);
    return observeResize(box, ([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
  };
  const retry = async () => {
    const url = await refresh().catch(() => null);
    if (url === null) setRetryFailed(true);
    else setLoaded(url);
  };
  return (
    <div className="flex w-full flex-col gap-2 py-1">
      <div className="flex items-center gap-1">
        <h3 className="min-w-0 flex-1 truncate font-medium">{title}</h3>
        {props.visual.sensitive === true ? <AvalonWorkPrivateMark /> : null}
        {loaded !== null && canShare ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label={gt`Share`}
                  size="icon-xs"
                  variant="ghost"
                  disabled={sharing}
                  onClick={() => void shareHtml()}
                />
              }
            >
              <ShareIcon />
            </TooltipTrigger>
            <TooltipPopup side="left">{gt`Share`}</TooltipPopup>
          </Tooltip>
        ) : null}
        {loaded === null ? null : (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  aria-label="Open full screen"
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => setExpanded(true)}
                />
              }
            >
              <Maximize2Icon />
            </TooltipTrigger>
            <TooltipPopup side="left">{gt`Full screen`}</TooltipPopup>
          </Tooltip>
        )}
      </div>
      <div ref={observeBox} style={{ height }}>
        {loaded !== null ? (
          <AvalonVisualFrame
            key={attempt}
            src={shown!}
            title={title}
            className="block size-full border-0"
            onHeight={(next) => {
              measuredHeights.set(attachmentId, next);
              if (!frozen) setContentHeight(next);
              setOpening(false);
            }}
            onShareable={() => setOpenAttempt(attempt)}
            onWaits={() => {
              // Served waiting (an external load was blocked under hosts=[] CSP): offer the tap.
              setWaits(true);
              setOpening(false);
            }}
            onBlockedHost={(host) => {
              // A waiting page asks for nothing: the tap below is what lets it load.
              if (!declined && !waits) setBlocked((held) => held ?? host);
            }}
          />
        ) : failed ? (
          <div className="flex size-full flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            {retryFailed ? (
              <p>{AVALON_CARD_COPY.visualGone}</p>
            ) : (
              <>
                <p>{AVALON_CARD_COPY.visualFailed}</p>
                <Button size="xs" variant="outline" onClick={() => void retry()}>
                  {m(AVALON_RETRY)}
                </Button>
              </>
            )}
          </div>
        ) : (
          <p className="flex size-full items-center justify-center text-xs text-muted-foreground">
            {gt`Loading…`}
          </p>
        )}
      </div>
      {(waits || opening) && loaded !== null ? <div className="mt-2">{notice}</div> : null}
      {asking && blocked !== null ? (
        <AvalonVisualBlockedHost
          key={blocked}
          host={blocked}
          frameHeight={height}
          environmentId={props.environmentId}
          orgId={props.orgId}
          onAllowed={() => {
            setBlocked(null);
            // The same URL now answers with the wider policy.
            setAttempt((value) => value + 1);
          }}
          onDismiss={() => {
            setBlocked(null);
            setDeclined(true);
          }}
        />
      ) : null}
      {expanded && loaded !== null ? (
        <AvalonVisualFullScreen
          key={attempt}
          src={shown!}
          saveSrc={loaded}
          title={title}
          onClose={() => setExpanded(false)}
          {...(waits ? { waiting: notice } : {})}
        />
      ) : null}
    </div>
  );
}
