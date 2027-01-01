import { cn } from "../../lib/utils";
import { SPACE_FILL } from "./surfaces";

/** One column reads best narrow; a side column or a board keeps the room it needs. */
const spaceWidth = (wide: boolean) => (wide ? "max-w-7xl" : "max-w-5xl");

export function SpaceCanvas(props: {
  readonly main?: boolean;
  readonly hidden?: boolean;
  readonly wide?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-gutter-both",
        props.hidden && (props.main ? "hidden" : "hidden lg:block"),
      )}
    >
      <div
        className={cn(
          "group/canvas mx-auto flex w-full flex-col gap-6 px-3 py-4 sm:gap-8 sm:px-6 sm:py-6 lg:px-8",
          spaceWidth(props.wide === true),
        )}
      >
        {props.children}
      </div>
    </div>
  );
}

/** The open record: beside its list where both have room, else the whole page, as it is as `main`. */
export function SpacePane(props: {
  readonly label: string;
  readonly main: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <aside
      aria-label={props.label}
      className={cn(
        "flex min-h-0 w-full flex-col overflow-y-auto scrollbar-gutter-both",
        !props.main &&
          "@min-[62rem]/space:w-[30rem] @min-[62rem]/space:shrink-0 @min-[62rem]/space:border-s @min-[62rem]/space:border-border @min-[62rem]/space:shadow-lg/5 dark:@min-[62rem]/space:border-foreground/10",
        SPACE_FILL,
      )}
    >
      {props.children}
    </aside>
  );
}
