import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonSettingsPage } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { type RouterHistory, useLocation, useRouter } from "@tanstack/react-router";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom, type AvalonLeadFormTarget } from "./avalonLeadForm";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";
import { avalonListAt, avalonReturnHref } from "./avalonListSwitch";
import {
  avalonSettingsPageHolding,
  avalonSettingsRowHolding,
  avalonSettingsSubpageHolding,
} from "./avalonSettingsHolding";
import { avalonHostKeptTarget } from "./useAvalonHost";

export function avalonMovedSettingsSearch(host: AvalonHost, page: AvalonSettingsPage, at: string) {
  if (avalonHostKeptTarget(host) === null) return null;
  const settings = avalonSettingsPageHolding(page, at);
  const row = avalonSettingsRowHolding(at);
  const open = avalonSettingsSubpageHolding(at);
  return {
    settings,
    ...(row === undefined ? {} : { at: row }),
    ...(open === undefined ? {} : { open }),
  };
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Settings was opened over this page, so closing it is one step back. */
    avalonSettingsPushed?: boolean;
    /** How many entries, one per subpage or profile, Settings has opened over the one it was opened on. */
    avalonSettingsSteps?: number;
    /** The subpage this section was opened over, for its header's Back arrow. */
    avalonSettingsBackTo?: string | undefined;
  }
}

// Settings lives in the address over whatever Avalon page is open, as the profile sheet does, so a
// link opens it on a section and Back closes only Settings.
const SETTINGS_PARAM = "settings";
// What Memory opens filtered to, from a search result.
const FIND_PARAM = "find";
// The setting a search found, by its settings-search id. Not the hash: the app's settings pages
// act on a hash themselves, and Avalon's Settings lands on the row its own way.
const AT_PARAM = "at";
// The subpage open inside the section: a teammate on Team, a connection on Connections.
const OPEN_PARAM = "open";

/** The open section: null while Settings is closed, "" when it is open with none chosen. */
export function avalonSettingsSectionIn(searchStr: string): string | null {
  return new URLSearchParams(searchStr).get(SETTINGS_PARAM);
}

/** The settings-search id of the setting Settings opens at, or "". */
export const avalonSettingsAtIn = (searchStr: string): string =>
  new URLSearchParams(searchStr).get(AT_PARAM) ?? "";

/** The words Memory opens filtered to, or "". */
export const avalonSettingsFindIn = (searchStr: string): string =>
  new URLSearchParams(searchStr).get(FIND_PARAM) ?? "";

/** The subpage open inside the section, as the page that draws it names it, or "". */
const avalonSettingsOpenIn = (searchStr: string): string =>
  new URLSearchParams(searchStr).get(OPEN_PARAM) ?? "";

/** What a section opens at. */
interface AvalonSettingsSpot {
  /** What Memory opens filtered to; the account or computer a page for this computer opens on. */
  readonly find?: string | undefined;
  /** The setting the section scrolls to, by its settings-search id. */
  readonly at?: string | undefined;
  /** The subpage it opens on, one step over the section, so Back goes to the section. */
  readonly open?: string | undefined;
}

/** The address of the page at `href` with Settings open on `section` over it; null closes it. */
export function avalonSettingsHref(
  href: string,
  section: string | null,
  spot: AvalonSettingsSpot = {},
): string {
  const url = new URL(href, "http://avalon.invalid");
  const params = [
    [SETTINGS_PARAM, section ?? undefined],
    [FIND_PARAM, spot.find || undefined],
    [AT_PARAM, spot.at],
    [OPEN_PARAM, spot.open || undefined],
  ] as const;
  for (const [param, value] of params) {
    url.searchParams.delete(param);
    if (value !== undefined) url.searchParams.set(param, value);
  }
  const search = url.searchParams.toString();
  return `${url.pathname}${search === "" ? "" : `?${search}`}${url.hash}`;
}

const hereIn = ({ location }: RouterHistory) =>
  `${location.pathname}${location.search}${location.hash}`;

const stepsIn = ({ location }: RouterHistory) => location.state.avalonSettingsSteps ?? 0;

/** Runs `act` on the entry Settings was opened on, once every subpage opened over it is behind. */
function pastAvalonSubpages(history: RouterHistory, act: () => void): void {
  const steps = stepsIn(history);
  if (steps === 0) return act();
  history.flush();
  // The browser goes back on its own time, so what comes next waits for it to arrive.
  const stop = history.subscribe(() => {
    stop();
    if (stepsIn(history) === 0) act();
  });
  history.go(-steps);
}

/** Opens Settings on `section` ("" for none chosen) over the page on screen, at `spot`. */
export function openAvalonSettings(
  history: RouterHistory,
  section = "",
  spot: AvalonSettingsSpot = {},
): void {
  appAtomRegistry.set(avalonPeoplePickAtom, null);
  appAtomRegistry.set(avalonGroupFormAtom, null);
  // An agent form that sent the person to sign in waits for them to come back to it.
  if (appAtomRegistry.get(avalonLeadFormAtom)?.signingIn !== true)
    appAtomRegistry.set(avalonLeadFormAtom, null);
  const { open } = spot;
  // The setting is in the subpage, so the section behind it has none to land on.
  const onSection = open === undefined ? spot : { find: spot.find };
  const { pathname, search, state } = history.location;
  const openSubpage = () => {
    if (open !== undefined) openAvalonSettingsSubpage(history, open, spot.at);
  };
  if (avalonListAt(pathname) !== "avalon") {
    // Outside Avalon's pages, over the Avalon page last open.
    history.push(avalonSettingsHref(avalonReturnHref(), section, onSection));
    return openSubpage();
  }
  if (avalonSettingsSectionIn(search) === null) {
    history.push(avalonSettingsHref(hereIn(history), section, onSection), {
      ...state,
      avalonSettingsPushed: true,
      avalonSettingsSteps: 0,
      avalonSettingsBackTo: undefined,
    });
    return openSubpage();
  }
  // From one section to another keeps the one step back to the page underneath.
  pastAvalonSubpages(history, () => {
    history.replace(avalonSettingsHref(hereIn(history), section, onSection), {
      ...history.location.state,
      avalonSettingsBackTo: undefined,
    });
    openSubpage();
  });
}

/** Opens a subpage of the section on screen, one step further, so Back goes up one level. */
function openAvalonSettingsSubpage(history: RouterHistory, open: string, at?: string): void {
  // Two entries made in one go would reach the browser as one.
  history.flush();
  const section = avalonSettingsSectionIn(history.location.search);
  history.push(avalonSettingsHref(hereIn(history), section, { open, at }), {
    ...history.location.state,
    avalonSettingsSteps: stepsIn(history) + 1,
    avalonSettingsBackTo: undefined,
  });
}

/** From a subpage up to `parent`, the subpage it was opened from, or "" for the section itself. */
function closeAvalonSettingsSubpage(history: RouterHistory, parent: string): void {
  if (stepsIn(history) > 0) {
    history.flush();
    return history.back();
  }
  // The address itself opened this subpage, so nothing of Settings is behind it.
  const section = avalonSettingsSectionIn(history.location.search);
  history.replace(
    avalonSettingsHref(hereIn(history), section, { open: parent }),
    history.location.state,
  );
}

/**
 * The subpage the address holds inside the open section ("" for none), and the ways in and out of
 * one. A reload opens it again, and Back goes up one level.
 */
export function useAvalonSettingsSubpage() {
  const { history } = useRouter();
  const open = useLocation({ select: (location) => avalonSettingsOpenIn(location.searchStr) });
  return {
    open,
    enter: (subpage: string) => openAvalonSettingsSubpage(history, subpage),
    leave: (parent = "") => closeAvalonSettingsSubpage(history, parent),
  };
}

/**
 * Another section one step over the subpage on screen, Memory filtered to `find`: Back returns to
 * that subpage, and closing Settings leaves both.
 */
export function openAvalonSettingsOver(
  history: RouterHistory,
  section: string,
  find?: string,
  backTo?: string,
): void {
  history.push(avalonSettingsHref(hereIn(history), section, { find }), {
    ...history.location.state,
    avalonSettingsSteps: stepsIn(history) + 1,
    avalonSettingsBackTo: backTo,
  });
}

/**
 * Settings on `section` in place of the dialog `dialogParam` names, Memory filtered to `find`;
 * Back brings that dialog back.
 */
export function openAvalonSettingsInstead(
  history: RouterHistory,
  section: string,
  dialogParam: string,
  find?: string,
) {
  const { pathname, search, hash, state } = history.location;
  const params = new URLSearchParams(search);
  params.delete(dialogParam);
  const rest = params.toString();
  history.push(
    avalonSettingsHref(`${pathname}${rest === "" ? "" : `?${rest}`}${hash}`, section, { find }),
    {
      ...state,
      avalonSettingsPushed: true,
      avalonSettingsSteps: 0,
      avalonSettingsBackTo: undefined,
    },
  );
}

/**
 * Keeps `form` out of sight while AI accounts is open, and shows it again once the person is back
 * where it was opened: that section of Settings, or the page under Settings once it closes.
 */
function keepLeadFormWaiting(history: RouterHistory, form: AvalonLeadFormTarget) {
  const from = avalonSettingsSectionIn(history.location.search);
  appAtomRegistry.set(avalonLeadFormAtom, form);
  let away = false;
  const stop = history.subscribe(({ location }) => {
    if (appAtomRegistry.get(avalonLeadFormAtom) !== form) return stop();
    const section = avalonSettingsSectionIn(location.search);
    // Closing a subpage on the way to AI accounts passes the section the form came from.
    if (section === "providers") away = true;
    if (!away || (section !== null && section !== from) || section === "providers") return;
    stop();
    appAtomRegistry.set(avalonLeadFormAtom, { ...form, signingIn: false });
  });
}

/**
 * Settings on AI accounts, at one of them if named. The agent's page or agent form it was asked
 * from comes back once Settings closes.
 */
export function openAvalonAiAccounts(history: RouterHistory, instanceId?: string) {
  const form = appAtomRegistry.get(avalonLeadFormAtom);
  if (form !== null) keepLeadFormWaiting(history, { ...form, signingIn: true });
  if (new URLSearchParams(history.location.search).has("agent"))
    return openAvalonSettingsInstead(history, "providers", "agent", instanceId);
  openAvalonSettings(history, "providers", { find: instanceId });
}

/** Leaves Settings altogether, past every subpage open in it. */
export function closeAvalonSettings(history: RouterHistory): void {
  if (history.location.state.avalonSettingsPushed === true) {
    history.flush();
    return history.go(-(stepsIn(history) + 1));
  }
  pastAvalonSubpages(history, () =>
    history.replace(avalonSettingsHref(hereIn(history), null), history.location.state),
  );
}

const FOUND_ATTRIBUTE = "data-avalon-setting-found";
const HANDS_ON = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/**
 * A ref for the open section's scroller: brings the setting the address names into view, focuses
 * and marks it until focus leaves. Rows draw as their data arrives, so it waits for the row and
 * holds it in view while the page above it settles, until the person scrolls, clicks or types.
 */
export function useAvalonSettingLanding() {
  const at = useLocation({ select: (location) => avalonSettingsAtIn(location.searchStr) });
  const router = useRouter();
  return (body: HTMLElement | null) => {
    if (body === null || at === "") return;
    let row: HTMLElement | null = null;
    const center = () => {
      if (row === null) return;
      // Only the page's own scroller moves: scrollIntoView would also shift the dialog's frame.
      const scroller = row.closest<HTMLElement>("[data-settings-page-scroll]") ?? body;
      const box = scroller.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      scroller.scrollTop += rect.top - box.top - Math.max(16, (box.height - rect.height) / 2);
    };
    const settle = () => {
      if (row === null) {
        const found = document.getElementById(at);
        if (found === null || !body.contains(found)) return;
        row = found;
        found.setAttribute(FOUND_ATTRIBUTE, "");
        found.focus({ preventScroll: true });
        found.addEventListener("blur", () => found.removeAttribute(FOUND_ATTRIBUTE), {
          once: true,
        });
      }
      center();
    };
    const watch = new MutationObserver(settle);
    const release = () => {
      watch.disconnect();
      for (const type of HANDS_ON) body.removeEventListener(type, release, true);
      const { pathname, search, hash, state } = router.history.location;
      const params = new URLSearchParams(search);
      if (params.get(AT_PARAM) !== at) return;
      params.delete(AT_PARAM);
      const rest = params.toString();
      router.history.replace(`${pathname}${rest === "" ? "" : `?${rest}`}${hash}`, state);
    };
    watch.observe(body, { childList: true, subtree: true, characterData: true });
    for (const type of HANDS_ON) body.addEventListener(type, release, true);
    settle();
    return () => {
      watch.disconnect();
      for (const type of HANDS_ON) body.removeEventListener(type, release, true);
    };
  };
}
