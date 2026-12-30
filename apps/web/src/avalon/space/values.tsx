import { avalonSpaceCell } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import type { AvalonSpaceField, AvalonSpaceRow } from "@t3tools/contracts/avalonSpace";

import { Badge } from "../../components/ui/badge";
import { cn } from "../../lib/utils";
import { AvalonInitials } from "../AvalonAvatar";
import type { FieldKit } from "./kit";

/**
 * A choice's place among its options, as a shade of the product blue: the first option is the
 * palest and the last the deepest, so a deal's stage reads as how far along it is. Two shades per
 * value, one for each theme; null when the value isn't one of the options.
 */
export function choiceTone(field: AvalonSpaceField | undefined, value: unknown) {
  if (field?.kind !== "choice" || typeof value !== "string") return null;
  const options = field.options ?? [];
  const at = options.findIndex((option) => option.id === value);
  if (at < 0) return null;
  return stageTone(at, options.length);
}

/** The shade for the `at`th of `count` ordered stages, palest first. */
function stageTone(at: number, count: number) {
  const t = count < 2 ? 1 : at / (count - 1);
  const chroma = (0.05 + 0.16 * t).toFixed(3);
  return {
    light: `oklch(${(0.8 - 0.31 * t).toFixed(3)} ${chroma} 264)`,
    dark: `oklch(${(0.5 + 0.17 * t).toFixed(3)} ${chroma} 264)`,
  };
}

/** A small round mark in a choice's shade. */
export function ToneDot(props: {
  readonly tone: { readonly light: string; readonly dark: string } | null;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        props.tone === null ? "bg-muted-foreground/40" : "bg-(--tone) dark:bg-(--tone-dark)",
      )}
      style={
        props.tone === null
          ? undefined
          : ({ "--tone": props.tone.light, "--tone-dark": props.tone.dark } as React.CSSProperties)
      }
    />
  );
}

/**
 * Money as text in tabular figures. The currency sign keeps the digits' weight and steps back only in
 * colour, so a column of amounts reads by its numbers without the sign looking like a stray glyph. A
 * large figure's sign is also a size smaller; a quiet amount (a zero, a muted line) is one colour.
 */
export function Amount(props: {
  readonly text: string;
  readonly className?: string | undefined;
  readonly large?: boolean;
  readonly quiet?: boolean;
}) {
  const [, before = "", digits = "", after = ""] =
    /^(\D*?)(\d.*\d|\d)?(\D*)$/u.exec(props.text) ?? [];
  const sign = cn(
    props.quiet !== true && "text-foreground/65",
    props.large === true && "font-medium",
  );
  const small = props.large === true ? { fontSize: "0.8em" } : undefined;
  return (
    <span
      className={cn(
        "tabular-nums",
        props.quiet === true && "text-muted-foreground",
        props.className,
      )}
    >
      {before === "" ? null : (
        <span className={sign} style={small}>
          {before}
        </span>
      )}
      {digits === "" && before === "" && after === "" ? props.text : digits}
      {after === "" ? null : (
        <span className={sign} style={small}>
          {after}
        </span>
      )}
    </span>
  );
}

/** Where a value is missing or not this reader's to see: a short rule, named for screen readers. */
export function NoValue(props: { readonly label: string; readonly large?: boolean }) {
  return (
    <span className="inline-flex items-center" role="img" aria-label={props.label}>
      <span
        className={cn(
          "bg-muted-foreground/60",
          props.large === true ? "h-0.5 w-7 rounded-full" : "h-px w-3",
        )}
      />
    </span>
  );
}

/** How far along something is, from 0 to 1. The words beside it say the same. */
export function ShareBar(props: {
  readonly share: number;
  readonly near?: boolean;
  readonly className?: string;
}) {
  const share = Math.max(0, Math.min(1, props.share));
  return (
    <span
      aria-hidden
      className={cn("h-1 overflow-hidden rounded-full bg-muted", props.className ?? "w-full")}
    >
      <span
        className={cn(
          "block h-full rounded-full",
          props.near === true ? "bg-warning" : "bg-primary",
        )}
        style={{ width: `${Math.round(share * 100)}%` }}
      />
    </span>
  );
}

/** The same for a few whole things: one dot each, the used ones filled. */
export function ShareDots(props: {
  readonly on: number;
  readonly of: number;
  readonly near?: boolean;
}) {
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-1">
      {Array.from({ length: props.of }, (_, at) => (
        <span
          key={at}
          className={cn(
            "size-1.5 rounded-full",
            at >= props.on ? "bg-muted" : props.near === true ? "bg-warning" : "bg-primary",
          )}
        />
      ))}
    </span>
  );
}

/** A person as their initials, on the colour their id picks everywhere, and name. */
export function PersonValue(props: {
  readonly id: string;
  readonly name: string;
  readonly className?: string | undefined;
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", props.className)}>
      <span aria-hidden className="shrink-0">
        <AvalonInitials seed={`person:${props.id}`} name={props.name} size={18} />
      </span>
      <span className="truncate">{props.name}</span>
    </span>
  );
}

/** Only steps have an order to shade: in "Urgent: No" a deeper blue would say something false. */
const isStep = (field: AvalonSpaceField) => field.name === "stage" || field.name === "state";

/**
 * A choice: a step still going is a pill in its shade, one that says the record is late a red
 * pill, and a finished step or any other choice is only its words.
 */
export function ChoiceValue(props: {
  readonly field: AvalonSpaceField;
  readonly id: string;
  readonly name: string;
  readonly tone?: "late" | "done" | undefined;
}) {
  if (props.tone === "late") return <Badge variant="error">{props.name}</Badge>;
  const tone =
    props.tone === "done" || !isStep(props.field) ? null : choiceTone(props.field, props.id);
  if (tone === null) return <span className="truncate">{props.name}</span>;
  return (
    <Badge variant="label" style={{ "--label": tone.light } as React.CSSProperties}>
      <ToneDot tone={tone} />
      {props.name}
    </Badge>
  );
}

export const isNumeric = (field: AvalonSpaceField | undefined) =>
  field?.kind === "number" || field?.kind === "money";

/** One cell of a record, drawn by what kind of value it is; null when it has none. */
export function FieldValue(props: {
  readonly kit: FieldKit;
  readonly field: AvalonSpaceField | undefined;
  readonly row: AvalonSpaceRow;
  readonly name: string;
  readonly className?: string | undefined;
}) {
  const { kit, field, row } = props;
  const value = row.values[props.name];
  const text = avalonSpaceCell(props.name, field, row, kit.text);
  if (text === null) return null;
  if (field?.kind === "person" && typeof value === "string")
    return <PersonValue id={value} name={text} className={props.className} />;
  if (field?.kind === "choice" && typeof value === "string")
    return <ChoiceValue field={field} id={value} name={text} />;
  if (isNumeric(field))
    return <Amount text={text} className={cn("font-medium text-foreground", props.className)} />;
  return <span className={cn("truncate", props.className)}>{text}</span>;
}
