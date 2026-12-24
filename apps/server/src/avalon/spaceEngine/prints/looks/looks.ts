// looks.ts: a company's own look for the pages its Spaces print, kept as a recipe in its workspace.
import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { LookOf } from "../../../gendocs/recipe.ts";
import type { AvalonDocRenderer, Rendered } from "../../../gendocs/render.ts";
import type { AvalonWorkspace, StoredRecipe } from "../../../gendocs/workspace.ts";
import type { PrintDocumentData } from "../layout.ts";
import { readPdfText } from "./pageText.ts";
import { SAMPLE_DECIMAL, SAMPLE_PAGES } from "./samplePage.ts";
import { lookProblem, spelled } from "./saysAll.ts";

export type Look = { readonly orgId: AvalonOrgId; readonly name: string; readonly commit: string };
export type Page = {
  readonly data: PrintDocumentData;
  readonly files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>;
  readonly day: string;
  readonly country?: string | null | undefined;
  /** What stands before the cents where this page is read. */
  readonly decimal: string;
};
export type Made = Extract<Rendered, { readonly _tag: "made" }>;

export const decimalOf = (locale: string) =>
  new Intl.NumberFormat(locale).formatToParts(1.5).find((one) => one.type === "decimal")?.value ??
  ".";

/** The same data with letters a PDF can't give back spelled out; undefined when it has none. */
const spelledData = (data: PrintDocumentData): PrintDocumentData | undefined => {
  const text = JSON.stringify(data);
  const inLatin = spelled(text);
  return inLatin === text ? undefined : (JSON.parse(inLatin) as PrintDocumentData);
};

/** The look a page has: its own before its Space's, and its Space's before the company's. */
export const lookFor = <A extends { readonly look: LookOf | null }>(
  looks: ReadonlyArray<A>,
  space: string,
  page: string,
): A | undefined => {
  const rank = ({ look }: A) =>
    look === null ||
    (look.space !== null && look.space !== space) ||
    (look.page !== null && look.page !== page)
      ? -1
      : (look.page === null ? 0 : 2) + (look.space === null ? 0 : 1);
  return looks.filter((one) => rank(one) >= 0).toSorted((a, b) => rank(b) - rank(a))[0];
};

/** One page in this look, or why it can't be. The look's own text is never run anywhere else. */
export const drawLook = Effect.fn("SpaceLooks.draw")(
  function* (renderer: AvalonDocRenderer["Service"], look: Look, page: Page) {
    const { data, decimal } = page;
    const sheet = { look, files: page.files, day: page.day, country: page.country };
    const made = yield* renderer.sheet({ ...sheet, data });
    if (made._tag === "failed") return made.reason;
    const inLatin = spelledData(data);
    // Its own words can't all be read back, so the same page is read with every letter spelled out.
    const read =
      inLatin === undefined
        ? { made, data }
        : {
            made: yield* renderer.sheet({ ...sheet, data, rewrite: spelled }),
            data: inLatin,
          };
    if (read.made._tag === "failed") return read.made.reason;
    const pdf = read.made.files[0]!;
    const pages = yield* Effect.tryPromise({
      try: () => readPdfText(pdf.bytes),
      catch: (cause) =>
        new AvalonChatError({ reason: "unavailable", message: `Unreadable: ${String(cause)}` }),
    });
    return lookProblem(read.data, pages, decimal) ?? made;
  },
  Effect.catch((error) =>
    Effect.logWarning("A company's look couldn't be drawn or read", { cause: error }).pipe(
      Effect.as("it couldn't be checked right now"),
    ),
  ),
);

/** Why a look can't be kept: tried on pages that hold everything a page can, and next to nothing. */
export const lookFails = Effect.fn("SpaceLooks.fails")(function* (
  renderer: AvalonDocRenderer["Service"],
  look: Look,
) {
  for (const page of SAMPLE_PAGES) {
    const drawn = yield* drawLook(renderer, look, {
      ...page,
      day: "2026-05-21",
      decimal: SAMPLE_DECIMAL,
    });
    if (typeof drawn === "string") return drawn;
  }
  return undefined;
});

/** The look this page has now, or had at `at`, in milliseconds. No look when none can be read. */
export const lookOfPage = Effect.fn("SpaceLooks.ofPage")(
  function* (
    workspace: AvalonWorkspace["Service"],
    orgId: AvalonOrgId,
    space: string,
    page: string,
    at: number | undefined,
  ) {
    return lookFor<StoredRecipe>(yield* workspace.looks(orgId, at), space, page);
  },
  Effect.catch((error) =>
    Effect.logWarning("A company's looks couldn't be read", { cause: error }).pipe(
      Effect.as(undefined),
    ),
  ),
);
