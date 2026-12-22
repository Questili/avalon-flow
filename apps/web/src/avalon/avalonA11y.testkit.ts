import { expect } from "vite-plus/test";

const INTERACTIVE = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
  ...[
    "button",
    "link",
    "checkbox",
    "radio",
    "switch",
    "tab",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "combobox",
    "slider",
    "spinbutton",
    "textbox",
    "searchbox",
  ].map((role) => `[role="${role}"]`),
].join(",");

const FIELD =
  "input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]),select,textarea";

/** Rendered and exposed: laid out, not inside a hidden, inert or aria-hidden subtree. */
function exposed(element: Element): boolean {
  if (element.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
  if (element.getClientRects().length === 0) return false;
  return getComputedStyle(element).visibility !== "hidden";
}

const text = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

function labelledBy(element: Element): string {
  const ids = element.getAttribute("aria-labelledby");
  if (ids === null) return "";
  return text(
    ids
      .split(/\s+/)
      .map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "")
      .join(" "),
  );
}

function fieldLabel(element: Element): string {
  const own = labelledBy(element) || text(element.getAttribute("aria-label"));
  if (own !== "") return own;
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  ) {
    const labels = [...(element.labels ?? [])].map((label) => text(label.textContent)).join(" ");
    if (text(labels) !== "") return text(labels);
  }
  return text(element.getAttribute("title"));
}

/** The accessible name as the accname rules give it for these elements, in the order they apply. */
function accessibleName(element: Element): string {
  const field = fieldLabel(element);
  if (field !== "") return field;
  if (element.matches(FIELD)) return text(element.getAttribute("placeholder"));
  const content = text(
    [...element.querySelectorAll("img[alt],svg title")]
      .map((part) => (part instanceof HTMLImageElement ? part.alt : part.textContent))
      .join(" ") +
      " " +
      text((element as HTMLElement).innerText ?? element.textContent),
  );
  return content;
}

/**
 * What a screen reader and a keyboard user need from a rendered Avalon screen: every control has a
 * name, every form field has a label (a placeholder is not one), and no id repeats.
 */
function avalonScreenA11yProblems(root: ParentNode = document) {
  const doc = root instanceof Document ? root : (root as Element).ownerDocument;
  const unnamed = [...root.querySelectorAll(INTERACTIVE)]
    .filter(exposed)
    .filter((element) => accessibleName(element) === "")
    .map((element) => element.outerHTML.slice(0, 160));
  const unlabelled = [...root.querySelectorAll(FIELD)]
    .filter(exposed)
    .filter((element) => fieldLabel(element) === "")
    .map((element) => element.outerHTML.slice(0, 160));
  const seen = new Map<string, number>();
  for (const element of doc.querySelectorAll("[id]")) {
    if (element.id !== "") seen.set(element.id, (seen.get(element.id) ?? 0) + 1);
  }
  const duplicateIds = [...seen].filter(([, count]) => count > 1).map(([id]) => id);
  return { unnamed, unlabelled, duplicateIds };
}

export function expectAvalonScreenAccessible(root: ParentNode = document) {
  expect(avalonScreenA11yProblems(root)).toEqual({ unnamed: [], unlabelled: [], duplicateIds: [] });
}
