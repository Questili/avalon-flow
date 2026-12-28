import {
  avalonConnectionBrandKind,
  type AvalonConnectionBrand,
} from "@t3tools/client-runtime/avalon/avalonConnectionBrand";
import type { AvalonConnectionDot } from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import { LinkIcon } from "lucide-react";

import { GitHubIcon, GoogleIcon } from "../components/Icons";

/** A service in a list: its own mark where we have one, else its first letter on a quiet tile. */
export function AvalonServiceMark(props: { readonly service: string; readonly label: string }) {
  const brand = avalonConnectionBrandKind(props.service);
  return (
    <span
      aria-hidden="true"
      className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-medium text-muted-foreground"
    >
      {brand !== null ? (
        <AvalonConnectionIcon service={brand} />
      ) : props.service === "custom" ? (
        <LinkIcon />
      ) : (
        props.label.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

const DOTS: Record<AvalonConnectionDot, string> = {
  ok: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  off: "bg-muted-foreground",
};

/** A connection's mark with how it is as a dot on its corner. The row says any problem in words. */
export function AvalonConnectionMark(props: {
  readonly service: string | null | undefined;
  readonly label: string;
  readonly dot: AvalonConnectionDot;
}) {
  return (
    <span aria-hidden="true" className="relative flex">
      <AvalonServiceMark service={props.service ?? ""} label={props.label} />
      <span
        className={`absolute -end-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-background ${DOTS[props.dot]}`}
      />
    </span>
  );
}

/** Crisp brand SVGs for third-party connection rows and menus on web. */
export function AvalonConnectionIcon(props: {
  readonly service: AvalonConnectionBrand;
  readonly className?: string;
}) {
  const className = props.className ?? "size-4 shrink-0 opacity-100";
  if (props.service === "google") {
    return <GoogleIcon aria-hidden="true" className={className} />;
  }
  if (props.service === "microsoft") {
    return (
      // oxlint-disable shadcn/no-raw-colors -- official Microsoft four-square brand colors
      <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
        <rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" />
        <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" />
        <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" />
        <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" />
      </svg>
      // oxlint-enable shadcn/no-raw-colors
    );
  }
  return <GitHubIcon aria-hidden="true" className={`${className} text-foreground`} />;
}
