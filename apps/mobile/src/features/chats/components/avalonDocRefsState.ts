import { avalonDocRefLabel } from "@t3tools/client-runtime/avalon/avalonDocs";
import type { AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { M } from "gt-react-native";

const AVALON_HIDDEN_REF_TITLE = "a private document";

export type AvalonDocRefWhere = {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
};

export type AvalonDocRefDestination =
  | { readonly screen: "AvalonFiles"; readonly params: AvalonDocRefWhere }
  | {
      readonly screen: "AvalonEngine";
      readonly params: AvalonDocRefWhere & { readonly space: string };
    }
  | {
      readonly screen: "AvalonDoc";
      readonly params: AvalonDocRefWhere & {
        readonly doc: string;
        readonly section?: string;
      };
    }
  | {
      readonly screen: "AvalonEngineRecord";
      readonly params: AvalonDocRefWhere & { readonly space: string; readonly record: string };
    }
  | {
      readonly screen: "AvalonRecordLanding";
      readonly params: AvalonDocRefWhere & { readonly key: string };
    };

export type AvalonDocRefChipModel =
  | {
      readonly key: string;
      readonly interactive: false;
      readonly icon: "lock";
      readonly reason: "privateDoc" | "privateRecord" | "privateSpace" | "unavailable";
      readonly label: string;
    }
  | {
      readonly key: string;
      readonly interactive: true;
      readonly icon: "square.grid.2x2" | "doc.text";
      readonly label: string;
      readonly destination: AvalonDocRefDestination;
    };

/** Null when the reader has no navigable destination (any private ref or an unavailable record). */
export function avalonDocRefDestination(
  ref: AvalonMessageRef,
  at: AvalonDocRefWhere,
): AvalonDocRefDestination | null {
  if (ref.title === AVALON_HIDDEN_REF_TITLE) return null;
  if (ref._tag === "space") {
    // Files is a screen of its own, not a Space.
    if (ref.space === "files") return { screen: "AvalonFiles", params: at };
    return { screen: "AvalonEngine", params: { ...at, space: ref.space } };
  }
  if (ref._tag === "doc") {
    return {
      screen: "AvalonDoc",
      params: {
        ...at,
        doc: ref.key,
        ...(ref.section === null ? {} : { section: ref.section }),
      },
    };
  }
  if (ref.space !== undefined) {
    return {
      screen: "AvalonEngineRecord",
      params: { ...at, space: ref.space, record: ref.key },
    };
  }
  // One this reader may no longer open says only that it is private.
  if (ref.kind === "record") return null;
  if (ref.kind === "doc") return { screen: "AvalonDoc", params: { ...at, doc: ref.key } };
  return { screen: "AvalonRecordLanding", params: { ...at, key: ref.key } };
}

/** Resolves a message reference into an interactive chip or an explanatory non-interactive label. */
export function resolveAvalonDocRefChip(
  ref: AvalonMessageRef,
  at: AvalonDocRefWhere,
  resolve?: M,
): AvalonDocRefChipModel {
  const key =
    ref._tag === "space"
      ? `space:${ref.space}:${ref.page ?? ""}`
      : ref._tag === "record"
        ? `record:${ref.key}`
        : `${ref.key}:${ref.section ?? ""}`;
  const label = avalonDocRefLabel(ref, resolve);
  const destination = avalonDocRefDestination(ref, at);
  if (destination === null) {
    const reason =
      ref.title !== AVALON_HIDDEN_REF_TITLE
        ? "unavailable"
        : ref._tag === "space"
          ? "privateSpace"
          : ref._tag === "doc" || ref.kind === "doc"
            ? "privateDoc"
            : "privateRecord";
    return {
      key,
      interactive: false,
      icon: "lock",
      reason,
      label,
    };
  }
  return {
    key,
    interactive: true,
    icon: ref._tag === "space" ? "square.grid.2x2" : "doc.text",
    label,
    destination,
  };
}
