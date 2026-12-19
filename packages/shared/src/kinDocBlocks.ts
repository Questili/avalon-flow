import {
  scanKinDocFences,
  scanKinMessageFences,
  type KinMessageBlock,
  type KinMessageEmbed,
} from "@t3tools/contracts";

export interface KinDocBlock {
  readonly kind: "chart" | "visual";
  /** The words after the language: a visual's title. */
  readonly info: string;
  readonly content: string;
}

/** A stretch of a body: markdown as written, or one of its blocks. */
export type KinDocPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "block"; readonly block: KinDocBlock };

/** A stretch of a chat message: a doc's parts, or a `kin_ui` figure's block. */
export type KinMessagePart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "block"; readonly block: KinMessageBlock };

/**
 * The body's top-level `kin_chart` and `kin_visual` blocks, in order. The server draws them into
 * `embeds` in this order; a reader finds a block's embed by its kind and content.
 */
export function kinDocBlocks(body: string): ReadonlyArray<KinDocBlock> {
  return scanKinDocFences(body).found.map((found) => found.block);
}

/** A chat message's blocks, `kin_ui` figures included; a doc never has those. */
export function kinMessageBlocks(body: string): ReadonlyArray<KinMessageBlock> {
  return scanKinMessageFences(body).found.map((found) => found.block);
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
 * The body cut around the blocks `kinDocBlocks` finds, so a reader can draw each block in its
 * place. Blank stretches between blocks are left out.
 */
export function kinDocParts(body: string): ReadonlyArray<KinDocPart> {
  return partsOf(scanKinDocFences(body));
}

/** As `kinDocParts`, for a chat message, cut around its `kin_ui` figures too. */
export function kinMessageParts(body: string): ReadonlyArray<KinMessagePart> {
  return partsOf(scanKinMessageFences(body));
}

/** Which of `blocks` a reader's code block is: the first of that kind with the same text. */
export function kinDocBlockIndex(
  blocks: ReadonlyArray<KinDocBlock>,
  kind: KinDocBlock["kind"],
  content: string,
): number {
  const text = content.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return blocks.findIndex((block) => block.kind === kind && block.content === text);
}

/**
 * A message block's figure: a chart or page by its place among the doc kinds in `embeds`, as
 * `kinDocBlockIndex` finds it, and a `kin_ui` block by its figure id in `ui`.
 */
export function kinMessageEmbedFor(
  message: {
    readonly body: string;
    readonly embeds?: ReadonlyArray<KinMessageEmbed> | undefined;
    readonly ui?: ReadonlyArray<Extract<KinMessageEmbed, { _tag: "ui" }>> | undefined;
  },
  block: KinMessageBlock,
): KinMessageEmbed | undefined {
  if (block.kind === "ui") return message.ui?.find((ref) => ref.figureId === block.content);
  return message.embeds?.[kinDocBlockIndex(kinDocBlocks(message.body), block.kind, block.content)];
}
