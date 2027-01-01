import type { ReactNode } from "react";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { Pressable } from "react-native";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { AppText } from "./AppText";
import { useAvalonPress } from "../../lib/avalonPress";
import { cn } from "../../lib/cn";

export interface ButtonProps {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly icon?: AppSymbolName;
  /** A mark that is not a system symbol, such as a provider's logo; shown in place of `icon`. */
  readonly leading?: ReactNode;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly accessibilityHint?: string;
  readonly loading?: boolean;
  /** `outline` is for buttons on a card, where `secondary`'s fill matches the card's. */
  readonly tone?: "primary" | "secondary" | "outline" | "danger" | "text" | "quiet" | "contrast";
  readonly fullWidth?: boolean;
  readonly size?: "default" | "compact";
}

// The grey fill is nearly the page's own colour, so an edge shows where the button is.
const TONE_CLASS_NAMES = {
  contrast: ["bg-foreground", "text-screen"],
  primary: ["bg-primary", "text-primary-foreground"],
  secondary: ["border border-secondary-border bg-secondary", "text-secondary-foreground"],
  outline: ["border border-secondary-border bg-transparent", "text-secondary-foreground"],
  danger: ["bg-danger", "text-danger-foreground"],
  text: ["bg-transparent", "text-primary-text"],
  quiet: ["bg-transparent", "text-foreground-secondary"],
} as const;

export function Button(props: ButtonProps) {
  const [containerClassName, labelClassName] = TONE_CLASS_NAMES[props.tone ?? "secondary"];
  const disabled = Boolean(props.disabled || props.loading);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled, busy: Boolean(props.loading) }}
      disabled={disabled}
      hitSlop={props.size === "compact" ? 2 : undefined}
      onPress={useAvalonPress(props.onPress)}
      className={cn(
        "flex-row items-center justify-center gap-2 rounded-full active:opacity-70",
        props.size === "compact" ? "min-h-10 px-5" : "min-h-[44px] px-6 android:min-h-[48px]",
        props.fullWidth ? "w-full" : "self-start",
        disabled ? "bg-subtle-strong" : containerClassName,
        disabled && containerClassName !== "bg-transparent" && "border border-secondary-border",
      )}
    >
      {props.loading ? (
        <AppActivityIndicator colorClassName="accent-foreground-muted" />
      ) : props.leading ? (
        props.leading
      ) : props.icon ? (
        <SymbolView
          name={props.icon}
          size={18}
          tintColorClassName={
            disabled ? "accent-foreground-muted" : labelClassName.replace("text-", "accent-")
          }
        />
      ) : null}
      <AppText
        className={cn(
          "min-w-0 shrink text-center font-t3-medium",
          disabled ? "text-foreground-muted" : labelClassName,
          props.disabled && "opacity-50",
        )}
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}
