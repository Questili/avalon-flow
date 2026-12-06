export interface SimRule {
  readonly id: string;
  readonly match: {
    readonly method: string;
    readonly person?: string;
    readonly payloadContains?: unknown;
  };
  readonly action:
    | { readonly kind: "delay"; readonly ms: number; readonly jitterMs?: number }
    | { readonly kind: "fail"; readonly error: unknown }
    | { readonly kind: "defect"; readonly message: string }
    | { readonly kind: "hang" }
    | { readonly kind: "pace"; readonly itemMs: number }
    | { readonly kind: "cut"; readonly afterItems: number }
    | { readonly kind: "replace"; readonly value: unknown }
    | { readonly kind: "synth"; readonly profile: string }
    | { readonly kind: "tape" };
  readonly times?: number;
}

export interface ClientCallSite {
  readonly surface: "web" | "mobile" | "shared";
  readonly file: string;
  readonly line: number;
  readonly component?: string;
}
