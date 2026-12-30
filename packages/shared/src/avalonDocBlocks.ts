import {
  scanAvalonDocFences,
  scanAvalonMessageFences,
  type AvalonMessageBlock,
} from "@t3tools/contracts/avalonDocFences";
import type { AvalonMessageEmbed } from "@t3tools/contracts/avalonUiBlock";

export interface AvalonDocBlock {
  readonly kind: "chart" | "visual";
  /** The words after the language: a visual's title. */
  readonly info: string;
  readonly content: string;
}

/** A stretch of a body: markdown as written, or one of its blocks. */
export type AvalonDocPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "block"; readonly block: AvalonDocBlock };

/** A stretch of a chat message: a doc's parts, or an `avalon_ui` figure's block. */
export type AvalonMessagePart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "block"; readonly block: AvalonMessageBlock };

/**
 * The body's top-level `avalon_chart` and `avalon_visual` blocks, in order. The server draws them into
 * `embeds` in this order; a reader finds a block's embed by its kind and content.
 */
export function avalonDocBlocks(body: string): ReadonlyArray<AvalonDocBlock> {
  return scanAvalonDocFences(body).found.map((found) => found.block);
}

/** A chat message's blocks, `avalon_ui` figures included; a doc never has those. */
export function avalonMessageBlocks(body: string): ReadonlyArray<AvalonMessageBlock> {
  return scanAvalonMessageFences(body).found.map((found) => found.block);
}

function partsOf<B>(scanned: {
  readonly lines: ReadonlyArray<string>;
  readonly found: ReadonlyArray<{ readonly block: B; readonly from: number; readonly to: number }>;
}) {
  const { lines, found } = scanned;
  const parts: Array<
    { readonly type: "text"; readonly text: string } | { readonly type: "block"; readonly block: B }
  > = [];
  const text = (from: number, to: number) => {
    const held = lines.slice(from, to).join("\n");
    if (held.trim() !== "") parts.push({ type: "text", text: held });
  };
  let at = 0;
  for (const { block, from, to } of found) {
    text(at, from);
    parts.push({ type: "block", block });
    at = to + 1;
  }
  text(at, lines.length);
  return parts;
}

/**
 * The body cut around the blocks `avalonDocBlocks` finds, so a reader can draw each block in its
 * place. Blank stretches between blocks are left out.
 */
export function avalonDocParts(body: string): ReadonlyArray<AvalonDocPart> {
  return partsOf(scanAvalonDocFences(body));
}

/** As `avalonDocParts`, for a chat message, cut around its `avalon_ui` figures too. */
export function avalonMessageParts(body: string): ReadonlyArray<AvalonMessagePart> {
  return partsOf(scanAvalonMessageFences(body));
}

/** Which of `blocks` a reader's code block is: the first of that kind with the same text. */
export function avalonDocBlockIndex(
  blocks: ReadonlyArray<AvalonDocBlock>,
  kind: AvalonDocBlock["kind"],
  content: string,
): number {
  const text = content.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return blocks.findIndex((block) => block.kind === kind && block.content === text);
}

/**
 * A message block's figure: a chart or page by its place among the doc kinds in `embeds`, as
 * `avalonDocBlockIndex` finds it, and an `avalon_ui` block by its figure id in `ui`.
 */
export function avalonMessageEmbedFor(
  message: {
    readonly body: string;
    readonly embeds?: ReadonlyArray<AvalonMessageEmbed> | undefined;
    readonly ui?: ReadonlyArray<Extract<AvalonMessageEmbed, { _tag: "ui" }>> | undefined;
  },
  block: AvalonMessageBlock,
): AvalonMessageEmbed | undefined {
  if (block.kind === "ui") return message.ui?.find((ref) => ref.figureId === block.content);
  return message.embeds?.[
    avalonDocBlockIndex(avalonDocBlocks(message.body), block.kind, block.content)
  ];
}
