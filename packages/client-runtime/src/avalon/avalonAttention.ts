/** The badge's text: nothing at zero, and "99+" past what fits. */
export const avalonAttentionBadge = (count: number) =>
  count === 0 ? null : count > 99 ? "99+" : String(count);
