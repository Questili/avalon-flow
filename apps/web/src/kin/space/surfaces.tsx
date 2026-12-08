import { cn } from "../../lib/utils";

/**
 * The three planes every block sits on: the space's canvas, a recessed well (a board's lanes, a
 * table's bands) and a raised surface (figures, lists, cards). They are mixed from the theme's own
 * colours, so a custom theme keeps its steps.
 */
export const SPACE_CANVAS = "bg-foreground/[0.022] dark:bg-background";

export const SPACE_WELL = "bg-foreground/[0.04] dark:bg-foreground/[0.04]";

/**
 * A raised surface's fill, opaque so a sticky header can sit on it. A dark theme's card is close to
 * its canvas, so there the fill is lifted from the theme's own text and canvas colours; the page sets
 * the mix once as a variable (`SPACE_VARS`) for every surface under it.
 */
export const SPACE_FILL = "bg-card dark:bg-(--space-lift)";

export const SPACE_VARS = {
  "--space-lift": "color-mix(in srgb, var(--foreground) 7%, var(--background))",
} as React.CSSProperties;

export const SPACE_RAISED = `border border-border ${SPACE_FILL} shadow-xs/5 dark:border-foreground/10`;

/** A hairline between rows inside a raised surface. */
export const SPACE_HAIRLINE = "border-border/70 dark:border-foreground/[0.08]";

/** A row or card that opens: quiet at rest, a fill on hover, the blue tint while it is open. */
export const SPACE_ROW_STATES =
  "outline-none transition-colors duration-150 motion-reduce:transition-none hover:bg-foreground/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-foreground/[0.06] aria-[current=true]:bg-primary/[0.07] dark:aria-[current=true]:bg-primary/[0.16]";

/** The surface a raised block draws in. */
export function SpaceSurface(props: React.ComponentProps<"div">) {
  const { className, ...rest } = props;
  return <div className={cn("rounded-xl", SPACE_RAISED, className)} {...rest} />;
}

/** One quiet line where a block has nothing to draw, in the block's own frame. */
export function SpaceNote(props: {
  readonly children: React.ReactNode;
  readonly className?: string;
}) {
  return (
    <p
      className={cn(
        "flex min-h-16 items-center justify-center rounded-xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground",
        props.className,
      )}
    >
      {props.children}
    </p>
  );
}
