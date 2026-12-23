// Who acts when nobody in the company does: someone holding a link, known only by the record it is for.
const OUTSIDE = "outside:";

/** The one asking through a link: the record it was made for, or nothing for a form. */
export const outsideId = (record?: string) => `${OUTSIDE}${record ?? ""}`;
export const isOutside = (id: string) => id.startsWith(OUTSIDE);
/** The record their link is for. */
export const standsFor = (id: string): string | null =>
  isOutside(id) && id.length > OUTSIDE.length ? id.slice(OUTSIDE.length) : null;
/** `me` as a person: nobody, when it is someone outside. */
export const personIn = (id: string): string | null => (isOutside(id) ? null : id);
