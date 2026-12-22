import { msg } from "gt-i18n";

import type { AvalonAppGate } from "./avalonAppGate.ts";
import type { AvalonLink } from "./avalonHost.ts";

/** The words of the phone's update screen and of Settings › Avalon's computer › Phone apps. */
export const AVALON_APP_COPY = {
  update: {
    title: "Update Avalon Flow",
    detail:
      "This app is older than your company's Avalon Flow. Install the newest version to keep going.",
    openFailed:
      "Couldn't open the link. Ask the person who runs your company's Avalon Flow for it.",
    alreadyUpdated: "Already updated? Close Avalon Flow and open it again.",
    noLink: "Ask the person who runs your company's Avalon Flow for the update link.",
    checkAgain: msg("Check again"),
  },
  updating: {
    title: "Updating Avalon Flow",
    detail: "Getting the newest Avalon Flow. It opens again by itself.",
  },
  hostOlder:
    "This company's Avalon Flow is older than this app. Ask its owner to update its computer.",
  phoneApps: {
    title: "Phone apps",
    unreadable: "Couldn't load the phone apps.",
    minimum: (level: number) => `Phones need app release ${level} or newer`,
    anyVersion: "Any app release can open Avalon Flow",
    iosLink: (set: boolean) => `iPhone update link: ${set ? "set" : "not set"}`,
    androidLink: (set: boolean) => `Android update link: ${set ? "set" : "not set"}`,
    unknownPerson: "Unknown person",
    os: (os: string | null) => (os === "iOS" ? "iPhone" : os === "Android" ? "Android" : null),
    build: (version: string, level: number | null) =>
      `${version}, ${level === null ? "release unknown" : `release ${level}`}`,
    below: "Can't open Avalon Flow",
    none: "No phone has opened Avalon Flow in the last 30 days.",
    footer:
      "Whoever set up Avalon Flow's computer sets the oldest release and the update links there. Avalon Flow restarts to apply them.",
  },
} as const;

const STORE_LABELS: Readonly<Record<string, string>> = {
  "testflight.apple.com": "Open TestFlight",
  "apps.apple.com": "Open the App Store",
  "play.google.com": "Open Google Play",
};

/** The update button's words, named for where the host's link leads. */
export function updateButtonLabel(link: string): string {
  const host = URL.canParse(link) ? new URL(link).hostname : "";
  return STORE_LABELS[host] ?? "Get the update";
}

/** The host only sets `https` links; anything else in an answer gets no button. */
function httpsLink(link: string | null): AvalonAppScreen | null {
  if (link === null || !URL.canParse(link)) return null;
  const url = new URL(link);
  return url.protocol === "https:"
    ? { _tag: "store", link: url.href, label: updateButtonLabel(url.href) }
    : null;
}

/** Where this launch's over-the-air step is: not in this build, under way, or over. */
export type AvalonOverTheAir = "unavailable" | "running" | "finished";

/** What the phone draws where the Avalon home mounts. */
export type AvalonAppScreen =
  | { readonly _tag: "home"; readonly hostOlder: boolean }
  | { readonly _tag: "updating" }
  | { readonly _tag: "store"; readonly link: string; readonly label: string }
  | { readonly _tag: "noLink" };

export function avalonAppScreen(input: {
  /** Until the host says this app is too old, the home draws: a cold start never waits on the gate. */
  readonly link: AvalonLink;
  readonly gate: AvalonAppGate;
  readonly overTheAir: AvalonOverTheAir;
}): AvalonAppScreen {
  const { link, gate, overTheAir } = input;
  if (link !== "connected") return { _tag: "home", hostOlder: false };
  switch (gate._tag) {
    case "ok":
      return { _tag: "home", hostOlder: false };
    case "hostOlder":
      return { _tag: "home", hostOlder: true };
    case "checking":
      return { _tag: "home", hostOlder: false };
    case "updateNeeded":
      if (overTheAir === "running") return { _tag: "updating" };
      return httpsLink(gate.link) ?? { _tag: "noLink" };
  }
}
