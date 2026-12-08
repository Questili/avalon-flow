/**
 * Every address the page would fetch by itself that is not the app's own: what the DOM names
 * (link targets excepted, which load only when opened) and what the browser already requested.
 */
export function outsideRequests(): ReadonlyArray<string> {
  const named = [...document.querySelectorAll("*")].flatMap((element) => [
    ...["src", "poster", "data", "background", "href", "xlink:href"].flatMap((name) =>
      element.tagName === "A" && name === "href" ? [] : (element.getAttribute(name) ?? []),
    ),
    ...(element.getAttribute("srcset") ?? "").split(",").map((one) => one.trim().split(/\s+/)[0]!),
    ...[...(element.getAttribute("style") ?? "").matchAll(/url\(\s*['"]?([^'")]+)/g)].map(
      (match) => match[1]!,
    ),
  ]);
  const requested = performance.getEntriesByType("resource").map((entry) => entry.name);
  return [...named, ...requested].filter(
    (address) =>
      address !== "" &&
      !/^(?:data|blob):/i.test(address) &&
      new URL(address, location.href).origin !== location.origin,
  );
}
