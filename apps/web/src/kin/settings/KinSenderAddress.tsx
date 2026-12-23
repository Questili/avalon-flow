import type { kinSenderAddressSegments } from "@t3tools/client-runtime/kin/kinSenderAddress";

/** A sender's address whole, its domain stronger, breaking only after an @ or a dot. */
export function KinSenderAddress(props: {
  readonly segments: ReturnType<typeof kinSenderAddressSegments>;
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
