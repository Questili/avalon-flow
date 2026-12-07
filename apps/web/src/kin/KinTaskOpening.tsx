import { T } from "gt-react";

import { kinOpeningTitle } from "./kinNextCode";

// Still bars: this shows for a moment while the task's code arrives, so nothing moves on it.
const BAR = "rounded-sm bg-muted-foreground/15";

/**
 * A task's page as it looks while its code is still arriving: the title of the row that opened it,
 * and the same bars the task shows while its details load, so the tap lands somewhere at once.
 */
export function KinTaskOpening(props: { readonly itemKey: string }) {
  return (
    <div
      role="region"
      aria-label={props.itemKey}
      className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col"
    >
      <div className="flex flex-col gap-2 p-6 max-sm:pb-4">
        <h2 className="text-xl leading-snug font-semibold">
          {kinOpeningTitle(props.itemKey) ?? props.itemKey}
        </h2>
        <p className="text-sm text-muted-foreground">
          <T>Loading…</T>
        </p>
      </div>
      <div className="flex w-full flex-col gap-2 px-6 pb-6" role="status">
        <div className={`${BAR} h-4 w-4/5`} />
        <div className={`${BAR} h-3.5 w-3/5`} />
        <div className={`${BAR} h-3.5 w-2/5`} />
      </div>
    </div>
  );
}
