import { avalonLoadsFromOutside } from "@t3tools/shared/avalonOutsideAddress";
import type { XmlAST } from "react-native-svg";

const REFERENCE = /^(?:href|xlink:?href)$/i;
const URL_REFERENCE = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
const outside = (address: string) => avalonLoadsFromOutside(address.trim(), null);

/** Whether a value names something to fetch from outside, directly or through `url(…)`. */
function namesOutside(name: string, value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (REFERENCE.test(name)) return outside(value);
  return [...value.matchAll(URL_REFERENCE)].some(([, , address = ""]) => outside(address));
}

/**
 * A picture's SVG as drawn on the phone, with nothing in it that would load from outside: the
 * renderer fetches an `<image>`'s or `<feImage>`'s `href` by itself, so a `data:` SVG an agent
 * wrote could carry what it read to any host. Embedded data and `#id` references stay.
 */
export function avalonSealSvg(element: XmlAST): XmlAST {
  for (const [name, value] of Object.entries(element.props)) {
    if (namesOutside(name, value)) delete element.props[name];
  }
  const style = element.props.style;
  if (style !== undefined && typeof style === "object") {
    for (const [name, value] of Object.entries(style)) {
      if (namesOutside(name, value)) delete (style as Record<string, unknown>)[name];
    }
  }
  if (element.styles !== undefined && namesOutside("style", element.styles)) {
    element.styles = undefined;
  }
  // A `<style>` sheet that imports or points outside goes whole.
  element.children = element.children.filter(
    (child) =>
      typeof child !== "string" ||
      element.tag !== "style" ||
      !(/@import/i.test(child) || namesOutside("style", child)),
  );
  for (const child of element.children) if (typeof child !== "string") avalonSealSvg(child);
  return element;
}
