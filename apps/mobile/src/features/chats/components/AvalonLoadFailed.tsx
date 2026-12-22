import { useMessages } from "gt-react-native";
import {
  AVALON_RETRY,
  avalonFailure,
  avalonRetryText,
} from "@t3tools/client-runtime/avalon/avalonAnswers";

import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListActionRow } from "../../../components/ui/ListActionRow";

/**
 * A read that failed, said as `avalonFailure` says it: a Retry only when the request got no answer
 * or Avalon is busy, else the host's reason with nothing to retry.
 */
export function AvalonLoadFailed(props: {
  /** What failed, as a heading: "Couldn't load this list". */
  readonly title: string;
  /** The failure: an error, a Cause or a failed AsyncResult; unknown reads as the connection. */
  readonly cause: unknown;
  readonly onRetry: () => void;
  /** Try again is already reconnecting: shown busy. */
  readonly retrying?: boolean;
  /** `sheet`: Try again right under the heading, for a half-height sheet's first view. */
  readonly variant?: "card" | "plain" | "sheet";
}) {
  const m = useMessages();
  const failure = avalonFailure(props.cause, "", undefined, m);
  // In a half-height sheet the card keeps Try again right under its heading, so the first view
  // holds it whatever the reason's length and text size.
  if (props.variant === "sheet")
    return (
      <View className="gap-3 rounded-[22px] border border-border bg-card p-5">
        <Text textRole="headline" className="font-t3-bold text-foreground">
          {props.title}
        </Text>
        {failure.retry ? (
          <View className="self-start">
            <Button
              tone="secondary"
              label={m(AVALON_RETRY)}
              loading={props.retrying === true}
              disabled={props.retrying === true}
              onPress={props.onRetry}
            />
          </View>
        ) : null}
        <Text textRole="footnote" className="font-sans leading-relaxed text-foreground-muted">
          {failure.text.trim()}
        </Text>
      </View>
    );
  return (
    <EmptyState
      variant={props.variant ?? "plain"}
      title={props.title}
      detail={failure.text.trim()}
      {...(failure.retry
        ? {
            action: (
              <Button
                tone="secondary"
                label={m(AVALON_RETRY)}
                loading={props.retrying === true}
                disabled={props.retrying === true}
                onPress={props.onRetry}
              />
            ),
          }
        : {})}
    />
  );
}

/** The same answer as one row of a list section: tap to retry only when retrying can help. */
export function AvalonLoadFailedRow(props: {
  readonly title: string;
  readonly cause: unknown;
  readonly onRetry: () => void;
}) {
  const m = useMessages();
  const failure = avalonFailure(props.cause, `${props.title}.`, undefined, m);
  return (
    <ListActionRow
      label={failure.retry ? avalonRetryText(`${props.title}.`, m) : failure.text}
      tone="danger"
      disabled={!failure.retry}
      onPress={props.onRetry}
    />
  );
}
