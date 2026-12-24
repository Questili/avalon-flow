import { View } from "react-native";

import { cn } from "../../lib/cn";
import { Progress } from "./Progress";

const DOTS_AT_MOST = 12;

export interface LevelMarkProps {
  readonly filled: number;
  readonly of: number;
  /** One step from the limit, or past it. */
  readonly tight?: boolean;
  /** Said for the whole mark, such as "3 of 6 left". */
  readonly label: string;
}

/** How much of a limited thing is used: a dot each while they can be counted at a glance, else a bar. */
export function LevelMark(props: LevelMarkProps) {
  const { filled, of } = props;
  if (!Number.isInteger(of) || !Number.isInteger(filled) || of > DOTS_AT_MOST || of < 1)
    return <Progress label={props.label} value={of > 0 ? filled / of : 0} />;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      className="flex-row flex-wrap items-center gap-1"
    >
      {Array.from({ length: of }, (_, index) => (
        <View
          key={index}
          className={cn(
            "size-2 rounded-full",
            index >= filled
              ? "bg-subtle-strong"
              : props.tight
                ? "bg-warning-foreground"
                : "bg-primary",
          )}
        />
      ))}
    </View>
  );
}
