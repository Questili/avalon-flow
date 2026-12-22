import type { avalonBankSenderAddressSegments } from "@t3tools/client-runtime/avalon/avalonBankSenders";

/** A sender's address whole, its domain stronger, breaking only after an @ or a dot. */
export function AvalonSenderAddress(props: {
  readonly segments: ReturnType<typeof avalonBankSenderAddressSegments>;
}) {
  return (
    <span>
      {props.segments.map((segment) => (
        // Each piece wraps as one unit, so the line breaks after an @ or a dot, never mid-label.
        <span
          key={segment.start}
          className={`inline-block max-w-full ${segment.domain ? "font-semibold text-foreground" : "font-normal text-muted-foreground"}`}
        >
          {segment.text}
        </span>
      ))}
    </span>
  );
}
