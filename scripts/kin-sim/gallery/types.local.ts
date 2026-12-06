// Copied from SPEC.md until CORE lands scripts/kin-sim/types.ts; the run and kit shapes below are
// the gallery's reading of what CAPTURE and the kits write, accepted loosely (see run.ts).

export type Role = "owner" | "co-owner" | "lead" | "teammate";
export type Surface = "web" | "desktop" | "phone";

export interface CatalogueEntry {
  readonly id: string;
  readonly surface: Surface;
  readonly screen: string;
  readonly reach: string;
  readonly state: string;
  readonly roles: ReadonlyArray<Role>;
  readonly source: string;
  readonly cause: string;
  readonly scenario?: string;
}

/** One picture CAPTURE took: `<out>/<scenario>/<surface>-<theme>-<size>/`. */
export interface RunCapture {
  readonly scenario: string;
  readonly title?: string;
  readonly screen?: string;
  readonly state?: string;
  readonly covers?: ReadonlyArray<string>;
  readonly as?: Role;
  readonly surface: Surface;
  readonly theme: "light" | "dark";
  /** `1440` / `390` on web and desktop, `normal` / `largest` on the phone. */
  readonly size: string;
  readonly dir?: string;
}

export interface RunFailure {
  readonly scenario: string;
  readonly surface?: Surface;
  readonly theme?: string;
  readonly size?: string;
  readonly error: string;
}

export interface RunManifest {
  readonly run?: number;
  readonly commit?: string;
  readonly shortCommit?: string;
  readonly capturedAt?: string;
  readonly captures: ReadonlyArray<RunCapture>;
  readonly failed?: ReadonlyArray<RunFailure>;
}

export type Severity = "high" | "medium" | "low";

/** [x, y, width, height] in the viewport's points (CSS px on web, pt on the phone). */
export type Rect = readonly [number, number, number, number];

export interface KitFinding {
  readonly severity: Severity;
  readonly kind: string;
  readonly message: string;
  readonly box?: Rect;
}

export interface KitFile {
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly findings?: ReadonlyArray<KitFinding>;
  readonly type?: ReadonlyArray<{
    readonly size: number;
    readonly weight: number;
    readonly color: string;
    readonly count: number;
    readonly boxes?: ReadonlyArray<Rect>;
  }>;
  readonly spacing?: {
    readonly gaps?: ReadonlyArray<{ readonly px: number; readonly count: number }>;
    readonly leftEdges?: ReadonlyArray<{ readonly px: number; readonly count: number }>;
  };
  readonly targets?: ReadonlyArray<{
    readonly label: string;
    readonly box: Rect;
    readonly hit?: Rect;
    readonly problems?: ReadonlyArray<string>;
  }>;
  readonly layers?: ReadonlyArray<{
    readonly name: string;
    readonly box: Rect;
    readonly fill?: string;
    readonly shadow?: string;
    readonly opacity?: number;
  }>;
  readonly bars?: { readonly count: number; readonly heightShare: number };
  readonly emptyRects?: ReadonlyArray<Rect>;
  readonly smallText?: number;
  readonly lowContrast?: number;
  readonly clipped?: number;
  readonly underSystemBars?: number;
}

/** `motion/motion.json`, the shape of the forensics pilot's `open-chat-motion.json`. */
export interface MotionFile {
  readonly video?: string;
  readonly fps?: number;
  readonly taps?: ReadonlyArray<{
    readonly tap: number;
    readonly atMs: number;
    readonly firstResponseMs: number;
    readonly settledMs: number;
    readonly stalledFramesAtMs?: ReadonlyArray<number>;
    readonly lateChanges?: ReadonlyArray<{
      readonly fromMs: number;
      readonly toMs: number;
      readonly areaPct: number;
    }>;
  }>;
}
