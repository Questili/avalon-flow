import {
  KIN_OUTSIDE_COPY,
  kinDoorKey,
  kinDoorLasts,
  kinLinkFacts,
  makeKinEngineOutsideHooks,
} from "@t3tools/client-runtime/kin/engine/outside";
import type { KinEngineDoor, KinEngineLinkMade, KinEngineOutLink } from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react";
import { CheckIcon, CopyIcon, Share2Icon } from "lucide-react";
import type { RefObject } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "../../components/ui/sheet";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { kinHookApp } from "../kinHookApp";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import type { KinWorkTarget } from "../useKinWork";
import { intoView, ManageGap, ManageNotice } from "./engineManageParts";
import { kinEngineHooks } from "./kinEngineHooks";

const { useKinEngineOutside } = makeKinEngineOutsideHooks(kinHookApp, kinEngineHooks);

interface Place {
  readonly target: KinWorkTarget;
  readonly space: string;
  /** Links for this record. Without it, all this Space has out. */
  readonly record?: string | undefined;
  readonly zone: string | undefined;
  readonly online: boolean;
}

/** Links that let people with no account take part: made here, seen here and taken back here. */
export function EngineLinksSheet(
  props: Place & {
    readonly open: boolean;
    readonly onClose: () => void;
    readonly trigger?: RefObject<HTMLElement | null>;
  },
) {
  const m = useMessages();
  const { open, onClose, trigger, ...place } = props;
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className="max-w-xl" {...(trigger ? { finalFocus: trigger } : {})}>
        <SheetHeader>
          <SheetTitle className="me-8">{m(KIN_OUTSIDE_COPY.title)}</SheetTitle>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-8">
          <Links {...place} />
        </div>
      </SheetPopup>
    </Sheet>
  );
}

function Links(props: Place) {
  const { target, online } = props;
  const m = useMessages();
  const locale = useLocale();
  const { state, refresh, may, made, busy, problem, make, takeBack } = useKinEngineOutside(
    target,
    props,
    locale,
  );
  if (state._tag !== "ready")
    return <ManageGap target={target} state={state} online={online} onRetry={refresh} />;
  const { doors, links, reachable } = state.value;
  const blocked = busy || !online || !may;
  return (
    <>
      <ManageNotice online={online} may={may} problem={problem} />
      {reachable ? null : (
        <Alert variant="info">
          <AlertDescription>{m(KIN_OUTSIDE_COPY.unreachable)}</AlertDescription>
        </Alert>
      )}
      {doors.map((door) => (
        <Door
          key={kinDoorKey(door)}
          door={door}
          made={made?.from === kinDoorKey(door) ? made : null}
          blocked={blocked || !reachable}
          onMake={() => void make(door)}
        />
      ))}
      <section className="flex flex-col gap-2">
        <SpaceHeading title={m(KIN_OUTSIDE_COPY.out)} count={links.length || null} />
        {links.length === 0 ? (
          <SpaceNote>{m(KIN_OUTSIDE_COPY.none)}</SpaceNote>
        ) : (
          <SpaceSurface>
            <ul className="divide-y divide-border/70">
              {links.map((link) => (
                <Out
                  key={link.id}
                  link={link}
                  zone={props.zone}
                  blocked={blocked}
                  onTakeBack={() => void takeBack(link.id)}
                />
              ))}
            </ul>
          </SpaceSurface>
        )}
      </section>
    </>
  );
}

function Door(props: {
  readonly door: KinEngineDoor;
  /** The one just made from it, whose words are shown this once. */
  readonly made: KinEngineLinkMade | null;
  readonly blocked: boolean;
  readonly onMake: () => void;
}) {
  const { door, made } = props;
  const m = useMessages();
  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-door={door.door}>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-foreground wrap-anywhere">{door.label}</p>
        <p className="text-sm text-muted-foreground wrap-anywhere">
          {door.says} {kinDoorLasts(door, m)}
        </p>
      </div>
      {made === null ? (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={props.blocked}
          aria-label={`${m(KIN_OUTSIDE_COPY.make)}: ${door.label}`}
          onClick={props.onMake}
        >
          {m(KIN_OUTSIDE_COPY.make)}
        </Button>
      ) : (
        <Made made={made} />
      )}
    </SpaceSurface>
  );
}

const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

function Made(props: { readonly made: KinEngineLinkMade }) {
  const { link, url } = props.made;
  const m = useMessages();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget(link.label),
  });
  return (
    <div ref={intoView} role="status" className="flex flex-col gap-3" data-engine-link-made>
      <Input
        readOnly
        aria-label={link.label}
        value={url}
        onFocus={(event) => event.currentTarget.select()}
      />
      <p className="text-sm text-muted-foreground">{m(KIN_OUTSIDE_COPY.once)}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => copyToClipboard(url, undefined)}>
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          {isCopied ? m(KIN_OUTSIDE_COPY.copied) : m(KIN_OUTSIDE_COPY.copy)}
        </Button>
        {canShare ? (
          <Button
            size="sm"
            variant="outline"
            // Closing the share sheet rejects; there is nothing to report.
            onClick={() => void navigator.share({ url }).catch(() => undefined)}
          >
            <Share2Icon />
            {m(KIN_OUTSIDE_COPY.share)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function Out(props: {
  readonly link: KinEngineOutLink;
  readonly zone: string | undefined;
  readonly blocked: boolean;
  readonly onTakeBack: () => void;
}) {
  const { link } = props;
  const m = useMessages();
  const locale = useLocale();
  const name = [link.label, link.record?.title].filter(Boolean).join(" · ");
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-foreground wrap-anywhere">{name}</p>
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {kinLinkFacts(link, { zone: props.zone, locale }, m)}
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={props.blocked}
        aria-label={`${m(KIN_OUTSIDE_COPY.takeBack)}: ${name}`}
        onClick={props.onTakeBack}
      >
        {m(KIN_OUTSIDE_COPY.takeBack)}
      </Button>
    </li>
  );
}
