/** The reason a composer gives while photos shrink: progress, not a fault. */
export const AVALON_PREPARING_IMAGES = "Preparing images";

/** The line above an Avalon composer: why it can't send, or, while photos shrink, a quiet status. */
export function AvalonComposerNotice(props: { readonly notice: string | null }) {
  if (props.notice === null) return null;
  return props.notice === AVALON_PREPARING_IMAGES ? (
    <p role="status" className="px-1 text-xs text-muted-foreground">
      {props.notice}
    </p>
  ) : (
    <p role="alert" className="px-1 text-xs text-destructive-foreground">
      {props.notice}
    </p>
  );
}

/** Under a draft: an `@` in it fits several, so it will tell nobody. */
export const AvalonMentionUnclear = (props: { readonly text: string | null }) => (
  <p
    role="status"
    className="mx-auto w-full max-w-(--chat-content-max-width) px-1 text-xs text-muted-foreground empty:hidden"
  >
    {props.text}
  </p>
);
