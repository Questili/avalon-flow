import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { useManagedPolicy } from "../../state/managedPolicy";

/** The organization whose policy locks `key` on this host, read as T3's settings rows read it. */
export function useAvalonManagedBy(environmentId: EnvironmentId, key: keyof ServerSettings) {
  const policy = useManagedPolicy(environmentId);
  return isManagedSettingPath(policy, key) ? policy?.organization : undefined;
}

/** A locked control's `disabled` and the id of the line that says why; nothing when it is not locked. */
export const avalonManagedControlProps = (managedBy: string | undefined, id: string) =>
  managedBy === undefined ? {} : { disabled: true, "aria-describedby": id };

/**
 * A locked row's second line: what it had, then T3's lock words on a line of their own. Printed,
 * not a tooltip, so a touch screen and a screen reader get the reason too.
 */
export function AvalonManagedDetail(props: {
  readonly managedBy: string | undefined;
  readonly id: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  if (props.managedBy === undefined) return props.children;
  return (
    <>
      {props.children}
      <span id={props.id} className="block">
        {gt`Managed by ${{ organization: props.managedBy }}.`}
      </span>
    </>
  );
}
