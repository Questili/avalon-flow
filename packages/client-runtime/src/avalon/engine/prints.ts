import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEnginePrintInput,
  AvalonEnginePrintMailInput,
  AvalonEnginePrintOption,
  AvalonEnginePrintResult,
} from "@t3tools/contracts/avalonEnginePrints";
import type * as Atom from "effect/reactivity/Atom";
import { msg, mSource } from "gt-i18n";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";

export const AVALON_PRINT_COPY = {
  print: msg("Print"),
  send: msg({ context: "button, emails a record's page, such as an invoice" })`Send`,
  add: msg("Add"),
  lacks: (what: string) => msg`Not on this page yet: ${{ what }}.`,
  keepsOld: msg(
    "Your company details have changed since this got its number. It keeps the ones it had then.",
  ),
  printNamed: (name: string) => msg`Print ${{ name }}`,
} as const;

const LACKS = {
  name: msg("your name"),
  address: msg("your address"),
  account: msg("your bank account"),
} as const;

/** What the page doesn't say yet of whoever it is from, for the one who can add it. */
export const avalonPrintLacks = (
  { lacks }: Pick<AvalonEnginePrintResult, "lacks">,
  m: typeof mSource = mSource,
): string | null =>
  lacks === undefined
    ? null
    : m(AVALON_PRINT_COPY.lacks(lacks.map((one) => m(LACKS[one])).join(", ")));

/** A printed page's own look: beside the page, and in Manage. */
export const AVALON_LOOK_COPY = {
  plain: msg(
    "Your look couldn't be drawn, so this is the plain page. Ask your agent to fix the look.",
  ),
  title: msg("How its pages print"),
  on: msg("In your own look"),
  off: msg("Prints plain"),
  usePlain: msg("Use the plain page"),
  bringBack: msg("Bring the look back"),
} as const;

/** RPC commands for printing any Space record to PDF and attaching it to a send card. */
export function makeAvalonEnginePrintClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readNext = avalonGuardedRead(
    createAvalonRpcCommand<R, ER, "avalon.engine.printNext", AvalonEnginePrintInput>(runtime, {
      label: "avalon:engine:printNext:read",
      tag: "avalon.engine.printNext",
    }),
  );
  return {
    enginePrintNext: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:printNext",
      // `seq` only makes a changed record be asked about again.
      execute: ({ seq: _, ...input }: AvalonEnginePrintInput & { readonly seq: number }) =>
        readNext(input),
      staleTimeMs: 2_000,
    }),
    enginePrint: createAvalonRpcCommand<R, ER, "avalon.engine.print", AvalonEnginePrintInput>(
      runtime,
      {
        label: "avalon:engine:print",
        tag: "avalon.engine.print",
      },
    ),
    enginePrintMail: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.printMail",
      AvalonEnginePrintMailInput
    >(runtime, {
      label: "avalon:engine:printMail",
      tag: "avalon.engine.printMail",
    }),
  };
}

/**
 * The page a record is for, once it is past its first step: an issued invoice's is what goes out next,
 * so it gets a button. A draft's stays in the menu with the other pages.
 */
export function avalonPrintsPlaced(
  prints: ReadonlyArray<AvalonEnginePrintOption>,
  stages: AvalonEngineCard["kinds"][number]["stages"],
  stage: string | null | undefined,
): {
  readonly button: AvalonEnginePrintOption | null;
  readonly menu: ReadonlyArray<AvalonEnginePrintOption>;
} {
  const [button, ...menu] = prints;
  const isPast = stages.length === 0 || stages.findIndex((one) => one.id === stage) > 0;
  return button === undefined || !isPast ? { button: null, menu: prints } : { button, menu };
}

/** Label for a print variant: plain "Print" for a kind's own default, else "Print <name>". */
export function avalonPrintLabel(
  option: AvalonEnginePrintOption,
  sole: boolean,
  kindLabel?: string,
  m: typeof mSource = mSource,
): string {
  if (sole && kindLabel !== undefined && option.label.toLowerCase() === kindLabel.toLowerCase())
    return m(AVALON_PRINT_COPY.print);
  return m(AVALON_PRINT_COPY.printNamed(option.label.toLowerCase()));
}

/** Decodes a base64 PDF payload into raw bytes without Node globals. */
export function avalonPrintBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Compact metadata line for a rendered PDF: "1 page · 42 KB". */
export function avalonPrintMetaLine(
  result: Pick<AvalonEnginePrintResult, "bytes" | "pages">,
): string {
  const kb = `${Math.max(1, Math.round(result.bytes / 1024))} KB`;
  if (result.pages === null) return kb;
  return `${result.pages} ${result.pages === 1 ? "page" : "pages"} · ${kb}`;
}

/** Splits a comma, semicolon, or newline-separated recipient field into trimmed addresses. */
export function avalonParseAddresses(text: string): ReadonlyArray<string> {
  return text
    .split(/[\s,;]+/)
    .map((one) => one.trim())
    .filter((one) => one !== "");
}
