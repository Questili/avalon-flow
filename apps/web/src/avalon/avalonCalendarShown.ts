const PREFIX = "t3code:avalon:calendar-hidden:";

/** Whether this browser shows calendar events in Dates (`avalonCalendarDeviceKey`); on until turned off here. */
export function avalonCalendarShownHere(key: string) {
  try {
    return window.localStorage.getItem(`${PREFIX}${key}`) !== "1";
  } catch {
    return true;
  }
}

export function rememberAvalonCalendarShown(key: string, shown: boolean) {
  try {
    if (shown) window.localStorage.removeItem(`${PREFIX}${key}`);
    else window.localStorage.setItem(`${PREFIX}${key}`, "1");
  } catch {
    // Storage off: the switch holds for this visit.
  }
}
