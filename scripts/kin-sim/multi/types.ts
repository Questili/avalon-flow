import type { Page } from "playwright-core";
import type { Host } from "../capture/host.ts";
import type { SimHandle, WebAction, WebAnchor } from "../types.ts";
import type { Wire } from "./wire.ts";

export const actorIds = ["a", "b"] as const;
export type ActorId = (typeof actorIds)[number];

export interface Actor {
  readonly person: "owner" | "meera" | "dev" | "zoya" | "arjun";
  readonly gate?: boolean;
  /** Relative to the seeded organisation's web route. Omit to start at about:blank. */
  readonly route?: string;
}

export interface View {
  readonly page: Page;
  readonly wire: Wire;
  readonly go: (route: string, waitUntil?: "commit" | "domcontentloaded") => Promise<void>;
}

export interface Session {
  readonly a: View;
  readonly b: View;
  readonly width: number;
  /** Read again after a host restart: the control port can change. */
  readonly sim: () => SimHandle;
  readonly stopHost: () => void;
  readonly startHost: () => Promise<void>;
  readonly note: (key: string, value: unknown) => void;
}

export type Witness = WebAnchor & { readonly value?: string };
export interface Differential {
  readonly actor: ActorId;
  readonly verifiedAt?: string;
  /** How this witness should look before the other actor takes their action. */
  readonly anchor: Witness & { readonly hidden?: false };
}
export type Walk = ReadonlyArray<WebAction> | ((view: View, session: Session) => Promise<void>);
export interface Phase {
  readonly name: string;
  readonly a?: Walk;
  readonly b?: Walk;
  readonly before?: (session: Session) => Promise<void>;
  readonly after?: (session: Session) => Promise<void>;
  readonly witness?: Readonly<Partial<Record<ActorId, ReadonlyArray<Witness>>>>;
  /** Fail if the same after-image anchor is already visible before the phase. */
  readonly different?: Differential;
}
export interface Recipe {
  readonly actors: Readonly<Record<ActorId, Actor>>;
  readonly phases: ReadonlyArray<Phase>;
  readonly cleanup?: () => Promise<void>;
}
export interface MultiScenario {
  readonly id: string;
  readonly title: string;
  readonly prepare: (host: Host) => Promise<Recipe>;
}
