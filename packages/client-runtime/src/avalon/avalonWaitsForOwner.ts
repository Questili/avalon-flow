import { msg } from "gt-i18n";

/** Said where a change was asked for and an owner decides it. */
export const AVALON_WAITS_FOR_OWNER = msg(
  "An owner has to approve part of this. They've been asked, and it stays as it was until then.",
);

/** Whether part of a saved change is not saved yet. */
export const avalonWaitsForOwner = (saved: unknown): boolean =>
  typeof saved === "object" && saved !== null && Reflect.get(saved, "waitsForOwner") === true;
