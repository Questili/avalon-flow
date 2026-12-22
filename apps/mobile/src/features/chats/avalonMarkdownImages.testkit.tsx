import type { Code, Image, ImageReference, Nodes, Parent } from "mdast";
import { useLayoutEffect, type ReactElement, type ReactNode } from "react";
import remarkParse from "remark-parse";
import { unified } from "unified";

/** Every address the stand-in renderer fetched, in order. Tests clear it with `length = 0`. */
export const markdownRequests: Array<string> = [];

interface Occurrence {
  readonly id: string;
  readonly url: string;
  readonly altText: string;
  readonly title: string;
  /** An image paragraph, which `renderers.image` may replace. */
  readonly block: boolean;
}

/** The images a CommonMark parser finds, as `react-native-enriched-markdown`'s parser reports them. */
export function imageOccurrences(markdown: string): ReadonlyArray<Occurrence> {
  const tree = unified().use(remarkParse).parse(markdown);
  const definitions = new Map<string, string>();
  const found: Array<{ readonly node: Image | ImageReference; readonly block: boolean }> = [];
  const walk = (node: Nodes, parent: Parent | null) => {
    if (node.type === "definition") definitions.set(node.identifier, node.url);
    if (node.type === "image" || node.type === "imageReference") {
      found.push({
        node,
        block: parent?.type === "paragraph" && parent.children.length === 1,
      });
    }
    if ("children" in node) for (const child of node.children) walk(child, node);
  };
  walk(tree, null);
  return found.flatMap(({ node, block }, index) => {
    const url = node.type === "image" ? node.url : definitions.get(node.identifier);
    if (url === undefined) return [];
    const title = (node.type === "image" ? node.title : null) ?? "";
    return [{ id: `image-${index}`, url, altText: node.alt ?? "", title, block }];
  });
}

type Source = { readonly uri: string } | null | undefined;

/**
 * Stands in for the native `EnrichedMarkdownText`, by its documented image rules: a replaced
 * block's element owns its image; every other image asks `resolveImageSource` and loads the
 * source it answers, the Markdown URL when it answers nothing, and nothing for an empty `uri`.
 */
export function FakeEnrichedMarkdownText(props: {
  readonly markdown: string;
  readonly renderers?: {
    readonly image?: ((block: never) => ReactElement | undefined) | undefined;
    readonly code?: ((block: never) => ReactElement | undefined) | undefined;
  };
  readonly resolveImageSource?: ((image: never) => Source | Promise<Source>) | undefined;
  readonly onImagePress?: ((event: { readonly url: string }) => void) | undefined;
}): ReactNode {
  // A fenced block the caller draws itself (math, diagrams), as the native parser hands it over.
  const fences: Array<Code> = [];
  const findFences = (node: Nodes) => {
    if (node.type === "code") fences.push(node);
    if ("children" in node) node.children.forEach(findFences);
  };
  findFences(unified().use(remarkParse).parse(props.markdown));
  const occurrences = imageOccurrences(props.markdown).map((image) => ({
    image,
    element: image.block
      ? props.renderers?.image?.({
          kind: "image",
          id: `block-${image.id}`,
          occurrenceId: image.id,
          placement: "root",
          url: image.url,
          altText: image.altText,
          title: image.title,
        } as never)
      : undefined,
  }));
  const native = occurrences.filter((one) => one.element === undefined).map((one) => one.image);
  const resolve = props.resolveImageSource;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stands in for the native image loader, which asks the resolver after it draws
  useLayoutEffect(() => {
    for (const image of native) {
      const asked = resolve?.({ ...image, placement: image.block ? "root" : "inline" } as never);
      void Promise.resolve(asked).then((source) => {
        const uri = source === null || source === undefined ? image.url : source.uri;
        if (uri !== "") markdownRequests.push(uri);
      });
    }
  });
  return (
    <div data-markdown={props.markdown}>
      {occurrences.map(({ image, element }) =>
        element === undefined ? (
          <span
            key={image.id}
            data-image-placeholder={image.url}
            onClick={() => props.onImagePress?.({ url: image.url })}
          />
        ) : (
          <div key={image.id}>{element}</div>
        ),
      )}
      {fences.map((fence) => (
        <div key={`fence-${fence.position?.start.offset}`}>
          {props.renderers?.code?.({
            kind: "code",
            language: fence.lang ?? "",
            code: fence.value,
            isComplete: true,
          } as never)}
        </div>
      ))}
    </div>
  );
}

/** The three forms `avalonBodyMarkdown` leaves to the renderer (`avalonChatFeed.test.ts`). */
export const HOSTILE_IMAGE_FORMS = [
  ["nested brackets in the alt", "![a[b]](https://attacker.example/nested.png?d=1)", "a[b]"],
  ["an escaped bracket in the alt", "![a\\]b](https://attacker.example/escaped.png?d=2)", "a]b"],
  [
    "a shortcut reference defined later",
    "![x]\n\n[x]: https://attacker.example/shortcut.png?d=3",
    "x",
  ],
] as const;
