type Words = { readonly title: string; readonly notes: string };

/**
 * Which of a task page's typing fields are drawn: its title and brief on a task (not a list's
 * entry), and "Add a step" only where the host keeps steps and this reader may change them.
 * `item` is null once the task is gone or not yet loaded.
 */
export function avalonTaskPageFields(
  item: {
    readonly list?: unknown;
    readonly checklist?: unknown;
    readonly can?: { readonly edit: boolean } | undefined;
  } | null,
  canChange: boolean,
): { readonly editShown: boolean; readonly stepShown: boolean } {
  const editShown = item !== null && item.list === undefined;
  return {
    editShown,
    stepShown: editShown && canChange && item.checklist !== undefined && item.can?.edit === true,
  };
}

/**
 * Whether a task page holds words a person typed, can see, and hasn't saved: an edited title or
 * brief while its form is drawn, or a step while its field is.
 */
export function avalonTaskPageTyped(
  edit: (Words & { readonly from: Words }) | null,
  stepDraft: string,
  shown: { readonly editShown: boolean; readonly stepShown: boolean },
): boolean {
  const edited =
    shown.editShown &&
    edit !== null &&
    (edit.title !== edit.from.title || edit.notes !== edit.from.notes);
  return edited || (shown.stepShown && stepDraft.trim() !== "");
}
