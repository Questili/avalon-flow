import type { Rect, Target, Truth } from "./journal.ts";
import type { Input, Point, Start } from "./protocol.ts";

export type Frame = {
  readonly png: Buffer;
  readonly comparisonPng?: Buffer;
  readonly address: string;
  readonly title: string;
  readonly structure?: string;
};

export type LookOptions = {
  readonly parkPointer?: boolean;
  readonly restorePointer?: Point | null;
  readonly maskFocusBox?: Rect | null;
};

export interface Surface {
  readonly look: (timeout: number, options?: LookOptions) => Promise<Frame>;
  readonly act: (input: Input, point: Point | null, timeout: number) => Promise<void>;
  readonly targetAt: (point: Point) => Promise<Target | null>;
  readonly diagnostics: () => Promise<Pick<Truth, "consoleErrors" | "failedRequests" | "ruleHits">>;
  readonly openNotification?: (link: string, timeout: number) => Promise<void>;
  readonly auditPicture?: (png: Buffer) => Promise<void>;
  // Some native devices serialize input and capture; sample only once dispatch returns.
  readonly sampleAfterDispatch?: true;
  readonly captureTimeout?: number;
  readonly responseGraceMs?: number;
  readonly unit?: "pt" | "dp";
  readonly view: { readonly width: number; readonly height: number };
}

export interface SurfaceFactory {
  readonly open: (config: Start) => Promise<Surface & { readonly close: () => Promise<void> }>;
}

export function isolatedOrigin(origin: string) {
  const url = new URL(origin);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    !url.port ||
    url.port === "3773" ||
    url.username ||
    url.password ||
    url.origin !== origin
  )
    throw new Error(
      "First-time worker requires isolated simulator origins on explicit loopback ports",
    );
  return url.origin;
}
