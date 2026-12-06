import {
  kinDeveloperSection,
  type KinDeveloperSection,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import type { KinBlockDays } from "@t3tools/client-runtime/kin/kinBlocks";
import type { EnvironmentId, KinChatId, KinMessageId, KinWakeupId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";

const ON_KEY = "t3code:kin:developer";
const CORNER_KEY = "t3code:kin:developer-corner";
const SECTION_KEY = "t3code:kin:developer-section";

const KIN_DEVELOPER_CORNERS = ["top-right", "bottom-right", "bottom-left", "top-left"] as const;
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

/** One reply or one message in a chat, which a hint in the chat opens the panel on. */
export interface KinDeveloperFocus {
  readonly environmentId: EnvironmentId;
  readonly chatId: KinChatId;
  readonly wakeupId: KinWakeupId | null;
  readonly messageId: KinMessageId | null;
}

export interface KinDeveloperPanel {
  readonly section: KinDeveloperSection;
  readonly focus: KinDeveloperFocus | null;
}

export const kinDeveloperPanelAtom = Atom.make<KinDeveloperPanel | null>(null).pipe(
  Atom.withLabel("kin:developer:panel"),
);

/** The server the developer picked for this visit; null follows the open chat, then the usual one. */
export const kinDeveloperEnvironmentAtom = Atom.make<EnvironmentId | null>(null).pipe(
  Atom.withLabel("kin:developer:environment"),
);

export const kinDeveloperDaysAtom = Atom.make<KinBlockDays>(1).pipe(
  Atom.withLabel("kin:developer:days"),
);

/** The section opened last on this device, so the panel comes back where it was. */
const savedKinDeveloperSection = (): KinDeveloperSection =>
  (typeof window === "undefined" ? null : kinDeveloperSection(read(SECTION_KEY))) ?? "blocks";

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

/** Opens the panel on a section (the last one by default) or on one reply or message. */
export function openKinDeveloperPanel(
  open: { readonly section?: KinDeveloperSection; readonly focus?: KinDeveloperFocus } = {},
) {
  const section = open.focus === undefined ? (open.section ?? savedKinDeveloperSection()) : "chat";
  write(SECTION_KEY, section);
  if (open.focus !== undefined)
    appAtomRegistry.set(kinDeveloperEnvironmentAtom, open.focus.environmentId);
  appAtomRegistry.set(kinDeveloperPanelAtom, { section, focus: open.focus ?? null });
}

export const closeKinDeveloperPanel = () => appAtomRegistry.set(kinDeveloperPanelAtom, null);

/** The shortcut: turns developer mode on if needed and opens the panel, or closes an open one. */
export function toggleKinDeveloperPanel() {
  if (appAtomRegistry.get(kinDeveloperPanelAtom) !== null) return closeKinDeveloperPanel();
  if (!appAtomRegistry.get(kinDeveloperOnAtom)) setKinDeveloperOn(true);
  openKinDeveloperPanel();
}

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
