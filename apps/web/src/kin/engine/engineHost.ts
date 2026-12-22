import type {
  KinEngineActResult,
  KinEngineCommand,
  KinEngineListBlock,
  KinEngineListInput,
  KinEngineRow,
} from "@t3tools/contracts";

import type { KinWorkTarget } from "../useKinWork";

/** How a list is narrowed, ordered and paged; the host does all of it. */
export type EngineAsk = Omit<KinEngineListInput, "orgId" | "space" | "screen" | "record" | "block">;
export type EngineAnswer = KinEngineActResult | { readonly _tag: "failed"; readonly say: string };

/** Where a page reads and writes. A draft hands over one with made-up records. */
export interface EngineHost {
  readonly target: KinWorkTarget;
  readonly me: string;
  readonly people: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly zone: string | undefined;
  readonly now: number;
  readonly currency: string | undefined;
  readonly online: boolean;
  /** One list again, narrowed; null when it couldn't be read. */
  readonly list: (block: string, ask: EngineAsk) => Promise<KinEngineListBlock | null>;
  /** All of these are saved, or none. The page has the change by the time this answers. */
  readonly act: (commands: ReadonlyArray<KinEngineCommand>) => Promise<EngineAnswer>;
  readonly open: (row: Pick<KinEngineRow, "id" | "kind"> | null) => void;
}
