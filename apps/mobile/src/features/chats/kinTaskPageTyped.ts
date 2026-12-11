type Words = { readonly title: string; readonly notes: string };

/**
 * Whether a task page holds words a person typed, can see, and hasn't saved: an edited title or
 * brief, or a step while its field is drawn.
 */
export function kinTaskPageTyped(
  edit: (Words & { readonly from: Words }) | null,
  stepDraft: string,
  options: { readonly stepShown: boolean },
): boolean {
  const edited =
    edit !== null && (edit.title !== edit.from.title || edit.notes !== edit.from.notes);
  return edited || (options.stepShown && stepDraft.trim() !== "");
}
