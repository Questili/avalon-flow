type Words = { readonly title: string; readonly notes: string };

/** Whether a task page holds words a person typed and hasn't saved: an edited title or brief, or a step. */
export function kinTaskPageTyped(
  edit: (Words & { readonly from: Words }) | null,
  stepDraft: string,
): boolean {
  const edited =
    edit !== null && (edit.title !== edit.from.title || edit.notes !== edit.from.notes);
  return edited || stepDraft.trim() !== "";
}
