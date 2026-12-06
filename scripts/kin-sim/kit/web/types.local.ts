export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ElementRef {
  readonly selector: string;
  readonly text: string;
  readonly rect: Rect;
}

export interface Finding {
  readonly code: string;
  readonly elements: ReadonlyArray<ElementRef>;
  readonly detail: string;
}

export type Rgba = readonly [red: number, green: number, blue: number, alpha: number];

export interface Typeface {
  readonly family: string;
  readonly size: number;
  readonly weight: number;
  readonly lineHeight: string;
  readonly color: string;
}
