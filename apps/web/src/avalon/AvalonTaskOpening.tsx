import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { useAvalonOpeningTitle } from "./avalonNextCode";

// Still bars: this shows for a moment while the task arrives, so nothing moves on it.
const BAR = "rounded-sm bg-muted-foreground/15";

/**
 * The task's header while it loads, laid out as the loaded one (the status row above the title,
 * room for the close button beside it), so the title stays put when the details arrive.
 */
export function AvalonTaskLoadingHeader(props: { readonly title: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 pe-8 wrap-break-word">
      <div aria-hidden className="flex h-8 items-center sm:h-7">
        <div className={`${BAR} h-5 w-20 rounded-full`} />
      </div>
      {props.title}
    </div>
  );
}

/**
 * The loading title: the pressed row's title, or a still bar when none opened it, so a bare key
 * never stands in as the page's heading (readers still hear the key).
 */
export function AvalonTaskOpeningTitle(props: { readonly itemKey: string }) {
  const title = useAvalonOpeningTitle(props.itemKey);
  if (title !== null) return title;
  return (
    <>
      <span className="sr-only">{props.itemKey}</span>
      <span aria-hidden className={`${BAR} inline-block h-5 w-3/5 align-middle`} />
    </>
  );
}

/** Says what is loading, over the same still bars wherever a task loads. */
export function AvalonTaskLoadingBars(props: { readonly noun: string }) {
  const gt = useGT();
  const label = gt`Loading ${{ noun: props.noun }}`;
  return (
    <div role="status" aria-label={label} className="flex w-full flex-col gap-2 px-6 pb-6">
      <span className="sr-only">{label}</span>
      <div aria-hidden className={`${BAR} h-4 w-4/5`} />
      <div aria-hidden className={`${BAR} h-3.5 w-3/5`} />
      <div aria-hidden className={`${BAR} h-3.5 w-2/5`} />
    </div>
  );
}

/**
 * A task's page as it looks while its code is still arriving: the title of the row that opened it
 * in the loaded page's place, so the tap lands somewhere at once and nothing jumps after.
 */
export function AvalonTaskOpening(props: { readonly itemKey: string; readonly noun: string }) {
  const title = useAvalonOpeningTitle(props.itemKey) ?? props.itemKey;
  return (
    <div
      role="region"
      aria-label={title}
      className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col"
    >
      <div className="flex flex-col gap-2 p-6 max-sm:pb-4">
        <AvalonTaskLoadingHeader
          title={
            <h2 className="text-xl leading-snug font-semibold">
              <AvalonTaskOpeningTitle itemKey={props.itemKey} />
            </h2>
          }
        />
      </div>
      <AvalonTaskLoadingBars noun={props.noun} />
    </div>
  );
}
