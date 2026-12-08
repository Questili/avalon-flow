// Every address the page was asked to load, kept even when the element is gone: a request to a
// host that does not resolve fails, its <img> is swapped for a fallback, and Chromium records no
// resource timing for it, so the DOM and `performance` alone would miss it.
const attempted: Array<string> = [];
const LOADING = ["src", "srcset", "poster", "data", "background", "href", "xlink:href"];

function note(element: Element | null, name: string, value: unknown) {
  const attribute = name.toLowerCase();
  if (typeof value !== "string" || !LOADING.includes(attribute)) return;
  // A link's target loads only when a person opens it.
  if (attribute.endsWith("href") && (element?.tagName === "A" || element?.tagName === "AREA"))
    return;
  if (attribute === "srcset") {
    attempted.push(...value.split(",").map((one) => one.trim().split(/\s+/)[0] ?? ""));
  } else attempted.push(value);
}

function noteTree(node: Node) {
  if (!(node instanceof Element)) return;
  for (const element of [node, ...node.querySelectorAll("*")]) {
    for (const attribute of element.attributes) note(element, attribute.name, attribute.value);
  }
}

const setAttribute = Element.prototype.setAttribute;
Element.prototype.setAttribute = function (name: string, value: string) {
  note(this, name, value);
  return setAttribute.call(this, name, value);
};
const setAttributeNS = Element.prototype.setAttributeNS;
Element.prototype.setAttributeNS = function (namespace, name: string, value: string) {
  note(this, name, value);
  return setAttributeNS.call(this, namespace, name, value);
};
for (const [type, names] of [
  [HTMLImageElement, ["src", "srcset"]],
  [HTMLSourceElement, ["src", "srcset"]],
  [HTMLMediaElement, ["src"]],
  [HTMLVideoElement, ["poster"]],
  [HTMLIFrameElement, ["src"]],
  [HTMLLinkElement, ["href"]],
] as const) {
  for (const name of names) {
    const property = Object.getOwnPropertyDescriptor(type.prototype, name);
    if (!property?.set) continue;
    const set = property.set;
    Object.defineProperty(type.prototype, name, {
      ...property,
      set(this: Element, value: unknown) {
        note(this, name, value);
        set.call(this, value);
      },
    });
  }
}
const fetchOriginal = globalThis.fetch;
globalThis.fetch = (input, init) => {
  attempted.push(input instanceof Request ? input.url : String(input));
  return fetchOriginal(input, init);
};
const open = XMLHttpRequest.prototype.open as (...args: Array<unknown>) => void;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: Array<unknown>) {
  attempted.push(String(args[1]));
  return open.apply(this, args);
} as typeof XMLHttpRequest.prototype.open;
new MutationObserver((records) => {
  for (const record of records) {
    record.addedNodes.forEach(noteTree);
    if (record.type === "attributes" && record.target instanceof Element) {
      const name = record.attributeName ?? "";
      note(record.target, name, record.target.getAttribute(name));
    }
  }
}).observe(document, { subtree: true, childList: true, attributes: true });

function outsideOf(address: string) {
  try {
    const url = new URL(address, location.href);
    return !/^(?:data|blob):$/.test(url.protocol) && url.origin !== location.origin;
  } catch {
    return false;
  }
}

/**
 * Every address the page fetched or was asked to fetch by itself that is not the app's own: what
 * the DOM names now (link targets excepted), what any element or script was ever given to load,
 * and what the browser requested.
 */
export function outsideRequests(): ReadonlyArray<string> {
  noteTree(document.documentElement);
  const styled = [...document.querySelectorAll("[style]")].flatMap((element) =>
    [...(element.getAttribute("style") ?? "").matchAll(/url\(\s*['"]?([^'")]+)/g)].map(
      (match) => match[1]!,
    ),
  );
  const requested = performance.getEntriesByType("resource").map((entry) => entry.name);
  return [...new Set([...attempted, ...styled, ...requested])].filter(
    (address) => address !== "" && outsideOf(address),
  );
}
