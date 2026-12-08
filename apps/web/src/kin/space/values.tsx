import { kinInitials } from "@t3tools/client-runtime/kin/kinFaces";
import type { KinSpaceField, KinSpaceRow } from "@t3tools/contracts";

import { Badge } from "../../components/ui/badge";
import { cn } from "../../lib/utils";
import type { Kit } from "./kit";

/**
 * A choice's place among its options, as a shade of the product blue: the first option is the
 * palest and the last the deepest, so a deal's stage reads as how far along it is. Two shades per
 * value, one for each theme; null when the value isn't one of the options.
 */
export function choiceTone(field: KinSpaceField | undefined, value: unknown) {
  if (field?.kind !== "choice" || typeof value !== "string") return null;
  const options = field.options ?? [];
  const at = options.findIndex((option) => option.id === value);
  if (at < 0) return null;
  return stageTone(at, options.length);
}

/** The shade for the `at`th of `count` ordered stages, palest first. */
export function stageTone(at: number, count: number) {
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

/**
 * A person as their initials and name. The initials sit in a quiet neutral disc: on a page of money
 * and stages a person is context, and hashed colours would outshout the one blue the page uses.
 */
export function PersonValue(props: {
  readonly id: string;
  readonly name: string;
  readonly className?: string | undefined;
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", props.className)}>
      <span
        aria-hidden
        data-kin-initials=""
        className="flex size-4.5 shrink-0 select-none items-center justify-center rounded-full bg-foreground/[0.07] font-semibold leading-none tracking-tight text-foreground/75 ring-1 ring-inset ring-foreground/10 dark:bg-foreground/[0.12]"
        style={{ fontSize: "0.5rem" }}
      >
        {kinInitials(props.name)}
      </span>
      <span className="truncate">{props.name}</span>
    </span>
  );
}

/** A choice as a pill in its shade. */
export function ChoiceValue(props: {
  readonly field: KinSpaceField;
  readonly id: string;
  readonly name: string;
}) {
  const tone = choiceTone(props.field, props.id);
  return (
    <Badge
      variant="label"
      style={tone === null ? undefined : ({ "--label": tone.light } as React.CSSProperties)}
    >
      <ToneDot tone={tone} />
      {props.name}
    </Badge>
  );
}

export const isNumeric = (field: KinSpaceField | undefined) =>
  field?.kind === "number" || field?.kind === "money";

/** One cell of a record, drawn by what kind of value it is; null when it has none. */
export function FieldValue(props: {
  readonly kit: Kit;
  readonly field: KinSpaceField | undefined;
  readonly row: KinSpaceRow;
  readonly name: string;
  readonly className?: string | undefined;
}) {
  const { kit, field, row } = props;
  const value = row.values[props.name];
  const text = kit.text(field, value);
  if (text === null) return null;
  if (field?.kind === "person" && typeof value === "string")
    return <PersonValue id={value} name={text} className={props.className} />;
  if (field?.kind === "choice" && typeof value === "string")
    return <ChoiceValue field={field} id={value} name={text} />;
  if (isNumeric(field))
    return <Amount text={text} className={cn("font-medium text-foreground", props.className)} />;
  return <span className={cn("truncate", props.className)}>{text}</span>;
}
