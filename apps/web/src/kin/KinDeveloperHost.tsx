import { useAtomValue } from "@effect/atom-react";

import { kinDeveloperOnAtom } from "./kinDeveloperState";
import { kinLazy, KinLazy } from "./KinLazy";

const LazyDeveloperHost = kinLazy(() =>
  import("./KinDeveloper").then((module) => ({ default: module.KinDeveloperHost })),
);

/** The corner marker and its panel on every screen, loaded only while developer mode is on. */
export function KinDeveloperHost() {
  const on = useAtomValue(kinDeveloperOnAtom);
  if (!on) return null;
  return (
    <KinLazy line fallback={null}>
      <LazyDeveloperHost />
    </KinLazy>
  );
}
