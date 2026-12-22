import { avalonSpaceBoundAction } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import type { AvalonSpaceRecordSlot } from "@t3tools/contracts";
import { lazy, Suspense } from "react";

import type { AvalonSpaceKit } from "./state/avalonSpaceKit";

const AvalonWorkItemInline = lazy(() =>
  import("./AvalonWorkItemScreen").then((mod) => ({ default: mod.AvalonWorkItemInline })),
);
const AvalonProjectInline = lazy(() =>
  import("./AvalonProjectScreen").then((mod) => ({ default: mod.AvalonProjectInline })),
);
const AvalonClientInline = lazy(() =>
  import("./AvalonClientScreen").then((mod) => ({ default: mod.AvalonClientInline })),
);

/**
 * Canonical governed record actions for a Space record page, bound strictly to the viewer's
 * currently opened record from `kit.view.opened` and `kit.param`.
 */
export function AvalonSpaceRecordActions(props: {
  readonly kit: AvalonSpaceKit;
  readonly slot: AvalonSpaceRecordSlot;
}) {
  const bound = avalonSpaceBoundAction(props.kit, props.slot);
  if (!bound) return null;
  const { resolved, scope } = bound;
  const { target } = props.kit;
  let panel = null;
  switch (resolved.slot) {
    case "taskActions":
      panel = (
        <AvalonWorkItemInline
          key={scope}
          {...target}
          itemKey={resolved.key}
          expect={{ _tag: "task" }}
        />
      );
      break;
    case "projectActions":
      panel = <AvalonProjectInline key={scope} {...target} projectKey={resolved.key} />;
      break;
    case "clientActions":
      panel = (
        <AvalonClientInline
          key={scope}
          {...target}
          clientKey={resolved.key}
          {...(props.kit.clientTools ? { tools: props.kit.clientTools } : {})}
        />
      );
      break;
    case "invoiceActions":
      panel = (
        <AvalonWorkItemInline
          key={scope}
          {...target}
          itemKey={resolved.key}
          expect={{ _tag: "invoice" }}
        />
      );
      break;
    case "entryActions":
      panel = (
        <AvalonWorkItemInline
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
