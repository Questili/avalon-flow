import {
  kinSpaceRecordActionScope,
  kinSpaceRecordActionTarget,
} from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import type { KinSpaceRecordSlot } from "@t3tools/contracts";
import { lazy, Suspense } from "react";

import type { KinSpaceKit } from "./state/kinSpaceKit";

const KinWorkItemInline = lazy(() =>
  import("./KinWorkItemScreen").then((mod) => ({ default: mod.KinWorkItemInline })),
);
const KinProjectInline = lazy(() =>
  import("./KinProjectScreen").then((mod) => ({ default: mod.KinProjectInline })),
);
const KinClientInline = lazy(() =>
  import("./KinClientScreen").then((mod) => ({ default: mod.KinClientInline })),
);

/**
 * Canonical governed record actions for a Space record page, bound strictly to the viewer's
 * currently opened record from `kit.view.opened` and `kit.param`.
 */
export function KinSpaceRecordActions(props: {
  readonly kit: KinSpaceKit;
  readonly slot: KinSpaceRecordSlot;
}) {
  const resolved = kinSpaceRecordActionTarget(props.kit, props.slot);
  if (resolved === null) return null;
  const { target } = props.kit;
  const scope = kinSpaceRecordActionScope(props.kit, resolved);
  let panel = null;
  switch (resolved.slot) {
    case "taskActions":
      panel = (
        <KinWorkItemInline
          key={scope}
          {...target}
          itemKey={resolved.key}
          expect={{ _tag: "task" }}
        />
      );
      break;
    case "projectActions":
      panel = <KinProjectInline key={scope} {...target} projectKey={resolved.key} />;
      break;
    case "clientActions":
      panel = (
        <KinClientInline
          key={scope}
          {...target}
          clientKey={resolved.key}
          {...(props.kit.clientTools ? { tools: props.kit.clientTools } : {})}
        />
      );
      break;
    case "invoiceActions":
      panel = (
        <KinWorkItemInline
          key={scope}
          {...target}
          itemKey={resolved.key}
          expect={{ _tag: "invoice" }}
        />
      );
      break;
    case "entryActions":
      panel = (
        <KinWorkItemInline
          key={scope}
          {...target}
          itemKey={resolved.key}
          expect={{ _tag: "entry", list: resolved.register }}
        />
      );
      break;
  }
  return <Suspense fallback={null}>{panel}</Suspense>;
}
