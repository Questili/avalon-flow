// @effect-diagnostics nodeBuiltinImport:off -- small browser audit against the pixels the capture writes.
import { t3ConnectTroubleshootingUrl } from "@t3tools/contracts";
import type { Page } from "playwright-core";
import { hostAudit } from "../capture/host-audit.ts";
import { matchUpstreamMarks, type BrandRect } from "./marks.ts";

const troubleshooting = new URL(t3ConnectTroubleshootingUrl("the-hosts-tunnel-is-offline"));
const upstreamRepo =
  troubleshooting.host + troubleshooting.pathname.split("/").slice(0, 3).join("/");
export const upstreamText =
  RegExp.escape(upstreamRepo) +
  "\\b|(?:[a-z0-9-]+\\.)*t3\\.codes\\b|\\bT3(?:[ \\t]+(?:Code|Chat))?\\b";

export interface TextLeak {
  readonly kind: "dom" | "accessibility" | "title" | "ocr" | "link";
  readonly text: string;
  readonly element: string;
  readonly rect?: BrandRect;
}

function readPaintedElements(pattern: string) {
  const expression = new RegExp(pattern, "gi");
  const text: TextLeak[] = [];
  const regions: Array<{ element: string; rect: BrandRect }> = [];
  const label = (el: Element) =>
    el.localName + (el.id ? `#${el.id}` : "") + (el.closest("header") ? " in header" : "");
  const visible = (el: Element) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  function rectFor(box: DOMRect, el: Element) {
    let left = Math.max(0, box.left);
    let top = Math.max(0, box.top);
    let right = Math.min(innerWidth, box.right);
    let bottom = Math.min(innerHeight, box.bottom);
    for (let p: Element | null = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const style = getComputedStyle(p);
      const bounds = p.getBoundingClientRect();
      if (style.overflowX !== "visible") {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      if (style.overflowY !== "visible") {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
    }
    if (right - left < 2 || bottom - top < 2) return;
    const centerX = (left + right) / 2;
    const centerY = (top + bottom) / 2;
    const hit = document.elementFromPoint(centerX, centerY);
    if (
      hit &&
      !el.contains(hit) &&
      !hit.contains(el) &&
      getComputedStyle(el).pointerEvents !== "none"
    )
      return;
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || !node.textContent || el.closest("script,style,template,title")) continue;
    for (const match of node.textContent.matchAll(expression)) {
      if (!visible(el)) continue;
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const rect = rectFor(range.getBoundingClientRect(), el);
      if (rect) text.push({ kind: "dom", text: match[0], element: label(el), rect });
    }
  }
  for (const el of document.body.querySelectorAll("*")) {
    if (!visible(el)) continue;
    const box = el.getBoundingClientRect();
    if (box.bottom <= 0 || box.right <= 0 || box.top >= innerHeight || box.left >= innerWidth)
      continue;
    const style = getComputedStyle(el);
    const picture = el.matches(
      "img, svg:not(svg svg), canvas, video, object, embed, input[type=image]",
    );
    if (picture || style.backgroundImage.includes("url(") || style.maskImage.includes("url(")) {
      const rect = rectFor(box, el);
      if (
        rect &&
        Math.abs(rect.width - box.width) < 0.5 &&
        Math.abs(rect.height - box.height) < 0.5
      )
        regions.push({ element: label(el), rect });
    }
    if (el instanceof HTMLAnchorElement) {
      const url = URL.parse(el.href);
      // Query strings and fragments can contain credentials; never retain them.
      if (
        url &&
        /^https?:$/.test(url.protocol) &&
        [...(url.host + url.pathname).matchAll(expression)].length
      ) {
        const rect = rectFor(box, el);
        if (rect)
          text.push({ kind: "link", text: url.origin + url.pathname, element: label(el), rect });
      }
    }
    const fields = [
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.type === "password"
          ? ""
          : el.value || el.placeholder
        : "",
      getComputedStyle(el, "::before").content,
      getComputedStyle(el, "::after").content,
    ];
    for (const field of fields)
      for (const match of field.matchAll(expression)) {
        const rect = rectFor(box, el);
        if (rect) text.push({ kind: "dom", text: match[0], element: label(el), rect });
      }
  }
  return { text, regions };
}

async function accessibilityLeaks(page: Page, pattern: RegExp): Promise<TextLeak[]> {
  const session = await page.context().newCDPSession(page);
  try {
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const findings: TextLeak[] = [];
    for (const node of nodes) {
      if (
        node.ignored ||
        node.backendDOMNodeId === undefined ||
        node.role?.value === "RootWebArea" ||
        node.role?.value === "InlineTextBox"
      )
        continue;
      const matches = new Set(
        [node.name, node.description, node.value].flatMap((attribute) =>
          typeof attribute?.value === "string"
            ? [...attribute.value.matchAll(pattern)].map(([m]) => m)
            : [],
        ),
      );
      if (!matches.size) continue;
      const { object } = await session.send("DOM.resolveNode", {
        backendNodeId: node.backendDOMNodeId,
        objectGroup: "kin-brand-audit",
      });
      if (object.objectId === undefined) continue;
      const { result } = await session.send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        returnByValue: true,
        functionDeclaration: `function () {
          const el = this.nodeType === Node.TEXT_NODE ? this.parentElement : this;
          if (!el?.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })) return null;
          const range = document.createRange();
          if (this.nodeType === Node.TEXT_NODE) range.selectNode(this);
          const { x, y, width, height } = this.nodeType === Node.TEXT_NODE
            ? range.getBoundingClientRect() : el.getBoundingClientRect();
          if (width < 2 || height < 2 || x + width <= 0 || y + height <= 0 || x >= innerWidth || y >= innerHeight) return null;
          const hit = document.elementFromPoint(Math.max(0,x) + (Math.min(innerWidth,x+width) - Math.max(0,x))/2,
            Math.max(0,y) + (Math.min(innerHeight,y+height) - Math.max(0,y))/2);
          if (hit && !el.contains(hit) && !hit.contains(el) && getComputedStyle(el).pointerEvents !== "none") return null;
          return { element: el.localName + (el.id ? "#" + el.id : "") + (el.closest("header") ? " in header" : ""),
            rect: { x, y, width, height } };
        }`,
      });
      const region = result.value as { element: string; rect: BrandRect } | null | undefined;
      if (region)
        for (const text of matches) findings.push({ kind: "accessibility", text, ...region });
    }
    return findings;
  } finally {
    await session.detach();
  }
}

function pixelLeaks(transcript: string): TextLeak[] {
  const pattern = new RegExp(upstreamText, "gi");
  return [...new Set(transcript.match(pattern) ?? [])].map((text) => ({
    kind: "ocr",
    element: "screenshot pixels",
    text,
  }));
}

export async function checkBrandLeaks(page: Page, shot: Buffer, transcript?: string) {
  let pixels = transcript;
  if (pixels === undefined)
    await (
      await hostAudit()
    )(shot, (text) => {
      pixels = text;
    });
  if (pixels === undefined) throw new Error("Brand audit did not receive screenshot OCR");
  const pattern = new RegExp(upstreamText, "gi");
  const { text, regions } = await page.evaluate(readPaintedElements, upstreamText);
  const title = await page.title();
  return {
    version: 1,
    title,
    findings: [
      ...[...title.matchAll(pattern)].map(([text]) => ({
        kind: "title" as const,
        text,
        element: "document title",
      })),
      ...text,
      ...pixelLeaks(pixels),
      ...(await accessibilityLeaks(page, pattern)),
      ...(await matchUpstreamMarks(shot, regions)),
    ],
  };
}

export type BrandLeakCheck = Awaited<ReturnType<typeof checkBrandLeaks>>;
