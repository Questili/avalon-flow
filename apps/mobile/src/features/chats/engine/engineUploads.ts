import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";

/**
 * Tracks form-owned file uploads so removed, replaced, unclaimed, and post-unmount late uploads
 * are always released while server-claimed uploads are never released.
 */
export function createEngineUploadTracker(
  release: (attachments: ReadonlyArray<AvalonAttachment>) => void,
) {
  const held = new Map<string, AvalonAttachment>();
  let disposed = false;

  /**
   * Registers newly uploaded attachments. If the form was already disposed while the upload was
   * in flight, immediately releases them and returns an empty list.
   */
  const track = (attachments: ReadonlyArray<AvalonAttachment>): ReadonlyArray<AvalonAttachment> => {
    if (attachments.length === 0) return [];
    if (disposed) {
      release(attachments);
      return [];
    }
    for (const attachment of attachments) held.set(attachment.id, attachment);
    return attachments;
  };

  /** Releases specific tracked uploads removed or replaced before save. */
  const releaseIds = (ids: ReadonlyArray<string>) => {
    const gone: Array<AvalonAttachment> = [];
    for (const id of ids) {
      const attachment = held.get(id);
      if (attachment === undefined) continue;
      held.delete(id);
      gone.push(attachment);
    }
    if (gone.length > 0) release(gone);
  };

  /**
   * Marks only the uploads actually claimed by a successful save as filed. When `releaseUnclaimed`
   * is true (e.g. save-and-close or save-and-add-another resetting the draft), releases any
   * remaining unclaimed uploads right away.
   */
  const claim = (claimed: ReadonlyArray<AvalonAttachment>, releaseUnclaimed = false) => {
    for (const attachment of claimed) held.delete(attachment.id);
    if (!releaseUnclaimed || held.size === 0) return;
    const leftover = [...held.values()];
    held.clear();
    release(leftover);
  };

  /** Disposes the tracker on unmount and releases every remaining unclaimed upload. */
  const dispose = () => {
    disposed = true;
    if (held.size === 0) return;
    const leftover = [...held.values()];
    held.clear();
    release(leftover);
  };

  return {
    track,
    releaseIds,
    claim,
    dispose,
    pendingIds: () => [...held.keys()],
  };
}
