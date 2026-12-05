import type { KinWakeupId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";

const ON_KEY = "t3code:kin:developer";
const CORNER_KEY = "t3code:kin:developer-corner";

export const KIN_DEVELOPER_CORNERS = [
  "top-right",
  "bottom-right",
  "bottom-left",
  "top-left",
] as const;
export type KinDeveloperCorner = (typeof KIN_DEVELOPER_CORNERS)[number];

function read(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage off: the choice holds for this visit.
  }
}

const savedCorner = (): KinDeveloperCorner => {
  const saved = read(CORNER_KEY);
  return KIN_DEVELOPER_CORNERS.find((corner) => corner === saved) ?? "top-right";
};

/** Developer mode on this device; off until turned on here. */
export const kinDeveloperOnAtom = Atom.make(
  typeof window !== "undefined" && read(ON_KEY) === "1",
).pipe(Atom.withLabel("kin:developer:on"));

export const kinDeveloperCornerAtom = Atom.make<KinDeveloperCorner>(
  typeof window === "undefined" ? "top-right" : savedCorner(),
).pipe(Atom.withLabel("kin:developer:corner"));

/** The marker put away until the page reloads; the mode stays on. */
export const kinDeveloperMarkerHiddenAtom = Atom.make(false).pipe(
  Atom.withLabel("kin:developer:marker-hidden"),
);

export type KinDeveloperPanel =
  | { readonly view: "top" }
  | { readonly view: "chat"; readonly turn: KinWakeupId | null };

export const kinDeveloperPanelAtom = Atom.make<KinDeveloperPanel | null>(null).pipe(
  Atom.withLabel("kin:developer:panel"),
);

export function setKinDeveloperOn(on: boolean) {
  write(ON_KEY, on ? "1" : null);
  appAtomRegistry.set(kinDeveloperOnAtom, on);
  if (!on) appAtomRegistry.set(kinDeveloperPanelAtom, null);
  else appAtomRegistry.set(kinDeveloperMarkerHiddenAtom, false);
}

export function setKinDeveloperCorner(corner: KinDeveloperCorner) {
  write(CORNER_KEY, corner);
  appAtomRegistry.set(kinDeveloperCornerAtom, corner);
}

export const openKinDeveloperPanel = (panel: KinDeveloperPanel | null) =>
  appAtomRegistry.set(kinDeveloperPanelAtom, panel);

/** The corner nearest a point in a box, for a dropped marker. */
export function kinNearestCorner(
  x: number,
  y: number,
  box: { readonly width: number; readonly height: number },
): KinDeveloperCorner {
  const top = y < box.height / 2;
  const left = x < box.width / 2;
  return top ? (left ? "top-left" : "top-right") : left ? "bottom-left" : "bottom-right";
}
