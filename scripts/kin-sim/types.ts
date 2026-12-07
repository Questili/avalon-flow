export type Role = "owner" | "co-owner" | "lead" | "teammate";
export type Step = {
  readonly do: "tap" | "type" | "wait" | "scroll";
  readonly target?: string;
  readonly value?: string;
  readonly ms?: number;
};
export type Settle = "idle" | { readonly ms: number } | { readonly text: string };
export type Theme = "light" | "dark";
export type Surface = "web" | "desktop" | "phone";
export type CaptureSurface = Exclude<Surface, "desktop">;

export interface SimRule {
  readonly id: string;
  readonly match: {
    readonly method: string;
    readonly person?: string;
    readonly payloadContains?: unknown;
  };
  readonly action:
    | { readonly kind: "delay"; readonly ms: number; readonly jitterMs?: number }
    | {
        readonly kind: "fail";
        readonly error: unknown;
        readonly afterMs?: number;
        readonly afterItems?: number;
        readonly itemMs?: number;
      }
    | { readonly kind: "defect"; readonly message: string }
    | { readonly kind: "hang" }
    | { readonly kind: "pace"; readonly itemMs: number }
    | { readonly kind: "bandwidth"; readonly bytesPerSecond: number }
    | { readonly kind: "cut"; readonly afterItems: number }
    | { readonly kind: "drop"; readonly afterItems: number }
    | { readonly kind: "replace"; readonly value: unknown; readonly end?: boolean }
    | { readonly kind: "malformed"; readonly value: unknown; readonly end?: boolean }
    | {
        readonly kind: "synth";
        readonly profile: string;
        readonly end?: boolean;
        readonly errorIndex?: number;
      }
    | { readonly kind: "tape" };
  readonly times?: number;
}

export interface TapeEntry {
  readonly t: number;
  readonly conn: string;
  readonly person?: string;
  readonly kind: "request" | "exit" | "item" | "open" | "close";
  readonly id?: string;
  readonly method?: string;
  readonly payload?: unknown;
}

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

export type WebAnchor = {
  readonly target: string;
  readonly within?: string;
  readonly hidden?: boolean;
  readonly disabled?: boolean;
  readonly scroll?: boolean;
};

export type WebAction =
  | Step
  | { readonly do: "reload" }
  | { readonly do: "resize"; readonly width: number; readonly height: number }
  | { readonly do: "check"; readonly anchor: WebAnchor }
  | { readonly do: "files"; readonly target: string; readonly names: ReadonlyArray<string> };

export interface WebProof {
  readonly witness?: ReadonlyArray<WebAnchor>;
  readonly narrowSteps?: ReadonlyArray<WebAction>;
  readonly narrowWitness?: ReadonlyArray<WebAnchor>;
  readonly before?: ReadonlyArray<WebAction>;
  readonly after?: ReadonlyArray<WebAction>;
  readonly steady?: boolean;
  readonly public?: boolean;
  readonly exactPath?: boolean;
  readonly expectedRules?: ReadonlyArray<string>;
  readonly isolated?: boolean;
  readonly steps?: ReadonlyArray<WebAction>;
  readonly beforeNavigation?: (page: import("playwright-core").Page) => void;
  readonly preparePage?: (page: import("playwright-core").Page) => Promise<void>;
  readonly afterPaint?: (sim: SimHandle) => Promise<void>;
  /**
   * Records the app's own reload after keyboard focus preloads a route while the device is cut
   * off: the capture measures the browser's no-internet page the reload lands on.
   */
  readonly offlineReload?: { readonly focus: string; readonly narrowFocus: string };
  readonly afterSteps?: (sim: SimHandle) => Promise<void>;
  readonly setupAfter?: { readonly anchor: WebAnchor; readonly rules?: ReadonlyArray<SimRule> };
  readonly check?: (page: import("playwright-core").Page) => Promise<void>;
  readonly file?: (name: string) => Promise<{ name: string; mimeType: string; buffer: Buffer }>;
}

export interface ScenarioPreparation {
  readonly webRoute?: string;
  readonly routeValues?: Readonly<Record<string, string>>;
}

export type OrdinaryStateProof = {
  readonly kind: "ordinary-state";
  readonly contrast?: {
    readonly route?: string;
    readonly setup?: SimScenario["setup"];
    readonly ready: WebAnchor;
  } & ({ readonly route: string } | { readonly setup: NonNullable<SimScenario["setup"]> });
};

export interface SimScenario {
  readonly webStateProof?: OrdinaryStateProof;
  readonly at?: string;
  readonly timeZone?: string;
  readonly locale?: string;
  readonly id: string;
  readonly title: string;
  readonly covers: ReadonlyArray<string>;
  readonly as: Role;
  readonly setup?: (sim: SimHandle) => Promise<void | ScenarioPreparation>;
  readonly rules?: ReadonlyArray<SimRule>;
  readonly tape?: string;
  readonly clock?: number;
  readonly open: { readonly web?: string; readonly phone?: string };
  readonly steps?: ReadonlyArray<Step>;
  readonly settle: Settle;
  readonly motion?: boolean;
  readonly webProof?: WebProof;
}

export interface SimMethod {
  readonly method: string;
  readonly stream: boolean;
  readonly errors: ReadonlyArray<string>;
  readonly errorExamples?: Readonly<Record<string, unknown>>;
}

export interface SimState {
  readonly mode: "live" | "shaped" | "taped" | "synthetic";
  readonly instance?: string;
  readonly rules: ReadonlyArray<SimRule & { readonly hits: number }>;
  readonly ruleHits?: Readonly<Record<string, number>>;
  readonly tape: {
    readonly loaded: boolean;
    readonly recording: boolean;
    readonly path?: string;
    readonly playing?: boolean;
    readonly at?: number;
  };
  readonly clock: { readonly scale: number };
  readonly connections: ReadonlyArray<SimConnection>;
  readonly offlineUntil: number | null;
  /** The device-network intent the runner applies; absent on an older panel snapshot. */
  readonly clientNetwork?: { readonly offline: boolean; readonly revision: number };
  readonly methods: ReadonlyArray<string>;
}

export interface SimEvent {
  readonly seq: number;
  readonly at: number;
  readonly kind: "request" | "exit" | "item" | "rule" | "connection" | "clock" | "tape";
  readonly conn?: string;
  readonly person?: string;
  readonly method?: string;
  readonly id?: string;
  readonly ms?: number;
  readonly size?: number;
  readonly ok?: boolean;
  readonly rule?: string;
  readonly hit?: number;
  readonly note?: string;
  readonly payload?: unknown;
}

export interface SimTurn {
  readonly agent: string;
  readonly person: string;
  readonly say?: string;
  readonly reply?: string;
  readonly calls?: ReadonlyArray<{ readonly name: string; readonly arguments?: unknown }>;
  readonly holdSeconds?: number;
  readonly fail?: boolean;
  readonly timeoutMs?: number;
}

export interface SimHandle {
  readonly web: string;
  readonly server: string;
  readonly control: string;
  readonly state: () => Promise<SimState>;
  readonly events?: (signal?: AbortSignal) => Promise<AsyncGenerator<SimEvent>>;
  readonly methods: () => Promise<ReadonlyArray<SimMethod>>;
  readonly setRules: (rules: ReadonlyArray<SimRule>) => Promise<void>;
  readonly addRule: (rule: SimRule) => Promise<void>;
  readonly removeRule: (id: string) => Promise<void>;
  readonly recordTape: (path?: string) => Promise<void>;
  readonly stopTape: () => Promise<void>;
  readonly loadTape: (path: string) => Promise<void>;
  readonly unloadTape: () => Promise<void>;
  readonly clock: (scale: number) => Promise<void>;
  readonly drop: (conn?: string) => Promise<void>;
  readonly offline: (ms: number) => Promise<void>;
  readonly online: () => Promise<void>;
  readonly inject: (method: string, item: unknown, payloadContains?: unknown) => Promise<number>;
  readonly rpc: (person: string, method: string, payload?: unknown) => Promise<unknown>;
  readonly agentSay: (turn: SimTurn) => Promise<
    ReadonlyArray<{
      readonly name: string;
      readonly response?: unknown;
      readonly error?: string;
    }>
  >;
}

export interface SimConnection {
  readonly conn: string;
  readonly person?: string;
  readonly surface?: string;
  readonly since: number;
}
export type ScenarioSummary = Pick<SimScenario, "id" | "title" | "covers" | "as" | "open">;

export interface Variant {
  readonly surface: Surface;
  readonly theme: Theme;
  readonly size: number | "normal" | "largest";
}

export type Severity = "high" | "medium" | "low";

/** [x, y, width, height] in the viewport's points (CSS px on web, pt on the phone). */
export type Box = readonly [number, number, number, number];

export interface KitFinding {
  readonly severity: Severity;
  readonly kind: string;
  readonly message: string;
  readonly box?: Box;
  readonly boxes?: ReadonlyArray<Box>;
}

export interface KitFile {
  readonly version: 1;
  readonly surface: Surface;
  readonly pending?: true;
  readonly details?: unknown;
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly findings?: ReadonlyArray<KitFinding>;
  readonly type?: ReadonlyArray<{
    readonly size: number;
    readonly weight: number;
    readonly color: string;
    readonly count: number;
    readonly boxes?: ReadonlyArray<Box>;
  }>;
  readonly spacing?: {
    readonly gaps?: ReadonlyArray<{ readonly px: number; readonly count: number }>;
    readonly leftEdges?: ReadonlyArray<{ readonly px: number; readonly count: number }>;
  };
  readonly targets?: ReadonlyArray<{
    readonly label: string;
    readonly box: Box;
    readonly hit?: Box;
    readonly problems?: ReadonlyArray<string>;
  }>;
  readonly layers?: ReadonlyArray<{
    readonly name: string;
    readonly box: Box;
    readonly fill?: string;
    readonly shadow?: string;
    readonly opacity?: number;
  }>;
  readonly bars?: { readonly count: number; readonly heightShare: number };
  readonly emptyRects?: ReadonlyArray<Box>;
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

export interface ClientCallSite {
  readonly surface: "web" | "mobile" | "shared";
  readonly file: string;
  readonly line: number;
  readonly component?: string;
}

export interface CaptureIdentity extends Variant {
  readonly scenario: string;
  readonly title: string;
  readonly as: Role;
  readonly covers: ReadonlyArray<string>;
  readonly screen?: string;
  readonly state?: string;
  readonly tier?: "owner" | "role-views" | "remaining";
  readonly phonePlatform?: "android";
  readonly phoneBuild?: import("./phone/build.ts").PhoneBuild;
}

export type WebBaseScreen = "scenario-route" | "chats-inbox";
export type WebControlResample = "locator-wait-expired" | "scroll-wait-expired" | "detached-scroll";

export type WebControlVerdict = "rejected" | "accepted" | "inconclusive";
export type WebWitnessReceipt = {
  readonly kind?: "differential" | "interaction-only" | "ordinary-state";
  readonly unbranded?: "rejected";
  readonly base?: WebControlVerdict;
  readonly baseScreen?: WebBaseScreen;
  readonly rulesOff?: WebControlVerdict | "same-as-base" | "not-applicable";
  readonly rulesOffReason?: string;
  readonly rulesOffResamples?: ReadonlyArray<WebControlResample>;
  readonly beforeSteps?: WebControlVerdict;
  readonly beforeStepsResamples?: ReadonlyArray<WebControlResample>;
  readonly contrast?: WebControlVerdict | "not-applicable";
  readonly contrastReason?: string;
  readonly contrastResamples?: ReadonlyArray<WebControlResample>;
  readonly nonSpecific?: true;
};

export interface CaptureEntry extends CaptureIdentity {
  readonly shot: string;
  readonly kit: string;
  readonly kitSummary: { readonly pending: true } | Readonly<Record<string, unknown>>;
  readonly motion?: string;
  readonly note?: string;
  readonly hostNameAudit?: "passed";
  readonly brand?: import("./brand/state.ts").SimBrand;
  readonly brandLeakCount?: number;
  readonly brandFindings?: ReadonlyArray<string>;
  readonly witness?: ReadonlyArray<string>;
  readonly witnessKind?: "state-specific" | "settle-text";
  readonly expectedRules?: ReadonlyArray<string>;
  readonly publicWeb?: true;
  readonly witnessControls?: WebWitnessReceipt;
  readonly status?: "accepted" | "shown";
  readonly ruleHits?: Readonly<Record<string, number>>;
  readonly commit?: string;
  readonly timing?: { readonly renderer: string; readonly milliseconds: number };
}

export interface CaptureManifest {
  readonly version: 1;
  readonly commit: string;
  readonly capturedAt: string;
  readonly requested?: ReadonlyArray<{
    readonly surface: CaptureSurface;
    readonly scenarios: number;
    readonly poses: number;
  }>;
  readonly lastPass?: {
    readonly attempted: number;
    readonly seconds: number;
    readonly posesPerHour: number;
  };
  readonly captures: ReadonlyArray<CaptureEntry>;
  readonly failed: ReadonlyArray<
    CaptureIdentity & {
      readonly error: string;
      readonly status?: "failed" | "unproven" | "unavailable";
      readonly refused?: true;
      readonly timing?: CaptureEntry["timing"];
      readonly witnessControls?: Partial<WebWitnessReceipt>;
    }
  >;
}
