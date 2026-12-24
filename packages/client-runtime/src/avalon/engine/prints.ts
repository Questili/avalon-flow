import type {
  AvalonEnginePrintInput,
  AvalonEnginePrintMailInput,
  AvalonEnginePrintOption,
  AvalonEnginePrintResult,
  AvalonRecipe,
  AvalonRecipesResult,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { msg, mSource } from "gt-i18n";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createAvalonRpcCommand } from "../avalonAccess.ts";

const AVALON_PRINT_COPY = {
  print: msg("Print"),
  printNamed: (name: string) => msg`Print ${{ name }}`,
} as const;

/** A company's own look for printed pages: on the page itself, and in Manage. */
export const AVALON_LOOK_COPY = {
  plain: (why: string) => msg`This is the plain page. Your own look wasn't used: ${{ why }}`,
  title: msg("How its pages print"),
  everyPage: msg("For every page here"),
  everySpace: msg("For every page of every Space"),
  undo: msg("Undo last change"),
  usePlain: msg("Use the plain page"),
  removed: msg("These pages print plain now."),
  bringBack: msg("Bring the look back"),
} as const;

export interface AvalonSpaceLook {
  readonly name: string;
  readonly title: string;
  /** What it is for, where its title doesn't say. */
  readonly detail: string | null;
}

/** The looks one Space's pages print in, a page's own first, or with none the last it had. */
export function avalonSpaceLooks(
  { recipes, goneLooks = [] }: AvalonRecipesResult,
  space: string,
): {
  readonly looks: ReadonlyArray<AvalonSpaceLook>;
  readonly gone: { readonly name: string; readonly title: string } | null;
} {
  type Look = NonNullable<AvalonRecipe["look"]>;
  const here = (look: Look | undefined): look is Look =>
    look !== undefined && (look.space ?? space) === space;
  const rank = (look: Look) => (look.page !== null ? 0 : look.space !== null ? 1 : 2);
  const detail = [null, AVALON_LOOK_COPY.everyPage, AVALON_LOOK_COPY.everySpace];
  const looks = recipes
    .flatMap(({ name, title, look }) => (here(look) ? [{ name, title, rank: rank(look) }] : []))
    .sort((a, b) => a.rank - b.rank)
    .map(({ name, title, rank }) => ({ name, title, detail: detail[rank] ?? null }));
  const gone = looks.length > 0 ? undefined : goneLooks.find((one) => here(one.look));
  return { looks, gone: gone ?? null };
}

/** RPC commands for printing any Space record to PDF and attaching it to a send card. */
export function makeAvalonEnginePrintClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  return {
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

/** Menu label for a print variant: plain "Print" for a kind's own default, else "Print <name>". */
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
