import type {
  ComposerThreadDraftState,
  PersistedComposerImageAttachment,
} from "../composerDraftStore";

/** A photo the browser could not keep comes back as a row to remove or attach again. */
export function unsavedPhotoMarkers(draft: ComposerThreadDraftState) {
  if (!draft.keepUnsavedImageMarkers || draft.images.length === 0) return [];
  const saved = new Set(draft.persistedAttachments.map(({ id }) => id));
  return draft.images
    .filter(({ id }) => !saved.has(id))
    .map(({ id, name, mimeType, sizeBytes }) => ({ id, name, mimeType, sizeBytes }));
}

export function retainedPhotoIds(
  attempted: ReadonlyArray<PersistedComposerImageAttachment>,
  stored: ReadonlyArray<PersistedComposerImageAttachment>,
) {
  // An edit can reuse an id. Keep the old photo only if its bytes still match.
  const retained = stored.filter((old) =>
    attempted.some((now) => now.id === old.id && now.dataUrl === old.dataUrl),
  );
  // If even the old photos plus the new markers did not fit, save markers for all.
  return new Set(retained.length < attempted.length ? retained.map(({ id }) => id) : []);
}
