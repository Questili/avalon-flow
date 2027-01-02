/** What this device says about its own network, apart from whether Avalon Flow's computer answers. */
export interface AvalonDeviceNetwork {
  /** True only when the device knows it is offline; a guess counts as online. */
  readonly offline: () => boolean;
  readonly subscribe: (changed: () => void) => () => void;
}

/** A browser's own. React Native has no `onLine`, so the phone app sets its own at startup. */
const browserNetwork: AvalonDeviceNetwork = {
  offline: () => (globalThis.navigator as Navigator | undefined)?.onLine === false,
  subscribe: (changed) => {
    if (typeof globalThis.addEventListener !== "function") return () => undefined;
    globalThis.addEventListener("online", changed);
    globalThis.addEventListener("offline", changed);
    return () => {
      globalThis.removeEventListener("online", changed);
      globalThis.removeEventListener("offline", changed);
    };
  },
};

let network = browserNetwork;

/** Returns what puts the previous one back. */
export const setAvalonDeviceNetwork = (next: AvalonDeviceNetwork): (() => void) => {
  const before = network;
  network = next;
  return () => {
    network = before;
  };
};

export const avalonDeviceOffline = () => network.offline();
export const subscribeAvalonDeviceNetwork = (changed: () => void) => network.subscribe(changed);
