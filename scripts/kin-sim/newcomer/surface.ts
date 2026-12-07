import type { Target, Truth } from "./journal.ts";
import type { Input, Point, Start } from "./protocol.ts";

export type Frame = {
  readonly png: Buffer;
  readonly comparisonPng?: Buffer;
  readonly address: string;
  readonly title: string;
};

export interface Surface {
  readonly look: (timeout: number) => Promise<Frame>;
  readonly act: (input: Input, point: Point | null, timeout: number) => Promise<void>;
  readonly targetAt: (point: Point) => Promise<Target | null>;
  readonly diagnostics: () => Promise<Pick<Truth, "consoleErrors" | "failedRequests" | "ruleHits">>;
  readonly view: { readonly width: number; readonly height: number };
}

export interface SurfaceFactory {
  readonly open: (config: Start) => Promise<Surface & { readonly close: () => Promise<void> }>;
}
